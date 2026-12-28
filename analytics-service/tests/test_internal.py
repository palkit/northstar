from io import BytesIO

from fastapi.testclient import TestClient
from openpyxl import Workbook

from main import app
from src.analytics.engine import analyze
from src.api import routes
from src.data import sessions

client = TestClient(app)


def upload_csv():
    return client.post("/internal/datasets", files={"dataset": ("sample.csv", b"Region,Sales,Quantity\nNorth,10,1\nSouth,20,2\nNorth,15,2\n", "text/csv")})


def test_upload_profile_kpis_and_eda():
    response = upload_csv()
    assert response.status_code == 200
    data = response.json()
    assert data["profile"]["rows"] == 3
    assert data["profile"]["numeric_columns"] == ["Sales", "Quantity"]
    assert any(kpi["label"] == "Sales total" and kpi["value"] == 45 for kpi in data["kpis"])
    assert data["eda"]["numerical"]["Sales"]["median"] == 15


def test_clean_preview_apply_reset_and_original_download():
    data = upload_csv().json()
    dataset_id = data["dataset_id"]
    options = {"missing_strategy": "keep", "remove_duplicates": True}
    preview = client.post(f"/internal/datasets/{dataset_id}/clean/preview", json=options).json()
    assert preview["after"]["rows"] == 3
    assert client.get(f"/internal/datasets/{dataset_id}").json()["is_cleaned"] is False
    applied = client.post(f"/internal/datasets/{dataset_id}/clean/apply", json=options).json()
    assert applied["is_cleaned"] is True
    assert client.get(f"/internal/datasets/{dataset_id}/download?source=original").status_code == 200
    assert client.post(f"/internal/datasets/{dataset_id}/clean/reset", json={}).json()["is_cleaned"] is False


def test_tool_validation_and_actual_group_aggregation():
    dataset_id = upload_csv().json()["dataset_id"]
    result = client.post(f"/internal/datasets/{dataset_id}/tools/aggregate", json={"column": "Sales", "operation": "sum", "group_by": "Region"})
    assert result.status_code == 200
    assert result.json()["groups"][0] == {"value": "North", "value_result": 25}
    assert client.post(f"/internal/datasets/{dataset_id}/tools/aggregate", json={"column": "missing", "operation": "sum"}).status_code == 422


def test_expired_or_unknown_dataset_returns_404():
    assert client.get("/internal/datasets/not-a-session").status_code == 404


