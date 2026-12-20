from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from . import models  # noqa: F401  (registers tables)
from .config import settings
from .db import Base, engine
from .routers import router
from .sources.base import register
from .sources.overpass import OverpassAdapter


def create_app() -> FastAPI:
    app = FastAPI(title="LeadAtlas API", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[o.strip() for o in settings.cors_origins.split(",") if o.strip()],
        allow_methods=["*"],
        allow_headers=["*"],
    )
    Base.metadata.create_all(bind=engine)
    register(OverpassAdapter())
    app.include_router(router)
    return app


app = create_app()
