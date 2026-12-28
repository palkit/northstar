"""In-memory dataset sessions and expiry handling."""
from time import monotonic
from threading import RLock
from uuid import uuid4

import pandas as pd
from fastapi import HTTPException

from src.core.config import SESSION_TTL_SECONDS


class Session:
    def __init__(self, filename: str, frame: pd.DataFrame):
        self.id = str(uuid4())
        self.filename = filename
        self.original = frame.copy(deep=True)
        self.cleaned: pd.DataFrame | None = None
        self.cleaning_summary = None
        self.last_access = monotonic()

    @property
    def frame(self):
        return self.cleaned if self.cleaned is not None else self.original


_sessions: dict[str, Session] = {}
_lock = RLock()


def get_session(dataset_id: str) -> Session:
    with _lock:
        now = monotonic()
        for key in [key for key, value in _sessions.items() if value.last_access < now - SESSION_TTL_SECONDS]:
            _sessions.pop(key, None)
        session = _sessions.get(dataset_id)
        if not session:
            raise HTTPException(404, "Dataset session not found or expired. Upload the file again.")
        session.last_access = now
        return session


_sessions: dict[str, Session] = {}
_lock = RLock()


def get_session(dataset_id: str) -> Session:
    with _lock:
        now = monotonic()
        expired = [key for key, value in _sessions.items() if value.last_access < now - SESSION_TTL_SECONDS]
        for key in expired:
            _sessions.pop(key, None)
        session = _sessions.get(dataset_id)
        if not session:
            raise HTTPException(404, "Dataset session not found or expired. Upload the file again.")
        session.last_access = now
        return session
