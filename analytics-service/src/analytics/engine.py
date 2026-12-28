"""Deterministic dataset profiling, cleaning and EDA calculations."""
from __future__ import annotations

from io import BytesIO
import csv
import re
from typing import Literal, Optional

import numpy as np
import pandas as pd
from fastapi import HTTPException
from pydantic import BaseModel, Field
from scipy import stats

from src.data.sessions import Session


def json_scalar(value):
    if pd.isna(value):
        return None
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating,)):
        return float(value) if np.isfinite(value) else None
    if isinstance(value, (pd.Timestamp,)):
        return value.isoformat()
    return value


def profile(frame: pd.DataFrame) -> dict:
    cols = []
    for name in frame.columns:
        series = frame[name]
        numeric = pd.api.types.is_numeric_dtype(series)
        clean = series.dropna()
        summary = {}
        if numeric and len(clean):
            values = clean.astype(float)
            summary = {"mean": json_scalar(values.mean()), "median": json_scalar(values.median()), "min": json_scalar(values.min()), "max": json_scalar(values.max()), "std": json_scalar(values.std()), "variance": json_scalar(values.var()), "skew": json_scalar(values.skew()), "kurtosis": json_scalar(values.kurtosis())}
        mode = series.mode(dropna=True)
        warning = None
        if not numeric and len(clean):
            text = clean.astype("string").str.strip()
            numeric_values = pd.to_numeric(text, errors="coerce")
            numeric_rate = float(numeric_values.notna().mean())
            if numeric_rate >= 0.6:
                warning = {"suggested_type": "float", "unparsed_values": int(numeric_values.isna().sum()), "message": "Values appear numeric but are stored as text."}
            else:
                date_sample = text.head(100)
                dates = pd.to_datetime(date_sample, errors="coerce", format="mixed")
                date_rate = float(dates.notna().mean())
                if date_rate >= 0.6:
                    parsed = pd.to_datetime(text, errors="coerce", format="mixed")
                    warning = {"suggested_type": "datetime", "unparsed_values": int(parsed.isna().sum()), "message": "Values appear date-like but are stored as text."}
        cols.append({"name": str(name), "dtype": str(series.dtype), "kind": "numeric" if numeric else "categorical", "identifier": is_identifier_column(series, str(name)), "missing": int(series.isna().sum()), "unique": int(series.nunique(dropna=True)), "statistics": summary, "most_common": json_scalar(mode.iloc[0]) if not mode.empty else None, "type_warning": warning})
    return {"rows": len(frame), "columns_count": len(frame.columns), "missing_values": int(frame.isna().sum().sum()), "duplicate_rows": int(frame.duplicated().sum()), "numeric_columns": [str(c) for c in frame.select_dtypes(include="number").columns], "categorical_columns": [str(c) for c in frame.columns if not pd.api.types.is_numeric_dtype(frame[c])], "columns": cols}


