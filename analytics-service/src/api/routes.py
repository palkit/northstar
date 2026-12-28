"""Private FastAPI endpoints for session coordination and analytics."""
from io import BytesIO
import json
from pathlib import Path
import re
from typing import Any

import pandas as pd
from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.responses import Response

from src.analytics.engine import CleanOptions, analyze, clean, json_scalar, profile, read_csv, snapshot
from src.core.config import INTERNAL_TOKEN, MAX_COLUMNS, MAX_DATASET_SESSIONS, MAX_ROWS, MAX_UPLOAD_MB
from src.data.sessions import Session, _lock, _sessions, get_session

app = FastAPI(title="Northstar Analytics Service", docs_url=None, redoc_url=None)


@app.middleware("http")
async def require_internal_auth(request, call_next):
    if request.url.path.startswith("/internal/") and INTERNAL_TOKEN and request.headers.get("x-internal-token") != INTERNAL_TOKEN:
        return Response(status_code=401, content='{"detail":"Unauthorized internal service request."}', media_type="application/json")
    return await call_next(request)


@app.get("/internal/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "analytics"}


@app.post("/internal/datasets")
async def upload(dataset: UploadFile = File(...)) -> dict[str, Any]:
    name = re.sub(r'[\r\n"\\/]', "_", Path(dataset.filename or "dataset.csv").name).strip(" .") or "dataset.csv"
    if Path(name).suffix.lower() not in {".csv", ".xlsx", ".xls"}:
        raise HTTPException(415, "Upload a CSV or Excel file.")

    content = await dataset.read(MAX_UPLOAD_MB * 1024 * 1024 + 1)
    if not content:
        raise HTTPException(400, "The uploaded file is empty.")
    if len(content) > MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(413, f"File exceeds the {MAX_UPLOAD_MB} MB limit.")

    try:
        frame = read_csv(content) if name.lower().endswith(".csv") else pd.read_excel(BytesIO(content))
    except Exception as exc:
        raise HTTPException(400, "Could not read this dataset. Re-save it as UTF-8 CSV or a valid Excel workbook, then try again.") from exc

    if frame.empty or len(frame.columns) == 0:
        raise HTTPException(400, "Dataset must contain a header and at least one data row.")
    if len(frame) > MAX_ROWS or len(frame.columns) > MAX_COLUMNS:
        raise HTTPException(413, f"Dataset limits are {MAX_ROWS} rows and {MAX_COLUMNS} columns.")

    with _lock:
        while len(_sessions) >= MAX_DATASET_SESSIONS:
            oldest = min(_sessions, key=lambda key: _sessions[key].last_access)
            _sessions.pop(oldest, None)
        session = Session(name, frame)
        _sessions[session.id] = session
    return snapshot(session)


@app.get("/internal/datasets/{dataset_id}")
def get_dataset(dataset_id: str) -> dict[str, Any]:
    return snapshot(get_session(dataset_id))


@app.get("/internal/datasets/{dataset_id}/profile")
def get_profile(dataset_id: str) -> dict[str, Any]:
    return profile(get_session(dataset_id).frame)


@app.get("/internal/datasets/{dataset_id}/eda")
def get_eda(dataset_id: str) -> dict[str, Any]:
    return analyze(get_session(dataset_id).frame)["eda"]


@app.get("/internal/datasets/{dataset_id}/kpis")
def get_kpis(dataset_id: str) -> list[dict[str, Any]]:
    return analyze(get_session(dataset_id).frame)["kpis"]


@app.post("/internal/datasets/{dataset_id}/clean/preview")
def preview(dataset_id: str, opts: CleanOptions) -> dict[str, Any]:
    session = get_session(dataset_id)
    before_frame = session.frame
    before = profile(before_frame)
    frame, summary = clean(before_frame, opts)
    after = profile(frame)
    duplicate_rows = before_frame.loc[before_frame.duplicated(keep=False)].head(20)
    duplicate_preview = [
        {str(key): json_scalar(value) for key, value in row.items()}
        for row in duplicate_rows.to_dict("records")
    ]
    return {
        "options": opts.model_dump(),
        "before": before,
        "after": after,
        "summary": {
            **summary,
            "columns_before": len(before_frame.columns),
            "columns_after": len(frame.columns),
            "missing_values_before": before["missing_values"],
            "missing_values_after": after["missing_values"],
        },
        "duplicate_preview": duplicate_preview,
        "preview": snapshot(Session(session.filename, frame))["preview"],
    }


@app.post("/internal/datasets/{dataset_id}/clean/apply")
def apply_clean(dataset_id: str, opts: CleanOptions) -> dict[str, Any]:
    session = get_session(dataset_id)
    session.cleaned, session.cleaning_summary = clean(session.frame, opts)
    return snapshot(session)


@app.post("/internal/datasets/{dataset_id}/clean/reset")
def reset_clean(dataset_id: str) -> dict[str, Any]:
    session = get_session(dataset_id)
    session.cleaned = None
    session.cleaning_summary = None
    return snapshot(session)


@app.post("/internal/datasets/{dataset_id}/chart")
def chart(dataset_id: str, body: dict[str, Any]) -> dict[str, Any]:
    import plotly.express as px

    frame = get_session(dataset_id).frame
    kind, x, y = body.get("chart_type"), body.get("x"), body.get("y")
    if not isinstance(x, str) or x not in frame.columns:
        raise HTTPException(422, "Choose an existing X/category column.")
    if y is not None and (not isinstance(y, str) or y not in frame.columns):
        raise HTTPException(422, "Choose an existing Y/measure column.")

    maker = {"bar": px.bar, "line": px.line, "pie": px.pie, "scatter": px.scatter, "histogram": px.histogram}.get(kind)
    if not maker:
        raise HTTPException(422, "Unsupported chart type.")
    if kind == "scatter" and not y:
        raise HTTPException(422, "Choose a Y/measure column for a scatter chart.")
    if kind != "histogram" and y and not pd.api.types.is_numeric_dtype(frame[y]):
        raise HTTPException(422, "Choose a numerical Y/measure column.")
    if kind == "scatter" and not all(pd.api.types.is_numeric_dtype(frame[column]) for column in (x, y)):
        raise HTTPException(422, "Scatter plots require numerical X and Y columns.")
    if kind == "histogram" and not pd.api.types.is_numeric_dtype(frame[x]):
        raise HTTPException(422, "Histograms require a numerical X column.")

    if kind == "pie":
        category = frame[x]
        sample = category.dropna().astype("string").head(100)
        parsed_dates = pd.to_datetime(sample, errors="coerce", format="mixed")
        if pd.api.types.is_datetime64_any_dtype(category) or (not sample.empty and parsed_dates.notna().mean() >= 0.8):
            dates = pd.to_datetime(category, errors="coerce", format="mixed")
            labels = dates.dt.to_period("M").astype("string").fillna("(missing)")
        else:
            labels = category.astype("string").fillna("(missing)")
        work = pd.DataFrame({"__category": labels, "__measure": frame[y] if y else 1}, index=frame.index)
        grouped = work.groupby("__category", dropna=False)["__measure"].sum().sort_values(ascending=False)
        if grouped.lt(0).any():
            raise HTTPException(422, "Pie charts require non-negative grouped values. Choose a non-negative measure.")
        top = grouped.head(8)
        if len(grouped) > 8:
            other_label = "Other"
            while other_label in top.index:
                other_label = f"{other_label} (grouped)"
            top.loc[other_label] = grouped.iloc[8:].sum()
        pie_data = top.rename_axis(x).reset_index(name=y or "count")
        figure = px.pie(pie_data, names=x, values=y or "count", hole=0.28)
    elif kind == "histogram":
        figure = px.histogram(frame, x=x)
    elif kind in {"bar", "line"} and not y:
        counts = frame[x].astype("string").fillna("(missing)").value_counts().head(30).rename_axis(x).reset_index(name="count")
        figure = maker(counts, x=x, y="count")
    else:
        figure = maker(frame, x=x, y=y) if y else maker(frame, x=x)
    return {"figure": json.loads(figure.to_json())}


@app.post("/internal/datasets/{dataset_id}/tools/{tool_name}")
def run_tool(dataset_id: str, tool_name: str, body: dict[str, Any]) -> dict[str, Any]:
    frame = get_session(dataset_id).frame
    column = body.get("column")
    group = body.get("group_by")

    if tool_name == "dataset_overview":
        return profile(frame)
    if tool_name == "column_summary":
        if column not in frame:
            raise HTTPException(422, "Unknown column.")
        return next(item for item in profile(frame)["columns"] if item["name"] == column)
    if tool_name == "aggregate":
        if column not in frame or not pd.api.types.is_numeric_dtype(frame[column]):
            raise HTTPException(422, "Choose a numerical column.")
        operation = body.get("operation", "sum")
        if operation not in {"sum", "mean", "median", "min", "max", "count"}:
            raise HTTPException(422, "Unsupported aggregate operation.")
        series = frame[column].dropna()
        if group:
            if group not in frame:
                raise HTTPException(422, "Unknown grouping column.")
            result = getattr(frame.groupby(group)[column], operation)().sort_values(ascending=False).head(20)
            groups = [{"value": str(key), "value_result": json_scalar(value)} for key, value in result.items()]
            return {"column": column, "operation": operation, "groups": groups}
        return {"column": column, "operation": operation, "value": json_scalar(getattr(series, operation)())}
    if tool_name == "top_categories":
        if column not in frame:
            raise HTTPException(422, "Unknown column.")
        values = [{"value": str(key), "count": int(count)} for key, count in frame[column].value_counts().head(10).items()]
        return {"column": column, "values": values}
    if tool_name == "correlation":
        column_a, column_b = body.get("column_a"), body.get("column_b")
        if column_a not in frame or column_b not in frame or column_a == column_b:
            raise HTTPException(422, "Choose two different existing columns.")
        if not pd.api.types.is_numeric_dtype(frame[column_a]) or not pd.api.types.is_numeric_dtype(frame[column_b]):
            raise HTTPException(422, "Choose two numerical columns.")
        value = frame[[column_a, column_b]].corr().iloc[0, 1]
        return {"column_a": column_a, "column_b": column_b, "correlation": json_scalar(value)}
    if tool_name == "trend_summary":
        if column not in frame or group not in frame or column == group:
            raise HTTPException(422, "Choose different X and numeric measure columns.")
        if not pd.api.types.is_numeric_dtype(frame[group]):
            raise HTTPException(422, "Trend measure must be numeric.")
        work = frame[[column, group]].dropna().sort_values(column)
        return {
            "x": column,
            "measure": group,
            "first": json_scalar(work.iloc[0][group]) if len(work) else None,
            "last": json_scalar(work.iloc[-1][group]) if len(work) else None,
            "points": len(work),
        }
    raise HTTPException(422, "Unsupported analytical tool.")


@app.get("/internal/datasets/{dataset_id}/download")
def download(dataset_id: str, source: str = Query("current")) -> Response:
    session = get_session(dataset_id)
    frame = session.original if source == "original" else session.frame
    output = BytesIO()
    extension = Path(session.filename).suffix.lower()
    if extension in {".xlsx", ".xls"}:
        frame.to_excel(output, index=False, engine="openpyxl")
        media_type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        suffix = ".xlsx"
    else:
        frame.to_csv(output, index=False)
        media_type = "text/csv"
        suffix = ".csv"
    filename = f"{Path(session.filename).stem}-dataset{suffix}"
    return Response(output.getvalue(), media_type=media_type, headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@app.delete("/internal/datasets/{dataset_id}")
def delete_dataset(dataset_id: str) -> dict[str, bool]:
    with _lock:
        if _sessions.pop(dataset_id, None) is None:
            raise HTTPException(404, "Dataset not found or expired.")
    return {"deleted": True}
