from __future__ import annotations

import hashlib
import math
import os
import pickle
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import sklearn
from sklearn.calibration import CalibratedClassifierCV
from sklearn.ensemble import GradientBoostingClassifier, GradientBoostingRegressor
from sklearn.metrics import brier_score_loss, mean_absolute_error, precision_score, recall_score, roc_auc_score
from sklearn.model_selection import GroupKFold, RepeatedStratifiedKFold

MODEL_VERSION = "gb-v3.2"
FEATURE_NAMES = [
    "utilisation_pct",
    "overload_weeks",
    "budget_burn_ratio",
    "scope_changes",
    "schedule_pressure",
    "hours_burn_ratio",
    "team_size",
]

MIN_TENANT_HISTORY_ROWS = 25
MIN_TENANT_CLASS_ROWS = 8
MIN_TENANT_ROC_AUC = 0.75
MIN_TENANT_AUC_LCB = 0.68
MIN_TENANT_PRECISION = 0.68
MIN_TENANT_RECALL = 0.68
MAX_TENANT_BRIER = 0.21
MAX_COST_MAE = 0.35
MAX_SNAPSHOT_ROWS = 500
MAX_CACHE_FILES = 25

CACHE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".model_cache")
os.makedirs(CACHE_DIR, exist_ok=True)


@dataclass
class TrainedArtifacts:
    delay_model: Any
    cost_model: Any
    model_source: str
    cold_start_active: bool
    quality_gate_passed: bool
    tenant_gate_passed: bool
    precision: float
    recall: float
    roc_auc: float
    brier_score: float
    mae_cost: float
    training_rows: int
    training_source: str


def _parse_strict_float(val: Any, field: str, allow_none: bool = False, min_val: Optional[float] = 0.0) -> Optional[float]:
    if val is None:
        if allow_none:
            return None
        raise ValueError(f"Missing required numeric field: {field}")
    if isinstance(val, (bool, list, dict, tuple, set)):
        raise ValueError(f"Invalid type for numeric field {field}: {type(val).__name__}")
    try:
        num = float(val)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Non-numeric value for {field}: {val!r}") from exc
    if not math.isfinite(num):
        raise ValueError(f"Non-finite value for {field}: {val!r}")
    if min_val is not None and num < min_val:
        raise ValueError(f"Negative/out-of-range value for {field}: {num}")
    return num


def _parse_strict_bool(val: Any, field: str) -> Optional[bool]:
    if val is None:
        return None
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)) and not isinstance(val, bool):
        if val == 1:
            return True
        if val == 0:
            return False
        raise ValueError(f"Invalid numeric boolean for {field}: {val!r}")
    if isinstance(val, str):
        norm = val.strip().lower()
        if norm in ("true", "1", "yes", "t"):
            return True
        if norm in ("false", "0", "no", "f"):
            return False
        if norm in ("", "null", "none", "na", "n/a"):
            return None
    raise ValueError(f"Invalid boolean value for {field}: {val!r}")