def analyze(frame: pd.DataFrame) -> dict:
    numeric = frame.select_dtypes(include="number")
    eda = {"numerical": {}, "categorical": {}, "correlation": {}, "correlation_pairs": [], "outliers": {}, "date_trends": {}}
    for col in numeric:
        values = numeric[col].dropna()
        mode = values.mode()
        q1 = values.quantile(0.25) if len(values) else None
        q3 = values.quantile(0.75) if len(values) else None
        has_variation = values.nunique() > 1
        skew = stats.skew(values) if len(values) > 2 and has_variation else 0
        kurtosis = stats.kurtosis(values) if len(values) > 3 and has_variation else 0
        eda["numerical"][str(col)] = {"count": int(values.count()), "mean": json_scalar(values.mean()), "median": json_scalar(values.median()), "mode": json_scalar(mode.iloc[0]) if len(mode) else None, "min": json_scalar(values.min()), "max": json_scalar(values.max()), "std": json_scalar(values.std()), "variance": json_scalar(values.var()), "skew": json_scalar(skew), "kurtosis": json_scalar(kurtosis)}
        eda["numerical"][str(col)].update({"q1": json_scalar(q1), "q3": json_scalar(q3)})
        if len(values) >= 4 and not is_identifier_column(numeric[col], str(col)):
            spread = q3 - q1
            lower, upper = q1 - 1.5 * spread, q3 + 1.5 * spread
            outlier_count = int(((values < lower) | (values > upper)).sum())
            if outlier_count:
                eda["outliers"][str(col)] = {
                    "count": outlier_count,
                    "percentage": json_scalar(outlier_count / len(values) * 100),
                    "lower_bound": json_scalar(lower),
                    "upper_bound": json_scalar(upper),
                }
    for col in frame.columns:
        if col not in numeric.columns:
            eda["categorical"][str(col)] = [{"value": str(k), "count": int(v)} for k, v in frame[col].astype("string").fillna("(missing)").value_counts().head(20).items()]
    if len(numeric.columns) > 1:
        correlations = numeric.corr()
        eda["correlation"] = correlations.replace({np.nan: None}).to_dict()
        pairs = []
        for left_index, left in enumerate(correlations.columns):
            for right in correlations.columns[left_index + 1:]:
                value = correlations.loc[left, right]
                if pd.notna(value) and not is_identifier_column(numeric[left], str(left)) and not is_identifier_column(numeric[right], str(right)):
                    pairs.append({"column_a": str(left), "column_b": str(right), "correlation": json_scalar(value)})
        eda["correlation_pairs"] = sorted(pairs, key=lambda item: abs(item["correlation"]), reverse=True)[:20]
    measures = [col for col in numeric.columns if not is_identifier_column(numeric[col], str(col))][:20]
    date_candidates = []
    date_words = ("date", "time", "timestamp", "period")
    for col in frame.columns:
        if pd.api.types.is_numeric_dtype(frame[col]):
            continue
        series = frame[col]
        named_date = any(word in str(col).casefold() for word in date_words)
        if not named_date and not pd.api.types.is_datetime64_any_dtype(series):
            sample = series.dropna().astype("string").head(100)
            if sample.empty:
                continue
            parsed_sample = pd.to_datetime(sample, errors="coerce", format="mixed")
            if parsed_sample.notna().mean() < 0.8:
                continue
        dates = pd.to_datetime(series, errors="coerce", format="mixed")
        if dates.notna().mean() >= 0.8:
            date_candidates.append((col, dates))
    for date_col, dates in date_candidates[:10]:
        period = dates.dt.to_period("M").astype("string")
        work = pd.DataFrame({"period": period})
        trend_measures = {}
        for measure in measures:
            work[measure] = numeric[measure]
            grouped = work.dropna(subset=["period"]).groupby("period")[measure].agg(["count", "mean", "sum"]).tail(24)
            if grouped.empty:
                continue
            trend_measures[str(measure)] = [
                {"period": str(index), "count": int(row["count"]), "mean": json_scalar(row["mean"]), "sum": json_scalar(row["sum"])}
                for index, row in grouped.iterrows()
            ]
        if trend_measures:
            eda["date_trends"][str(date_col)] = trend_measures
    kpis = [{"label": "Total records", "value": len(frame), "format": "integer"}]
    for col in numeric.columns:
        if is_identifier_column(numeric[col], str(col)):
            continue
        series = numeric[col].dropna()
        if series.nunique() > 1:
            kpis.extend([{"label": f"{col} total", "value": json_scalar(series.sum()), "format": "number"}, {"label": f"{col} average", "value": json_scalar(series.mean()), "format": "number"}])
        if len(kpis) >= 7:
            break
    return {"profile": profile(frame), "eda": eda, "kpis": kpis}