def test_excel_upload_and_plotly_chart_generation():
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["Region", "Sales"])
    sheet.append(["North", 10])
    sheet.append(["South", 20])
    file = BytesIO()
    workbook.save(file)
    response = client.post("/internal/datasets", files={"dataset": ("sample.xlsx", file.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})
    assert response.status_code == 200
    dataset = response.json()
    chart = client.post(f"/internal/datasets/{dataset['dataset_id']}/chart", json={"chart_type": "bar", "x": "Region", "y": "Sales"})
    assert chart.status_code == 200
    assert chart.json()["figure"]["data"][0]["type"] == "bar"


def test_csv_upload_accepts_bom_semicolon_and_windows_encoding():
    semicolon = "\ufeffRegion;Sales\nNorth;10\nSouth;20\n".encode("utf-8")
    response = client.post("/internal/datasets", files={"dataset": ("semicolon.csv", semicolon, "text/csv")})
    assert response.status_code == 200
    assert response.json()["profile"]["numeric_columns"] == ["Sales"]

    windows = b"City,Sales\nMontr\xe9al,10\nQuebec,20\n"
    response = client.post("/internal/datasets", files={"dataset": ("windows.csv", windows, "text/csv")})
    assert response.status_code == 200
    assert response.json()["preview"][0]["City"] == "Montr\xe9al"


def test_dataset_session_expiration(monkeypatch):
    dataset_id = upload_csv().json()["dataset_id"]
    monkeypatch.setattr(sessions, "SESSION_TTL_SECONDS", 0)
    assert client.get(f"/internal/datasets/{dataset_id}").status_code == 404


def test_kpis_skip_identifiers_without_substring_false_positives():
    import pandas as pd

    result = analyze(pd.DataFrame({
        "Row ID": range(1, 11),
        "Postal Code": range(10000, 10010),
        "Valid": [0, 1] * 5,
    }))
    labels = [item["label"] for item in result["kpis"]]
    assert "Row ID total" not in labels
    assert "Postal Code total" not in labels
    assert "Valid total" in labels


def test_all_supported_chart_types_generate_plotly_json():
    dataset_id = upload_csv().json()["dataset_id"]
    charts = [
        ("bar", "Region", "Sales"),
        ("line", "Region", "Sales"),
        ("pie", "Region", "Sales"),
        ("scatter", "Quantity", "Sales"),
        ("histogram", "Sales", None),
    ]
    for kind, x, y in charts:
        response = client.post(f"/internal/datasets/{dataset_id}/chart", json={"chart_type": kind, "x": x, "y": y})
        assert response.status_code == 200, f"{kind} chart failed: {response.text}"
        assert response.json()["figure"]["data"]


def test_pie_chart_groups_high_cardinality_categories_and_date_columns():
    rows = "Date,Category,Amount\n" + "".join(
        f"2025-{(index % 12) + 1:02d}-01,Category {index},1\n" for index in range(40)
    )
    dataset_id = client.post("/internal/datasets", files={"dataset": ("many-categories.csv", rows.encode(), "text/csv")}).json()["dataset_id"]
    category_chart = client.post(f"/internal/datasets/{dataset_id}/chart", json={"chart_type": "pie", "x": "Category", "y": "Amount"})
    date_chart = client.post(f"/internal/datasets/{dataset_id}/chart", json={"chart_type": "pie", "x": "Date"})
    assert category_chart.status_code == 200
    assert len(category_chart.json()["figure"]["data"][0]["labels"]) == 9
    assert "Other" in category_chart.json()["figure"]["data"][0]["labels"]
    assert date_chart.status_code == 200
    assert len(date_chart.json()["figure"]["data"][0]["labels"]) == 9


def test_clean_preview_reports_duplicate_fill_and_failed_conversion_without_mutating_original():
    csv_bytes = b"Group,Amount,AsNumber\nA,10,bad\nA,10,bad\nB,,4\n"
    uploaded = client.post("/internal/datasets", files={"dataset": ("quality.csv", csv_bytes, "text/csv")}).json()
    dataset_id = uploaded["dataset_id"]
    options = {
        "missing_strategy": "fill_numeric_mean",
        "remove_duplicates": True,
        "conversions": {"AsNumber": "float"},
    }
    preview = client.post(f"/internal/datasets/{dataset_id}/clean/preview", json=options)
    assert preview.status_code == 200
    summary = preview.json()["summary"]
    assert summary["duplicates_removed"] == 1
    assert summary["rows_removed"] == 1
    assert summary["missing_values_filled"] == 1
    assert summary["columns_modified"] == ["Amount"]
    assert summary["failed_conversions"][0]["failed_count"] == 2
    assert len(preview.json()["duplicate_preview"]) == 2
    assert client.get(f"/internal/datasets/{dataset_id}").json()["rows"] == 3

    applied = client.post(f"/internal/datasets/{dataset_id}/clean/apply", json=options)
    assert applied.status_code == 200
    assert applied.json()["rows"] == 2
    assert applied.json()["cleaning_summary"]["duplicates_removed"] == 1
    reset = client.post(f"/internal/datasets/{dataset_id}/clean/reset", json={})
    assert reset.json()["rows"] == 3
    assert reset.json()["cleaning_summary"] is None


def test_eda_has_quartiles_outlier_summary_and_generic_date_trends():
    import pandas as pd

    frame = pd.DataFrame({
        "Observed At": pd.to_datetime(["2025-01-01", "2025-01-15", "2025-02-01", "2025-02-15", "2025-03-01"]),
        "Revenue": [1, 2, 3, 4, 100],
    })
    eda = analyze(frame)["eda"]
    assert eda["numerical"]["Revenue"]["q1"] == 2
    assert eda["numerical"]["Revenue"]["q3"] == 4
    assert eda["outliers"]["Revenue"]["count"] == 1
    assert list(eda["date_trends"]["Observed At"]["Revenue"])[0]["period"] == "2025-01"


def test_analysis_returns_ranked_non_identifier_correlations():
    import pandas as pd

    result = analyze(pd.DataFrame({
        "Row ID": range(1, 9),
        "Sales": [2, 4, 6, 8, 10, 12, 14, 16],
        "Profit": [1, 2, 4, 3, 5, 7, 6, 9],
    }))
    pairs = result["eda"]["correlation_pairs"]
    assert pairs[0]["column_a"] == "Sales"
    assert pairs[0]["column_b"] == "Profit"
    assert "Row ID" not in {pairs[0]["column_a"], pairs[0]["column_b"]}


def test_profile_marks_identifiers_and_suggests_numeric_and_date_types():
    import pandas as pd
    from src.analytics.engine import profile

    result = profile(pd.DataFrame({
        "Customer ID": ["C1", "C2", "C3"],
        "Amount": ["10", "20", "30"],
        "Recorded": ["2025-01-01", "2025-02-01", "2025-03-01"],
        "Region": ["North", "South", "North"],
    }))
    columns = {item["name"]: item for item in result["columns"]}
    assert columns["Customer ID"]["identifier"] is True
    assert columns["Amount"]["type_warning"]["suggested_type"] == "float"
    assert columns["Recorded"]["type_warning"]["suggested_type"] == "datetime"
    assert columns["Region"]["type_warning"] is None


def test_upload_rejects_empty_and_unsupported_files():
    empty = client.post("/internal/datasets", files={"dataset": ("empty.csv", b"", "text/csv")})
    unsupported = client.post("/internal/datasets", files={"dataset": ("notes.txt", b"hello", "text/plain")})
    assert empty.status_code == 400
    assert unsupported.status_code == 415


def test_internal_service_token_is_required_when_configured(monkeypatch):
    monkeypatch.setattr(routes, "INTERNAL_TOKEN", "test-only-secret")
    denied = client.get("/internal/health")
    allowed = client.get("/internal/health", headers={"x-internal-token": "test-only-secret"})
    assert denied.status_code == 401
    assert allowed.status_code == 200
