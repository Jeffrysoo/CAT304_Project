import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = dirname(dirname(fileURLToPath(import.meta.url)))
const backendDir = join(rootDir, 'backend')
const isWin = process.platform === 'win32'
const venvPython = join(backendDir, '.venv', isWin ? 'Scripts/python.exe' : 'bin/python')
const uvicornBin = join(backendDir, '.venv', isWin ? 'Scripts/uvicorn.exe' : 'bin/uvicorn')
const viteBin = join(rootDir, 'node_modules/vite/bin/vite.js')

if (!existsSync(venvPython)) {
  console.log('[setup] Creating Python virtual environment in backend/.venv...')
  const pyCmd = isWin ? 'python' : 'python3'
  const res = spawnSync(pyCmd, ['-m', 'venv', '.venv'], { cwd: backendDir, stdio: 'inherit' })
  if (res.status !== 0) {
    console.error('[setup] Failed to create backend/.venv. Ensure Python 3 is installed and on PATH.')
    process.exit(res.status ?? 1)
  }
}

if (!existsSync(uvicornBin)) {
  console.log('[setup] Installing backend dependencies from backend/requirements.txt...')
  const res = spawnSync(venvPython, ['-m', 'pip', 'install', '-r', 'requirements.txt'], { cwd: backendDir, stdio: 'inherit' })
  if (res.status !== 0) {
    console.error('[setup] Failed to install backend dependencies.')
    process.exit(res.status ?? 1)
  }
}

function prefixStream(stream, label, target) {
  let buffer = ''
  stream.on('data', chunk => {
    buffer += chunk.toString()
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (line.length > 0) target.write(`[${label}] ${line}\n`)
    }
  })
  stream.on('end', () => {
    if (buffer.length > 0) target.write(`[${label}] ${buffer}\n`)
  })
}

// --lan lets a physical ESP32 on the same network reach FastAPI. The default stays private to this PC.
const backendHost = process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1'
const backendArgs = ['-m', 'uvicorn', 'app:app', '--host', backendHost, '--port', '8000']
if (existsSync(join(backendDir, '.env.local'))) backendArgs.push('--env-file', '.env.local')

const backend = spawn(venvPython, backendArgs, {
  cwd: backendDir,
  stdio: ['ignore', 'pipe', 'pipe'],
})

const frontend = spawn(process.execPath, [viteBin, '--host', '127.0.0.1'], {
  cwd: rootDir,
  env: { ...process.env, HARVESTGUARD_BACKEND_HOST: backendHost },
  stdio: ['ignore', 'pipe', 'pipe'],
})

prefixStream(backend.stdout, 'backend', process.stdout)
prefixStream(backend.stderr, 'backend', process.stderr)
prefixStream(frontend.stdout, 'frontend', process.stdout)
prefixStream(frontend.stderr, 'frontend', process.stderr)

let shuttingDown = false

function killChild(child) {
  if (!child.pid || child.exitCode !== null || child.killed) return
  if (isWin) {
    const res = spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    if (res.status !== 0) child.kill()
  } else {
    child.kill('SIGTERM')
  }
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return
  shuttingDown = true
  killChild(backend)
  killChild(frontend)
  process.exit(exitCode)
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

backend.on('exit', code => {
  if (!shuttingDown) {
    console.error(`[backend] Exited with code ${code ?? 1}. Stopping frontend...`)
    shutdown(code ?? 1)
  }
})

frontend.on('exit', code => {
  if (!shuttingDown) {
    console.error(`[frontend] Exited with code ${code ?? 1}. Stopping backend...`)
    shutdown(code ?? 1)
  }
})