def is_identifier_column(series: pd.Series, name: str) -> bool:
    """Avoid surfacing identifiers as business KPIs.

    This adapts the original project's identifier heuristics to the simplified
    analytics service: use whole-word semantic hints and exact sequential
    numeric patterns without suppressing metrics that merely contain "id".
    """
    words = set(re.findall(r"[a-z0-9]+", name.casefold()))
    if words & {"id", "uuid", "guid", "key", "code", "sku", "zip", "postal", "postcode", "identifier", "iban"}:
        return True
    if "number" in words and words & {"account", "customer", "order", "product", "item", "transaction", "invoice", "booking", "session"}:
        return True
    values = pd.to_numeric(series, errors="coerce").dropna().unique()
    if len(values) >= 8:
        ordered = np.sort(values.astype(float))
        if np.allclose(np.diff(ordered), 1):
            return True
    return False


def snapshot(session: Session) -> dict:
    analysis = analyze(session.frame)
    frame = session.frame
    duplicate_rows = frame.loc[frame.duplicated(keep=False)].head(20)
    duplicate_preview = [
        {str(key): json_scalar(value) for key, value in row.items()}
        for row in duplicate_rows.to_dict("records")
    ]
    return {
        "dataset_id": session.id,
        "filename": session.filename,
        "rows": len(frame),
        "columns_count": len(frame.columns),
        "is_cleaned": session.cleaned is not None,
        "cleaning_summary": session.cleaning_summary,
        "duplicate_preview": duplicate_preview,
        **analysis,
        "preview": [
            {str(key): json_scalar(value) for key, value in row.items()}
            for row in frame.head(30).to_dict("records")
        ],
    }


def read_csv(content: bytes) -> pd.DataFrame:
    failures = []
    for encoding in ("utf-8-sig", "utf-8", "utf-16", "cp1252", "latin1"):
        try:
            frame = pd.read_csv(BytesIO(content), encoding=encoding)
            if len(frame.columns) == 1:
                sample = content[:8192].decode(encoding, errors="ignore")
                try:
                    delimiter = csv.Sniffer().sniff(sample, delimiters=",;\t|").delimiter
                except csv.Error:
                    delimiter = None
                if delimiter and delimiter != ",":
                    frame = pd.read_csv(BytesIO(content), encoding=encoding, sep=delimiter)
            return frame
        except (UnicodeError, pd.errors.ParserError, LookupError) as exc:
            failures.append(exc)
    raise ValueError("CSV encoding or structure is unsupported.") from (failures[-1] if failures else None)


class CleanOptions(BaseModel):
    missing_strategy: Literal["keep", "drop_rows", "fill_numeric_mean", "fill_numeric_median", "fill_numeric_mode", "fill_categorical_mode"] = "keep"
    remove_duplicates: bool = False
    drop_columns_threshold: Optional[float] = Field(None, ge=0, le=100)
    trim_whitespace: bool = False
    empty_strings_to_missing: bool = False
    case_columns: list[str] = Field(default_factory=list)
    case_strategy: Literal["lower", "upper", "title"] = "lower"
    conversions: dict[str, Literal["integer", "float", "string", "datetime"]] = Field(default_factory=dict)


