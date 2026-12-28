# Northstar

Northstar is a data analytics workspace for uploading CSV and Excel files, cleaning and exploring data, building charts, and asking questions about a dataset.

## What it does

- Upload CSV, XLSX, and XLS files.
- Preview, profile, clean, and download datasets.
- Calculate statistics, correlations, trends, and useful KPIs.
- Build interactive Plotly charts.
- Generate AI insights and ask questions using Groq.
- Download a PDF report.
- Use a responsive dashboard with dark and light themes.

Uploaded datasets are held temporarily in the Python service's memory. They can be lost after a service restart or session expiry.

## How it is built

- **Frontend:** React, Vite, Zustand, Axios, Plotly
- **API:** Node.js and Express
- **Analytics:** Python, FastAPI, Pandas, NumPy, SciPy, Plotly
- **AI and reports:** Groq SDK and PDFKit

The browser sends requests to the Node API. Node forwards dataset work to the private Python analytics service and handles Groq and PDF requests.

## Run locally

You need Node.js 20+, npm, Python 3.10+, and pip. Open three terminals from the project root.

### 1. Python analytics service

```bash
cd analytics-service
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp -n .env.example .env
uvicorn main:app --reload --host 127.0.0.1 --port 8001
```

On Windows PowerShell, activate the environment with `.venv\Scripts\Activate.ps1`.

### 2. Node API

```bash
cd backend
npm ci
cp -n .env.example .env
npm run dev
```

Add your Groq key to `backend/.env` as `GROQ_API_KEY` to enable AI features. The Node API listens on port `5000` by default and connects to Python at `http://localhost:8001`.

### 3. Frontend

```bash
cd frontend
npm ci
npm run dev
```

Open `http://localhost:5173`. Vite forwards `/api` requests to the Node API. The frontend does not call the Python service directly.

## Environment settings

The `.env.example` files list local settings. Copy them only when the matching `.env` file does not already exist. Never commit `.env` files or put secrets in the frontend.

`backend/.env` contains the Node port, allowed frontend origin, Python service URL, internal service token, and Groq key/model settings. `analytics-service/.env` contains upload and dataset limits, session expiry, and the internal service token. Use the same non-empty `ANALYTICS_SERVICE_TOKEN` in both services when configuring production.

Create a Groq API key in the [Groq Console](https://console.groq.com/keys) and set it only in the Node service environment.

## Deploy

Deploy the frontend to Vercel and the Node API plus Python analytics service to Render. Create the Python service as a private service. Configure the Node service's `ANALYTICS_SERVICE_URL` with the private Python service address, set matching internal tokens, and set `FRONTEND_URL` to the Vercel site origin. Set `GROQ_API_KEY` on Node only.

In `frontend/vercel.json`, replace `YOUR-NORTHSTAR-NODE` in the `/api` rewrite with the deployed Node service hostname. The `.github` automation folder and Render Blueprint file are not included in this repository at present, so configure these services in their hosting dashboards.

## Run checks

```bash
cd backend && npm test
cd ../analytics-service && python -m pytest -q
cd ../frontend && npm run build
```
