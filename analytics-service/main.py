"""Uvicorn entry point for the private Northstar analytics service."""
from src.api.routes import app

__all__ = ["app"]