def clean(frame: pd.DataFrame, opts: CleanOptions) -> tuple[pd.DataFrame, dict]:
    """Apply selected operations to a copy and return an auditable summary."""
    out = frame.copy(deep=True)
    summary = {
        "rows_before": len(frame),
        "rows_after": len(frame),
        "rows_removed": 0,
        "duplicates_removed": 0,
        "missing_values_filled": 0,
        "columns_modified": [],
        "columns_removed": [],
        "failed_conversions": [],
        "unfilled_columns": [],
    }
    modified = set()

    if opts.trim_whitespace:
        for col in out.select_dtypes(include=["object", "string"]).columns:
            trimmed = out[col].map(lambda value: value.strip() if isinstance(value, str) else value)
            if not trimmed.equals(out[col]):
                out[col] = trimmed
                modified.add(str(col))

    if opts.empty_strings_to_missing:
        before = out.isna().sum().sum()
        out = out.replace(r"^\s*$", pd.NA, regex=True)
        if out.isna().sum().sum() > before:
            modified.update(str(col) for col in out.columns if out[col].isna().sum() > frame[col].isna().sum())

    case_method = {"lower": str.lower, "upper": str.upper, "title": str.title}[opts.case_strategy]
    for col in opts.case_columns:
        if col not in out:
            raise HTTPException(422, f"Unknown column: {col}")
        if not (pd.api.types.is_object_dtype(out[col]) or pd.api.types.is_string_dtype(out[col])):
            raise HTTPException(422, f"Text casing can only be applied to text column '{col}'.")
        cased = out[col].map(lambda value: case_method(value) if isinstance(value, str) else value)
        if not cased.equals(out[col]):
            out[col] = cased
            modified.add(str(col))

    for col, target in opts.conversions.items():
        if col not in out:
            raise HTTPException(422, f"Unknown column: {col}")
        source = out[col]
        try:
            if target == "string":
                converted = source.astype("string")
                failed = pd.Series(False, index=source.index)
            elif target == "datetime":
                converted = pd.to_datetime(source, errors="coerce", format="mixed")
                failed = source.notna() & converted.isna()
            else:
                converted = pd.to_numeric(source, errors="coerce")
                failed = source.notna() & converted.isna()
                if target == "integer":
                    fractional = converted.notna() & (converted % 1 != 0)
                    failed = failed | fractional
                    converted = converted.astype("Int64") if not failed.any() else converted
                elif target == "float":
                    converted = converted.astype("Float64")
        except (ValueError, TypeError, OverflowError) as exc:
            summary["failed_conversions"].append({
                "column": str(col),
                "target": target,
                "failed_count": int(source.notna().sum()),
                "message": f"Could not convert all non-empty values to {target}.",
            })
            continue
        if failed.any():
            summary["failed_conversions"].append({
                "column": str(col),
                "target": target,
                "failed_count": int(failed.sum()),
                "message": f"{int(failed.sum())} value(s) could not be converted; original values were kept.",
            })
            continue
        if str(source.dtype) != str(converted.dtype):
            out[col] = converted
            modified.add(str(col))

    if opts.drop_columns_threshold is not None:
        drop = [col for col in out if out[col].isna().mean() * 100 > opts.drop_columns_threshold]
        if len(drop) == len(out.columns):
            raise HTTPException(422, "Threshold would remove all columns.")
        out = out.drop(columns=drop)
        summary["columns_removed"] = [str(col) for col in drop]
        modified.update(str(col) for col in drop)

    strategy = opts.missing_strategy
    if strategy == "drop_rows":
        out = out.dropna()
    elif strategy.startswith("fill_"):
        for col in out:
            series = out[col]
            is_num = pd.api.types.is_numeric_dtype(series)
            if strategy.startswith("fill_numeric") and not is_num:
                continue
            if strategy == "fill_categorical_mode" and is_num:
                continue
            missing = int(series.isna().sum())
            if not missing:
                continue
            valid = series.dropna()
            if valid.empty:
                summary["unfilled_columns"].append(str(col))
                continue
            if strategy == "fill_numeric_mean":
                value = valid.mean()
            elif strategy == "fill_numeric_median":
                value = valid.median()
            else:
                modes = valid.mode(dropna=True)
                if modes.empty:
                    summary["unfilled_columns"].append(str(col))
                    continue
                value = modes.iloc[0]
            out[col] = series.fillna(value)
            summary["missing_values_filled"] += missing
            modified.add(str(col))

    if opts.remove_duplicates:
        summary["duplicates_removed"] = int(out.duplicated(keep="first").sum())
        if summary["duplicates_removed"]:
            out = out.drop_duplicates(keep="first")

    summary["rows_after"] = len(out)
    summary["rows_removed"] = len(frame) - len(out)
    summary["columns_modified"] = sorted(modified)
    return out, summary