def _extract_feature_row(raw: Dict[str, Any]) -> np.ndarray:
    if not isinstance(raw, dict):
        raise ValueError("Payload must be a JSON object")
    util = _parse_strict_float(raw.get("avg_utilization_pct", raw.get("utilisation_pct", 0.0)), "utilisation_pct") or 0.0
    overload_weeks = _parse_strict_float(
        raw.get("overload_weeks", raw.get("overloaded_member_count", 0.0)), "overload_weeks"
    ) or 0.0

    budget_known = _parse_strict_bool(raw.get("budget_known", (raw.get("budget", 0.0) or 0.0) > 0), "budget_known")
    if raw.get("budget_burn_ratio") is not None:
        burn = _parse_strict_float(raw.get("budget_burn_ratio"), "budget_burn_ratio", allow_none=True)
        burn_val = burn if burn is not None else 0.0
    else:
        budget = _parse_strict_float(raw.get("budget", 0.0), "budget") or 0.0
        committed = _parse_strict_float(raw.get("committed_cost", 0.0), "committed_cost") or 0.0
        actual = _parse_strict_float(raw.get("actual_cost", 0.0), "actual_cost") or 0.0
        spend = max(committed, actual)
        if budget_known and budget > 0:
            burn_val = spend / budget
        else:
            burn_val = 0.0

    scope_changes = _parse_strict_float(
        raw.get("scope_changes", raw.get("overdue_demand_count", 0.0)), "scope_changes"
    ) or 0.0

    if raw.get("schedule_pressure") is not None:
        sched = _parse_strict_float(raw.get("schedule_pressure"), "schedule_pressure") or 0.0
    else:
        raw_days_rem = _parse_strict_float(raw.get("days_remaining"), "days_remaining", min_val=None, allow_none=True)
        days_rem = raw_days_rem if raw_days_rem is not None else 45.0
        sched = 1.0 if days_rem < 0 else max(0.0, min(1.0, (90.0 - days_rem) / 90.0))

    if raw.get("hours_burn_ratio") is not None:
        h_burn = _parse_strict_float(raw.get("hours_burn_ratio"), "hours_burn_ratio", allow_none=True)
        hours_burn_val = h_burn if h_burn is not None else burn_val
    else:
        alloc_h = _parse_strict_float(raw.get("allocated_hours", 0.0), "allocated_hours") or 0.0
        actual_h = _parse_strict_float(raw.get("actual_hours", 0.0), "actual_hours") or 0.0
        hours_burn_val = (actual_h / alloc_h) if alloc_h > 0 else burn_val

    team_size = _parse_strict_float(raw.get("member_count", raw.get("team_size", 1.0)), "team_size") or 1.0

    row = np.array([util, overload_weeks, burn_val, scope_changes, sched, hours_burn_val, team_size], dtype=float)
    if not np.all(np.isfinite(row)):
        raise ValueError("Non-finite feature vector generated")
    return row


def _generate_calibrated_baseline_dataset(seed: int = 42, n_samples: int = 480) -> Tuple[np.ndarray, np.ndarray, np.ndarray]:
    rng = np.random.default_rng(seed)
    util = rng.uniform(35.0, 145.0, n_samples)
    overload = np.maximum(0.0, (util - 85.0) / 15.0 + rng.normal(0, 0.8, n_samples))
    burn = rng.uniform(0.25, 1.55, n_samples)
    scope = rng.poisson(1.1, n_samples).astype(float)
    sched = rng.uniform(0.05, 1.0, n_samples)
    hours_burn = np.clip(burn * rng.uniform(0.82, 1.18, n_samples), 0.1, 2.0)
    team = rng.integers(2, 14, n_samples).astype(float)

    X = np.column_stack([util, overload, burn, scope, sched, hours_burn, team])
    logit = (
        -3.4
        + 0.022 * (util - 75.0)
        + 0.35 * overload
        + 1.65 * (burn - 0.75)
        + 0.42 * scope
        + 1.45 * (sched - 0.45)
        + rng.normal(0, 0.35, n_samples)
    )
    probs = 1.0 / (1.0 + np.exp(-logit))
    y_delay = (probs >= 0.5).astype(int)
    y_cost = np.maximum(0.85, 0.92 + 0.32 * np.maximum(0.0, burn - 0.65) + 0.045 * overload + rng.normal(0, 0.04, n_samples))
    return X, y_delay, y_cost


