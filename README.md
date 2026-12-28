# Northstar — AI-Powered Data Analytics Platform

Northstar is a responsive analytics workspace for uploading CSV and Excel datasets, reviewing and applying cleaning operations, exploring verified statistics, creating Plotly charts, and asking natural-language questions about the active dataset.

This project started from [farhaanqazi/AI-Powered-Dashboards](https://github.com/farhaanqazi/AI-Powered-Dashboards). The current application has been substantially refactored; the original MIT license and attribution are retained. The project repository is [palkit/northstar](https://github.com/palkit/northstar).

## Architecture

```text
React + Vite (Vercel)
  Zustand state + Axios requests to /api
                 |
                 v
Node.js + Express (Render public service)
  public API, upload limits, CORS, rate limits, Groq, tool orchestration, PDFKit
                 |
        authenticated private HTTP
                 v
Python + FastAPI (Render private service)
  in-memory DataFrames, Pandas / NumPy / SciPy analysis, Plotly figure JSON
```

The browser communicates only with Express. Node forwards files and analytics requests to FastAPI; Python owns original and cleaned DataFrames and performs numerical calculations. Node owns the Groq key and sends only compact calculated summaries to Groq. The model explains results and can request only six fixed Python tools; it cannot execute Python or SQL. PDFKit runs in Node. Datasets are stored in memory for one hour of inactivity by default and are lost after a service restart or expiry.

## Technology stack

- Frontend: React 18, Vite, Tailwind CSS configuration, shared CSS theme tokens, Zustand, Axios and Plotly.js.
- Public backend: Node.js, Express, Multer, Axios, express-rate-limit, Groq JavaScript SDK and PDFKit.
- Analytics service: Python, FastAPI, Uvicorn, Pandas, NumPy, SciPy, Plotly, Pydantic, OpenPyXL and xlrd.
- Hosting: Vercel for the frontend and Render for the Node API plus private Python service.

## Features

- CSV, XLSX and XLS upload with size, extension, row and column limits.
- Dataset preview, per-column profiling, numerical and categorical summaries.
- Review-first cleaning for missing values, duplicates, whitespace, casing and type conversion, with conversion failures shown before apply.
- Pandas, NumPy and SciPy analysis: descriptive statistics, correlations, IQR outlier summaries and monthly date trends.
- Dataset-derived KPIs that skip likely identifier columns.
- Bar, line, pie, scatter and histogram charts rendered by Plotly.
- Groq AI Insights and Ask Your Data with backend-verified analytical tools.
- PDF report plus original and active dataset downloads.
- Temporary session banner, dataset restoration through `sessionStorage`, theme persistence through `localStorage`, responsive layout and dark/light modes.

## Repository structure

```text
frontend/
  src/App.jsx                 Dashboard sections and interactions
  src/clientStore.js          Zustand state, restore/upload/clean/chat/theme actions
  src/services/client.js      Axios calls to the public /api routes
  src/components/PlotChart.jsx Plotly rendering and theme-aware layout
  src/styles.css              Shared theme tokens, layout and responsive styles
  vite.config.js              Local /api proxy target
  vercel.json                 Production /api rewrite to the Render Node service
backend/
  src/config/                 Node environment loading and defaults
  src/middleware/             Error handling and API rate limits
  src/routes/api.routes.js    Public Express API routes
  src/services/               Python client, Groq tool calling, PDFKit reports
  tests/                      Node API, AI and PDF tests
analytics-service/
  main.py                     Uvicorn entry point exporting the FastAPI app
  src/api/routes.py           Private FastAPI endpoints and request validation
  src/analytics/engine.py     Data profiling, cleaning, KPIs, EDA and chart inputs
  src/core/config.py          Upload/session limits and internal token settings
  src/data/sessions.py        Original/cleaned in-memory DataFrame sessions
  requirements.txt            Python runtime and test dependencies
  tests/                      FastAPI upload, cleaning, analysis and chart tests
  .env.example                Local Python settings without secrets
render.yaml                   Render Node and private Python service blueprint
```

## Prerequisites

- Node.js 20 or later and npm.
- Python 3.10 or later (Python 3.11 is recommended) and pip.
- A Groq API key for live AI Insights and Ask Your Data. Non-AI analytics, cleaning, charts, downloads and PDF generation do not require the key.

## Local setup and run

Open three terminals from the project root.

### 1. Python analytics service

```bash
cd analytics-service
python3 -m venv .venv
source .venv/bin/activate                 # Windows PowerShell: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload --host 127.0.0.1 --port 8001
```

### 2. Node.js API

```bash
cd backend
npm ci
```

Set up `backend/.env` from `backend/.env.example` if it does not already exist. Do not overwrite an existing `.env`. Set `GROQ_API_KEY` there to enable AI and keep the key out of frontend files. With the defaults, Node listens on port 5000 and connects to Python at `http://localhost:8001`.

```bash
npm run dev
```

### 3. Vite frontend

```bash
cd frontend
npm ci
npm run dev
```

Open `http://localhost:5173`. Vite forwards `/api` to `http://127.0.0.1:5000`. If the Node API uses another port, set the development proxy when starting Vite, for example:

```bash
VITE_API_PROXY_TARGET=http://127.0.0.1:5011 npm run dev -- --port 5174
```

The browser still calls only Vite's `/api`; it never calls FastAPI directly.

## Environment variables

Copy the examples only when the target `.env` does not already exist. Do not commit real `.env` files.

### Node (`backend/.env`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `5000` | Express listen port. |
| `NODE_ENV` | `development` | Node runtime mode. |
| `FRONTEND_URL` | `http://localhost:5173` | Allowed browser origin(s), comma-separated if needed. |
| `MAX_UPLOAD_MB` | `25` | Multer upload size limit. |
| `ANALYTICS_SERVICE_URL` | `http://localhost:8001` | Private Python service URL. |
| `ANALYTICS_SERVICE_TOKEN` | empty locally | Shared internal service token; use the same value in both services in production. |
| `GROQ_API_KEY` | empty | Groq secret; Node only. |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Configurable Groq model name. |
| `GROQ_TIMEOUT_SECONDS` | `30` | Groq request timeout. |

### Python (`analytics-service/.env`)

`MAX_UPLOAD_MB=25`, `MAX_ROWS=100000`, `MAX_COLUMNS=100`, `SESSION_TTL_SECONDS=3600`, `MAX_DATASET_SESSIONS=25`, and `ANALYTICS_SERVICE_TOKEN` control dataset limits, session lifetime and internal access. Python does not read the Groq key. Uvicorn receives its host and port from the startup command or Render's `$PORT`.

Get a key from the [Groq Console](https://console.groq.com/keys) and store it only in the Node environment. Never set `GROQ_API_KEY` in Vite or publish it in a repository.

## Public API

All public routes are served by Express. The Python `/internal` endpoints are service-to-service only.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Check Node and Python service availability. |
| `POST` | `/api/datasets` | Upload a CSV or Excel dataset. |
| `GET` | `/api/datasets/:id` | Restore dataset snapshot, preview, profile, KPIs and EDA. |
| `GET` | `/api/datasets/:id/profile` | Get dataset and column profile. |
| `GET` | `/api/datasets/:id/eda` | Get calculated distributions, correlations and trends. |
| `GET` | `/api/datasets/:id/kpis` | Get useful dataset-derived KPIs. |
| `POST` | `/api/datasets/:id/clean/preview` | Preview selected operations without mutating the session. |
| `POST` | `/api/datasets/:id/clean/apply` | Apply the reviewed cleaning options. |
| `POST` | `/api/datasets/:id/clean/reset` | Restore the original uploaded DataFrame as active. |
| `POST` | `/api/datasets/:id/chart` | Generate Plotly JSON for a supported chart type. |
| `GET` | `/api/datasets/:id/download?source=current\|original` | Download active cleaned data or original data. |
| `DELETE` | `/api/datasets/:id` | Delete the in-memory session. |
| `POST` | `/api/insights` | Explain compact verified profile, KPI and EDA evidence. |
| `POST` | `/api/ask` | Answer a question using the fixed analytical tools. |
| `GET` | `/api/datasets/:id/report.pdf` | Generate and download a PDFKit report. |

Ask Your Data can call `dataset_overview`, `column_summary`, `aggregate`, `top_categories`, `correlation` and `trend_summary`. Node validates the tool name and argument shape; Python validates dataset column names and performs each calculation. The loop is limited to three tool rounds.

## Deploy to Vercel and Render

Docker is not used. Deploy three services:

1. **Python analytics service on Render:** deploy `analytics-service` as a private Python service using `pip install -r requirements.txt` and `uvicorn main:app --host 0.0.0.0 --port $PORT`.
2. **Node API on Render:** deploy `backend` as a Node web service with `npm ci` and `npm start`. Set `ANALYTICS_SERVICE_URL` to the private service address, set the same `ANALYTICS_SERVICE_TOKEN` on both services, set `FRONTEND_URL` to the Vercel production origin, and set `GROQ_API_KEY` on Node only.
3. **Frontend on Vercel:** import the repository with `frontend` as the project root. In `frontend/vercel.json`, replace `YOUR-NORTHSTAR-NODE` in the `/api` rewrite with the deployed public Node service hostname. Do not point Vercel or browser code at Python.

`render.yaml` provides a Render Blueprint for the Node web service and private Python service, including a generated shared internal token. Review the service settings and supply the secret values in Render before deployment. `frontend/vercel.json` contains the required API rewrite. No deploy is triggered by local commands in this repository.

## Verification

```bash
cd backend && npm test
cd ../analytics-service && .venv/bin/python -m pytest -q
cd ../frontend && npm run build
```

The Python suite uses generated in-memory CSV and Excel samples. Node tests mock Groq responses; live AI behavior requires a configured key. Manual viewport checks should cover 1440, 1280, 1024, 768, 375 and 320 pixel widths.
