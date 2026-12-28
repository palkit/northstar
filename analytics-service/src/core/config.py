"""Environment-backed limits for the private analytics service."""
from pathlib import Path
import os
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

MAX_UPLOAD_MB = int(os.getenv("MAX_UPLOAD_MB", "25"))
MAX_ROWS = int(os.getenv("MAX_ROWS", "100000"))
MAX_COLUMNS = int(os.getenv("MAX_COLUMNS", "100"))
SESSION_TTL_SECONDS = int(os.getenv("SESSION_TTL_SECONDS", "3600"))
MAX_DATASET_SESSIONS = int(os.getenv("MAX_DATASET_SESSIONS", "25"))
INTERNAL_TOKEN = os.getenv("ANALYTICS_SERVICE_TOKEN", "")