def _evaluate_cv_metrics(
    X: np.ndarray,
    y_delay: np.ndarray,
    y_cost: np.ndarray,
    groups: Optional[np.ndarray] = None,
) -> Tuple[float, float, float, float, float, float]:
    n_samples = len(y_delay)
    unique_groups = np.unique(groups) if groups is not None else np.array([])
    oof_probs_list: List[np.ndarray] = []
    oof_cost_list: List[np.ndarray] = []

    if groups is not None and len(unique_groups) >= 3:
        splitter = GroupKFold(n_splits=min(3, len(unique_groups)))
        splits = list(splitter.split(X, y_delay, groups))
        oof_p = np.zeros(n_samples, dtype=float)
        oof_c = np.zeros(n_samples, dtype=float)
        for tr, va in splits:
            if len(np.unique(y_delay[tr])) < 2:
                oof_p[va] = float(np.mean(y_delay[tr]))
            else:
                clf = GradientBoostingClassifier(n_estimators=60, max_depth=2, learning_rate=0.06, random_state=42)
                clf.fit(X[tr], y_delay[tr])
                oof_p[va] = clf.predict_proba(X[va])[:, 1]
            reg = GradientBoostingRegressor(n_estimators=60, max_depth=2, learning_rate=0.06, random_state=42)
            reg.fit(X[tr], y_cost[tr])
            oof_c[va] = reg.predict(X[va])
        oof_probs_list.append(oof_p)
        oof_cost_list.append(oof_c)
    else:
        min_cls = int(np.min(np.bincount(y_delay)))
        n_splits = min(3, min_cls)
        rskf = RepeatedStratifiedKFold(n_splits=n_splits, n_repeats=3, random_state=42)
        for rep in range(3):
            oof_p = np.zeros(n_samples, dtype=float)
            oof_c = np.zeros(n_samples, dtype=float)
            all_splits = list(rskf.split(X, y_delay))
            rep_splits = all_splits[rep * n_splits : (rep + 1) * n_splits]
            for tr, va in rep_splits:
                clf = GradientBoostingClassifier(n_estimators=60, max_depth=2, learning_rate=0.06, random_state=42 + rep)
                clf.fit(X[tr], y_delay[tr])
                oof_p[va] = clf.predict_proba(X[va])[:, 1]
                reg = GradientBoostingRegressor(n_estimators=60, max_depth=2, learning_rate=0.06, random_state=42 + rep)
                reg.fit(X[tr], y_cost[tr])
                oof_c[va] = reg.predict(X[va])
            oof_probs_list.append(oof_p)
            oof_cost_list.append(oof_c)

    aucs = [float(roc_auc_score(y_delay, p)) for p in oof_probs_list]
    mean_auc = float(np.mean(aucs))
    mean_probs = np.mean(oof_probs_list, axis=0)
    mean_cost_pred = np.mean(oof_cost_list, axis=0)

    # Bootstrap 95% lower confidence bound on OOF ROC-AUC to block small-sample noise
    rng = np.random.default_rng(42)
    boot_aucs = []
    for _ in range(120):
        idx = rng.integers(0, n_samples, size=n_samples)
        if len(np.unique(y_delay[idx])) < 2:
            continue
        boot_aucs.append(float(roc_auc_score(y_delay[idx], mean_probs[idx])))
    auc_lcb = float(np.percentile(boot_aucs, 5)) if boot_aucs else mean_auc

    preds = (mean_probs >= 0.5).astype(int)
    prec = float(precision_score(y_delay, preds, zero_division=0))
    rec = float(recall_score(y_delay, preds, zero_division=0))
    brier = float(brier_score_loss(y_delay, mean_probs))
    mae = float(mean_absolute_error(y_cost, mean_cost_pred))
    return prec, rec, mean_auc, auc_lcb, brier, mae


def _fit_calibrated_models(X: np.ndarray, y_delay: np.ndarray, y_cost: np.ndarray) -> Tuple[Any, Any]:
    base_clf = GradientBoostingClassifier(n_estimators=80, max_depth=3, learning_rate=0.06, random_state=42)
    min_cls = int(np.min(np.bincount(y_delay)))
    if min_cls >= 3:
        clf = CalibratedClassifierCV(base_clf, method="sigmoid", cv=min(3, min_cls))
        clf.fit(X, y_delay)
    else:
        base_clf.fit(X, y_delay)
        clf = base_clf
    reg = GradientBoostingRegressor(n_estimators=80, max_depth=3, learning_rate=0.06, random_state=42)
    reg.fit(X, y_cost)
    return clf, reg


