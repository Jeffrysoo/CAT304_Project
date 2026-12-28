// Generated from the uploaded two_plant_model.json. Label order and feature order matter.
export const twoPlantWeights = {
  "weights": [
    9.498325744545737,
    -32.98189774061814,
    -8.723400223349918,
    -0.25314382675978253,
    -34.825226158601815,
    -33.29290326780843,
    -97.36567517089371,
    0.07206049805000317,
    -27.894595111576578,
    -18.216865468198232,
    16.764706396525483,
    -7.41371579706708
  ],
  "bias": 11.084341472351731,
  "labels": [
    "Pothos",
    "Philodendron"
  ],
  "grid": 160,
  "min_green": 0.08,
  "features": [
    "mean saturation",
    "saturation spread",
    "pale areas",
    "yellow-green areas",
    "local brightness change",
    "local saturation change",
    "local colour change",
    "strong colour transitions",
    "wider brightness change",
    "wider saturation change",
    "wider colour change",
    "wider colour transitions"
  ],
  "review_below": 0.5,
  "training_sha256": [
    "7496cee9e9422cc3b548034a16bd39a101188b428db7c7f3c4ed5a3c5d472409",
    "2321776faf62504b9b487c2e096d14e3069a613daad833cd215996d730fc9a47",
    "5162faadd61e51c513aba01de4fa67f81b42b57600351233994348241631e7ab",
    "353c5d7f788b839dab860f5953b1b65b0108812fdd2e4f87bebcce26c329d014",
    "06abb699c98d8006e04d357e87c27f62589b4f72741e0ba1b76ca365e692a155",
    "d092532977d0d6d35a64e3629c4e4efa8141b7cba4d3d24650054c8496a991af",
    "cad3b026cfd06fd80a02536a0fe1d521c4e7dfbbe351715f20a4849c961c6abf",
    "b9cd660c5192c1f4cfab9f2696996b78961318390f3e128be518b2950b9f9090",
    "713d9f223527d8918ae0da547695aecce37dce099bed3d42df02bf74eaabee2a",
    "6a220bd9a8977c5ee9eb90addc387c20409dbcca57ad176047429baa7f4b56d8",
    "5f70dcb7f0122e430bcb2c366eac814cc0530f907dc37342cf6702a3a4f52c82",
    "9142c806372b77fadff8b3fe6ebed16445832ee9189fdebc8ccbda520294f616",
    "b540e5c9913fe56a753fbfb7555b8fd40699f091829e54a73bb2e3884dd67ab3",
    "0bc7b71484294545d3d4478b5f273d86ecf4374bdf5d7d99e0f0c919a9fc42d6",
    "806bca4d76d0dd62fc9529532e79708756ffd050415018ac4ccfadc3f50ee5bf",
    "8ec589442cf39e6924a11588099b9d79c6a9af3dbe01533a7894729c557669cf"
  ],
  "model": "logistic regression",
  "score_rule": "dot(features, weights) + bias. Negative selects label 0. Otherwise use label 1.",
  "scope": "Visual demo groups only. Health not assessed."
} as const
