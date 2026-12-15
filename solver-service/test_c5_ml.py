import numpy as np
from fastapi.testclient import TestClient
from main import app
from risk_predictor import predict_project_risk

client = TestClient(app)


def test_cold_start_gate_active_when_history_below_15():
    res = predict_project_risk({
        "project_id": 101,
        "budget": 100000,
        "budget_known": True,
        "committed_cost": 140000,
        "actual_cost": 90000,
        "member_count": 4,
        "overloaded_member_count": 3,
        "avg_utilization_pct": 122.0,
        "overdue_demand_count": 2,
        "days_remaining": 10,
        "historical_snapshots": [],
    })
    assert res["cold_start_active"] is True
    assert res["model_source"] == "calibrated_baseline"
    metrics = res["model_card"]["metrics"]
    assert 0.65 <= metrics["roc_auc"] <= 0.99
    assert 0.0 <= metrics["brier_score"] <= 0.25
    assert metrics["quality_gate_passed"] is True


def test_tenant_ml_activates_with_15_plus_informative_snapshots():
    snaps = []
    for i in range(30):
        delayed = i % 2 == 0
        snaps.append({
            "project_id": (i % 5) + 1,
            "utilisation_pct": 118.0 if delayed else 62.0,
            "overload_weeks": 3 if delayed else 0,
            "budget_burn_ratio": 1.40 if delayed else 0.50,
            "overdue_demand_count": 2 if delayed else 0,
            "schedule_pressure": 0.88 if delayed else 0.18,
            "hours_burn_ratio": 1.25 if delayed else 0.65,
            "delayed_outcome": delayed,
            "cost_overrun_pct": 38.0 if delayed else 0.0,
        })
    res = predict_project_risk({
        "project_id": 102,
        "budget": 200000,
        "budget_known": True,
        "committed_cost": 260000,
        "actual_cost": 180000,
        "member_count": 5,
        "overloaded_member_count": 4,
        "avg_utilization_pct": 118.0,
        "overdue_demand_count": 2,
        "days_remaining": 8,
        "historical_snapshots": snaps,
    })
    assert res["cold_start_active"] is False
    assert res["model_source"] == "tenant_ml"
    assert res["model_card"]["metrics"]["quality_gate_passed"] is True
    assert res["delay_probability"] > 60.0


def test_negative_quality_gate_rejects_random_noisy_tenant_history():
    rng = np.random.default_rng(123)
    noisy_snaps = []
    for i in range(30):
        noisy_snaps.append({
            "project_id": (i % 5) + 1,
            "utilisation_pct": float(rng.uniform(50, 120)),
            "overload_weeks": int(rng.integers(0, 4)),
            "budget_burn_ratio": float(rng.uniform(0.4, 1.4)),
            "overdue_demand_count": int(rng.integers(0, 3)),
            "schedule_pressure": float(rng.uniform(0.1, 0.9)),
            "delayed_outcome": bool(rng.integers(0, 2)),
            "cost_overrun_pct": float(rng.uniform(0, 50)),
        })
    res = predict_project_risk({
        "project_id": 105,
        "budget": 100000,
        "budget_known": True,
        "committed_cost": 90000,
        "member_count": 3,
        "avg_utilization_pct": 80.0,
        "historical_snapshots": noisy_snaps,
    })
    assert res["cold_start_active"] is True
    assert res["model_card"]["metrics"]["quality_gate_passed"] is False
    assert res["model_source"] == "calibrated_baseline"
    assert "Tenant gate rejected" in res["model_card"]["metrics"]["training_source"]


def test_single_class_tenant_history_reports_clear_reason():
    snaps = [
        {"project_id": (i % 5) + 1, "utilisation_pct": 70.0, "delayed_outcome": False, "cost_overrun_pct": 0.0, "budget_burn_ratio": 0.6}
        for i in range(30)
    ]
    res = predict_project_risk({
        "project_id": 106,
        "budget": 100000,
        "budget_known": True,
        "committed_cost": 60000,
        "member_count": 3,
        "avg_utilization_pct": 70.0,
        "historical_snapshots": snaps,
    })
    assert res["model_source"] == "calibrated_baseline"
    assert "single-class tenant history" in res["model_card"]["metrics"]["training_source"]


def test_unknown_budget_caps_overrun_probability():
    res = predict_project_risk({
        "project_id": 103,
        "budget": 0,
        "budget_known": False,
        "committed_cost": 50000,
        "actual_cost": 20000,
        "member_count": 2,
        "overloaded_member_count": 0,
        "avg_utilization_pct": 70.0,
        "overdue_demand_count": 0,
        "days_remaining": 60,
        "historical_snapshots": [],
    })
    assert res["cost_overrun_probability"] is None
    assert res["projected_final_cost"] == 50000.0


def test_fastapi_predict_and_train_endpoints(monkeypatch):
    monkeypatch.setenv("SOLVER_API_KEY", "test-secret-key-2026")
    headers = {"X-API-Key": "test-secret-key-2026"}
    r1 = client.get("/health")
    assert r1.status_code == 200
    r2 = client.post("/predict/risk", headers=headers, json={"project_id": 104, "budget": 50000, "budget_known": True, "committed_cost": 40000, "member_count": 2, "avg_utilization_pct": 75.0})
    assert r2.status_code == 200
    r3 = client.post("/train/risk", headers=headers, json={"historical_snapshots": []})
    assert r3.status_code == 200
    assert r3.json()["model_source"] == "calibrated_baseline"
    assert r3.json()["cold_start_active"] is True