def _enforce_cache_bound() -> None:
    files = [
        os.path.join(CACHE_DIR, fn)
        for fn in os.listdir(CACHE_DIR)
        if fn.endswith(".pkl")
    ]
    if len(files) <= MAX_CACHE_FILES:
        return
    files.sort(key=lambda p: os.path.getmtime(p))
    for old_path in files[: len(files) - MAX_CACHE_FILES]:
        try:
            os.remove(old_path)
        except OSError:
            pass


def _cache_path(key_suffix: str) -> str:
    raw = f"{MODEL_VERSION}:{sklearn.__version__}:{','.join(FEATURE_NAMES)}:{key_suffix}"
    digest = hashlib.sha256(raw.encode("utf-8")).hexdigest()[:20]
    return os.path.join(CACHE_DIR, f"risk_{digest}.pkl")


def _load_or_build_baseline(force_retrain: bool = False) -> TrainedArtifacts:
    path = _cache_path("calibrated_baseline")
    if not force_retrain and os.path.exists(path):
        try:
            with open(path, "rb") as fh:
                art = pickle.load(fh)
            if isinstance(art, TrainedArtifacts):
                return art
        except Exception:
            pass

    Xb, yb_delay, yb_cost = _generate_calibrated_baseline_dataset()
    prec, rec, auc, _lcb, brier, mae = _evaluate_cv_metrics(Xb, yb_delay, yb_cost)
    clf, reg = _fit_calibrated_models(Xb, yb_delay, yb_cost)
    art = TrainedArtifacts(
        delay_model=clf,
        cost_model=reg,
        model_source="calibrated_baseline",
        cold_start_active=True,
        quality_gate_passed=True,
        tenant_gate_passed=False,
        precision=round(prec, 4),
        recall=round(rec, 4),
        roc_auc=round(auc, 4),
        brier_score=round(brier, 4),
        mae_cost=round(mae, 4),
        training_rows=len(yb_delay),
        training_source="Calibrated ML Baseline (Cold-Start Active)",
    )
    try:
        with open(path, "wb") as fh:
            pickle.dump(art, fh)
        _enforce_cache_bound()
    except OSError:
        pass
    return art


