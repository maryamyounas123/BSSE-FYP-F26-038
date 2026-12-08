import os
import sys
import numpy as np
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import main
from risk_predictor import (
    CACHE_DIR,
    MAX_CACHE_FILES,
    predict_project_risk,
    train_or_load_models,
)


def _make_informative_history(n: int = 30, unique_projects: bool = False):
    rng = np.random.default_rng(123)
    rows = []
    for i in range(n):
        delayed = i % 2 == 1
        util = float(rng.uniform(108, 138)) if delayed else float(rng.uniform(48, 76))
        burn = float(rng.uniform(1.08, 1.45)) if delayed else float(rng.uniform(0.32, 0.72))
        sched = float(rng.uniform(0.75, 0.98)) if delayed else float(rng.uniform(0.10, 0.40))
        overload = int(rng.integers(3, 7)) if delayed else 0
        scope = int(rng.integers(2, 5)) if delayed else 0
        rows.append(
            {
                "project_id": (i + 1) if unique_projects else ((i % 5) + 1),
                "utilisation_pct": util,
                "overload_weeks": overload,
                "budget_burn_ratio": burn,
                "scope_changes": scope,
                "schedule_pressure": sched,
                "hours_burn_ratio": burn,
                "team_size": 5,
                "delayed_outcome": delayed,
                "cost_overrun_pct": 28.0 if delayed else -5.0,
            }
        )
    return rows


def test_fastapi_service_boot_and_fail_closed_auth(monkeypatch):
    client = TestClient(main.app)
    r_health = client.get("/health")
    assert r_health.status_code == 200
    assert r_health.json()["status"] == "ok"

    monkeypatch.delenv("SOLVER_API_KEY", raising=False)
    monkeypatch.delenv("SOLVER_ALLOW_UNAUTHENTICATED", raising=False)
    r_unconf = client.post("/train/risk", json={"historical_snapshots": []})
    assert r_unconf.status_code == 503

    monkeypatch.setenv("SOLVER_API_KEY", "test-secret-key-2026")
    r_no_key = client.post("/train/risk", json={"historical_snapshots": []})
    assert r_no_key.status_code == 401

    r_ok = client.post(
        "/feasibility/analyze",
        headers={"X-API-Key": "test-secret-key-2026"},
        json={"budget": 500000, "duration_weeks": 12, "roles": []},
    )
    assert r_ok.status_code in (200, 422)


def test_cold_start_and_informative_promotion():
    cold = train_or_load_models(_make_informative_history(14), force_retrain=True)
    assert cold.model_source == "calibrated_baseline"
    assert cold.cold_start_active is True

    promoted = train_or_load_models(_make_informative_history(30, unique_projects=False), force_retrain=True)
    assert promoted.model_source == "tenant_ml"
    assert promoted.cold_start_active is False
    assert promoted.quality_gate_passed is True
    assert promoted.roc_auc >= 0.75


def test_pure_noise_never_promotes_group_and_stratified():
    # Test both Group-CV (5 projects) and Repeated-Stratified-CV (unique projects) across 100 trials
    promotions = 0
    for unique_projects in (False, True):
        for seed in range(50):
            rng = np.random.default_rng(9000 + seed)
            n = 32
            rows = []
            for i in range(n):
                rows.append(
                    {
                        "project_id": (i + 1) if unique_projects else ((i % 5) + 1),
                        "utilisation_pct": float(rng.uniform(40, 130)),
                        "overload_weeks": int(rng.integers(0, 6)),
                        "budget_burn_ratio": float(rng.uniform(0.3, 1.4)),
                        "scope_changes": int(rng.integers(0, 4)),
                        "schedule_pressure": float(rng.uniform(0.05, 0.95)),
                        "hours_burn_ratio": float(rng.uniform(0.3, 1.4)),
                        "team_size": int(rng.integers(2, 10)),
                        "delayed_outcome": bool(i % 2 == 0),
                        "cost_overrun_pct": float(rng.uniform(-10, 35)),
                    }
                )
            art = train_or_load_models(rows, force_retrain=False)
            if art.model_source == "tenant_ml":
                promotions += 1
            else:
                assert art.cold_start_active is True
                assert art.quality_gate_passed is False
    assert promotions == 0


def test_strict_validation_422_and_boolean_parsing(monkeypatch):
    monkeypatch.setenv("SOLVER_API_KEY", "test-secret-key-2026")
    client = TestClient(main.app)
    headers = {"X-API-Key": "test-secret-key-2026"}

    # NaN / Inf / negative / list field / oversized history must all return 422 (never 500)
    for bad_payload in [
        {"project_id": 1, "budget": "NaN"},
        {"project_id": 1, "budget": -500},
        {"project_id": 1, "historical_snapshots": [{"utilisation_pct": [1, 2], "delayed_outcome": True}]},
        {"project_id": 1, "historical_snapshots": [{"utilisation_pct": 80, "delayed_outcome": "not-a-bool"}]},
        {"project_id": 1, "historical_snapshots": [{"utilisation_pct": 80, "delayed_outcome": None}] * 501},
    ]:
        resp = client.post("/predict/risk", headers=headers, json=bad_payload)
        assert resp.status_code == 422

    # String "false" must parse as False (not True!), and None must be skipped as unlabelled
    snaps = [
        {"project_id": i, "utilisation_pct": 60, "delayed_outcome": "false", "cost_overrun_pct": 0}
        for i in range(15)
    ] + [
        {"project_id": i + 20, "utilisation_pct": 95, "delayed_outcome": None, "cost_overrun_pct": None}
        for i in range(15)
    ]
    res = predict_project_risk({"project_id": 1, "budget": 100000, "committed_cost": 50000, "historical_snapshots": snaps})
    assert res["cold_start_active"] is True
    assert res["model_source"] == "calibrated_baseline"


def test_cache_is_bounded():
    pkl_files = [fn for fn in os.listdir(CACHE_DIR) if fn.endswith(".pkl")]
    assert len(pkl_files) <= MAX_CACHE_FILES
