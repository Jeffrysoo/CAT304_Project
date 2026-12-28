"""Optional standalone Keras service for a hosted frontend, without device routes."""

from contextlib import asynccontextmanager
import os

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import freshness_health, load_freshness_model, predict_freshness, state


@asynccontextmanager
async def lifespan(app: FastAPI):
    state["freshness_model"] = load_freshness_model()
    try:
        yield
    finally:
        state.pop("freshness_model", None)


app = FastAPI(title="HarvestGuard freshness", lifespan=lifespan)
origin = os.getenv("FRESHNESS_WEB_ORIGIN", "").strip().rstrip("/")
if origin:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[origin],
        allow_methods=["GET", "POST"],
    )
app.get("/freshness/health")(freshness_health)
app.post("/freshness/predict")(predict_freshness)