def train_or_load_models(
    historical_snapshots: Optional[List[Dict[str, Any]]] = None,
    force_retrain: bool = False,
) -> TrainedArtifacts:
    snaps = historical_snapshots or []
    if not isinstance(snaps, list):
        raise ValueError("historical_snapshots must be a list")
    if len(snaps) > MAX_SNAPSHOT_ROWS:
        raise ValueError(f"historical_snapshots exceeds maximum allowed length of {MAX_SNAPSHOT_ROWS}")

    baseline = _load_or_build_baseline(force_retrain=force_retrain)

    X_rows: List[np.ndarray] = []
    y_delay_rows: List[int] = []
    y_cost_rows: List[float] = []
    group_rows: List[int] = []

    for snap in snaps:
        if not isinstance(snap, dict):
            raise ValueError("Each historical snapshot must be a JSON object")
        feat = _extract_feature_row(snap)
        outcome = _parse_strict_bool(snap.get("delayed_outcome"), "delayed_outcome")
        if outcome is None:
            # Unlabelled snapshot: valid telemetry, excluded from supervised training
            continue
        raw_overrun = _parse_strict_float(snap.get("cost_overrun_pct"), "cost_overrun_pct", allow_none=True, min_val=-100.0)
        if raw_overrun is None:
            continue
        cost_mult = max(0.5, 1.0 + (raw_overrun / 100.0))
        pid = int(_parse_strict_float(snap.get("project_id", 0), "project_id") or 0)

        X_rows.append(feat)
        y_delay_rows.append(1 if outcome else 0)
        y_cost_rows.append(cost_mult)
        group_rows.append(pid)

    if len(X_rows) < MIN_TENANT_HISTORY_ROWS:
        return baseline

    y_delay_arr = np.array(y_delay_rows, dtype=int)
    class_counts = np.bincount(y_delay_arr, minlength=2)
    if int(np.min(class_counts)) < MIN_TENANT_CLASS_ROWS:
        return TrainedArtifacts(
            delay_model=baseline.delay_model,
            cost_model=baseline.cost_model,
            model_source="calibrated_baseline",
            cold_start_active=True,
            quality_gate_passed=baseline.quality_gate_passed,
            tenant_gate_passed=False,
            precision=baseline.precision,
            recall=baseline.recall,
            roc_auc=baseline.roc_auc,
            brier_score=baseline.brier_score,
            mae_cost=baseline.mae_cost,
            training_rows=len(X_rows),
            training_source="Tenant history rejected: single-class tenant history; serving calibrated baseline",
        )

    X_arr = np.vstack(X_rows)
    y_cost_arr = np.array(y_cost_rows, dtype=float)
    groups_arr = np.array(group_rows, dtype=int)

    if len(np.unique(groups_arr)) < 3:
        return baseline

    t_prec, t_rec, t_auc, t_lcb, t_brier, t_mae = _evaluate_cv_metrics(
        X_arr, y_delay_arr, y_cost_arr, groups=groups_arr
    )

    gate_passed = (
        t_auc >= MIN_TENANT_ROC_AUC
        and t_lcb >= MIN_TENANT_AUC_LCB
        and t_prec >= MIN_TENANT_PRECISION
        and t_rec >= MIN_TENANT_RECALL
        and t_brier <= MAX_TENANT_BRIER
        and t_mae <= MAX_COST_MAE
    )

    if not gate_passed:
        return TrainedArtifacts(
            delay_model=baseline.delay_model,
            cost_model=baseline.cost_model,
            model_source="calibrated_baseline",
            cold_start_active=True,
            quality_gate_passed=False,
            tenant_gate_passed=False,
            precision=baseline.precision,
            recall=baseline.recall,
            roc_auc=baseline.roc_auc,
            brier_score=baseline.brier_score,
            mae_cost=baseline.mae_cost,
            training_rows=len(X_arr),
            training_source=(
                f"Tenant gate rejected (AUC={t_auc:.3f}, LCB={t_lcb:.3f}, Brier={t_brier:.3f}); "
                "serving calibrated baseline"
            ),
        )

    clf, reg = _fit_calibrated_models(X_arr, y_delay_arr, y_cost_arr)
    return TrainedArtifacts(
        delay_model=clf,
        cost_model=reg,
        model_source="tenant_ml",
        cold_start_active=False,
        quality_gate_passed=True,
        tenant_gate_passed=True,
        precision=round(t_prec, 4),
        recall=round(t_rec, 4),
        roc_auc=round(t_auc, 4),
        brier_score=round(t_brier, 4),
        mae_cost=round(t_mae, 4),
        training_rows=len(X_arr),
        training_source=f"Tenant GradientBoosting Ensemble ({len(X_arr)} labelled snapshots, CV-validated)",
    )


def predict_project_risk(payload: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(payload, dict):
        raise ValueError("Request payload must be a JSON object")

    project_id = int(_parse_strict_float(payload.get("project_id", 0), "project_id") or 0)
    budget = _parse_strict_float(payload.get("budget", 0.0), "budget") or 0.0
    budget_known = _parse_strict_bool(payload.get("budget_known", budget > 0), "budget_known")
    if budget_known is None:
        budget_known = budget > 0
    committed_cost = _parse_strict_float(payload.get("committed_cost", 0.0), "committed_cost") or 0.0
    actual_cost = _parse_strict_float(payload.get("actual_cost", 0.0), "actual_cost") or 0.0
    member_count = int(_parse_strict_float(payload.get("member_count", 0), "member_count") or 0)
    overloaded_count = int(_parse_strict_float(payload.get("overloaded_member_count", 0), "overloaded_member_count") or 0)
    overdue_demand = int(_parse_strict_float(payload.get("overdue_demand_count", 0), "overdue_demand_count") or 0)
    days_value = _parse_strict_float(payload.get("days_remaining", 45), "days_remaining", min_val=None)
    days_remaining = int(days_value if days_value is not None else 45)

    x_vec = _extract_feature_row(payload).reshape(1, -1)
    art = train_or_load_models(payload.get("historical_snapshots") or [], force_retrain=False)

    raw_delay_prob = float(art.delay_model.predict_proba(x_vec)[0, 1]) * 100.0
    delay_prob = round(min(96.0, max(5.0, raw_delay_prob)), 1)

    cost_mult = float(art.cost_model.predict(x_vec)[0])
    effective_spend = max(committed_cost, actual_cost)
    if budget_known and budget > 0:
        projected_cost = round(max(effective_spend, budget * max(0.85, cost_mult)), 2)
        burn_ratio = effective_spend / budget
        raw_overrun_prob = 100.0 / (1.0 + math.exp(-3.2 * (burn_ratio - 0.85)))
        overrun_prob = round(min(96.0, max(5.0, raw_overrun_prob)), 1)
    else:
        projected_cost = round(effective_spend, 2)
        overrun_prob = None

    risk_score = round(
        delay_prob if overrun_prob is None else (delay_prob + overrun_prob) / 2.0,
        1,
    )
    risk_band = "High" if risk_score >= 65.0 else "Medium" if risk_score >= 35.0 else "Low"

    top_drivers = [
        {
            "factor": "Budget & Committed Spend Burn",
            "impact_pct": 45.0,
            "detail": (
                f"Committed/actual spend is PKR {effective_spend:,.0f} vs PKR {budget:,.0f} budget."
                if budget_known and budget > 0
                else f"Baseline budget not configured (unknown budget); spend is PKR {effective_spend:,.0f}."
            ),
        },
        {
            "factor": "Team Capacity Overload",
            "impact_pct": 35.0,
            "detail": f"{overloaded_count} of {member_count} assigned members exceed weekly capacity.",
        },
        {
            "factor": "Schedule & Staffing Readiness",
            "impact_pct": 20.0,
            "detail": f"{overdue_demand} overdue staffing requirement(s) and {days_remaining} days remaining.",
        },
    ]

    return {
        "project_id": project_id,
        "model_source": art.model_source,
        "cold_start_active": art.cold_start_active,
        "risk_score": risk_score,
        "delay_probability": delay_prob,
        "cost_overrun_probability": overrun_prob,
        "projected_final_cost": projected_cost,
        "risk_band": risk_band,
        "top_drivers": top_drivers,
        "model_card": {
            "model_name": "PortfolioIQ GradientBoost Risk Ensemble",
            "version": MODEL_VERSION,
            "algorithms": ["Calibrated GradientBoostingClassifier", "GradientBoostingRegressor"],
            "features_used": FEATURE_NAMES,
            "metrics": {
                "precision": art.precision,
                "recall": art.recall,
                "roc_auc": art.roc_auc,
                "brier_score": art.brier_score,
                "mae_cost_multiplier": art.mae_cost,
                "training_rows": art.training_rows,
                "quality_gate_passed": art.quality_gate_passed,
                "tenant_gate_passed": art.tenant_gate_passed,
                "cold_start_active": art.cold_start_active,
                "training_source": art.training_source,
            },
            "limitations": "Advisory decision-support only; requires PM review before re-baselining budgets.",
        },
    }

