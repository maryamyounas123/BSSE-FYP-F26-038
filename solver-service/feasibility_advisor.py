from __future__ import annotations

import math
from datetime import date, timedelta
from typing import Any, Dict, List
import numpy as np
from sklearn.ensemble import GradientBoostingClassifier, GradientBoostingRegressor


def _train_feasibility_models(seed: int = 42, n_samples: int = 300):
    rng = np.random.default_rng(seed)
    coverage_ratio = rng.uniform(0.15, 1.35, n_samples)
    budget_ratio = rng.uniform(0.35, 1.65, n_samples)
    duration_weeks = rng.uniform(2.0, 40.0, n_samples)
    headcount_gap = np.maximum(0.0, (1.0 - coverage_ratio) * rng.uniform(1.0, 6.0, n_samples))

    X = np.column_stack([coverage_ratio, budget_ratio, duration_weeks, headcount_gap])
    logit = (
        2.6
        - 3.4 * coverage_ratio
        - 1.6 * np.minimum(1.3, budget_ratio)
        + 0.48 * headcount_gap
        + rng.normal(0, 0.25, n_samples)
    )
    y_delay = (1.0 / (1.0 + np.exp(-logit)) >= 0.5).astype(int)
    y_stretch = np.maximum(1.0, (1.0 / np.maximum(0.35, coverage_ratio)) * (1.0 + 0.04 * headcount_gap))

    clf = GradientBoostingClassifier(n_estimators=100, learning_rate=0.06, max_depth=3, random_state=seed)
    reg = GradientBoostingRegressor(n_estimators=100, learning_rate=0.06, max_depth=3, random_state=seed)
    clf.fit(X, y_delay)
    reg.fit(X, y_stretch)
    return clf, reg


_CLF, _REG = _train_feasibility_models()


def evaluate_project_feasibility(payload: Dict[str, Any]) -> Dict[str, Any]:
    start_str = str(payload.get("start_date") or date.today().isoformat())[:10]
    end_str = str(payload.get("end_date") or "")[:10]
    budget = float(payload.get("budget") or 0.0)
    roles: List[Dict[str, Any]] = payload.get("roles") or []
    internal_pool: List[Dict[str, Any]] = payload.get("internal_pool") or []

    try:
        d_start = date.fromisoformat(start_str)
    except ValueError:
        raise ValueError("Invalid start_date format; expected YYYY-MM-DD")

    if end_str:
        try:
            d_end = date.fromisoformat(end_str)
        except ValueError:
            d_end = d_start + timedelta(weeks=8)
    else:
        d_end = d_start + timedelta(weeks=8)

    duration_days = max(7, (d_end - d_start).days)
    duration_weeks = max(1, math.ceil(duration_days / 7.0))

    # Match internal free capacity against requested roles
    remaining_free = {
        int(emp["id"]): {
            "id": int(emp["id"]),
            "name": str(emp.get("name") or "Employee"),
            "role": str(emp.get("role") or "General"),
            "free_hours_per_week": max(0.0, float(emp.get("free_hours_per_week") or 0.0)),
            "hourly_rate": max(500.0, float(emp.get("hourly_rate") or 2500.0)),
        }
        for emp in internal_pool
    }

    role_breakdown = []
    total_req_weekly_hours = 0.0
    total_covered_weekly_hours = 0.0
    estimated_internal_cost = 0.0
    estimated_contract_cost = 0.0
    hiring_prescriptions = []
    matched_internal_members = []

    for item in roles:
        role_name = str(item.get("role") or "Developer").strip()
        count = max(1, int(item.get("count") or 1))
        hrs_per_person = max(4.0, float(item.get("hours_per_week") or 30.0))
        req_weekly = count * hrs_per_person
        total_req_weekly_hours += req_weekly

        # Find internal employees matching role substring or general pool
        candidates = sorted(
            remaining_free.values(),
            key=lambda e: (
                0 if role_name.lower() in e["role"].lower() or e["role"].lower() in role_name.lower() else 1,
                -e["free_hours_per_week"],
            ),
        )

        needed = req_weekly
        covered = 0.0
        avg_rate = 2800.0
        matched_rates = []

        for c in candidates:
            if needed <= 0:
                break
            if c["free_hours_per_week"] < 4.0:
                continue
            role_match = role_name.lower() in c["role"].lower() or c["role"].lower() in role_name.lower()
            if not role_match and len(roles) > 1:
                continue
            take = min(needed, c["free_hours_per_week"])
            c["free_hours_per_week"] -= take
            needed -= take
            covered += take
            matched_rates.append(c["hourly_rate"])
            estimated_internal_cost += take * duration_weeks * c["hourly_rate"]
            matched_internal_members.append({
                "name": c["name"],
                "role": c["role"],
                "assigned_hours_per_week": round(take, 1),
            })

        if matched_rates:
            avg_rate = sum(matched_rates) / len(matched_rates)

        total_covered_weekly_hours += covered
        shortfall_weekly = max(0.0, req_weekly - covered)
        contract_hires_needed = math.ceil(shortfall_weekly / hrs_per_person) if shortfall_weekly > 1.0 else 0
        role_contract_cost = shortfall_weekly * duration_weeks * (avg_rate * 1.15)
        estimated_contract_cost += role_contract_cost

        if contract_hires_needed > 0:
            hiring_prescriptions.append({
                "role": role_name,
                "contract_hires": contract_hires_needed,
                "hours_per_week_gap": round(shortfall_weekly, 1),
                "duration_weeks": duration_weeks,
                "estimated_contract_cost": round(role_contract_cost, 0),
                "message": (
                    f"Hire {contract_hires_needed} {role_name}(s) on contract for {duration_weeks} weeks "
                    f"({round(shortfall_weekly, 1)}h/wk gap · est. PKR {round(role_contract_cost, 0):,.0f})"
                ),
            })

        role_breakdown.append({
            "role": role_name,
            "requested_headcount": count,
            "requested_weekly_hours": round(req_weekly, 1),
            "internal_covered_hours": round(covered, 1),
            "shortfall_weekly_hours": round(shortfall_weekly, 1),
            "contract_hires_needed": contract_hires_needed,
        })

    if total_req_weekly_hours <= 0:
        total_req_weekly_hours = 40.0
        total_covered_weekly_hours = min(40.0, sum(e["free_hours_per_week"] for e in remaining_free.values()))
        estimated_internal_cost = total_covered_weekly_hours * duration_weeks * 2800.0
        estimated_contract_cost = max(0.0, (40.0 - total_covered_weekly_hours) * duration_weeks * 3200.0)

    coverage_ratio = min(1.35, total_covered_weekly_hours / max(1.0, total_req_weekly_hours))
    total_projected_cost = round(estimated_internal_cost + estimated_contract_cost, 0)
    budget_ratio = (budget / max(1.0, total_projected_cost)) if budget > 0 else 0.75
    headcount_gap = float(sum(h["contract_hires"] for h in hiring_prescriptions))

    x_vec = np.array([[coverage_ratio, min(1.65, budget_ratio), float(duration_weeks), headcount_gap]], dtype=float)
    delay_prob = round(min(96.0, max(6.0, float(_CLF.predict_proba(x_vec)[0, 1]) * 100.0)), 1)
    on_time_prob = round(100.0 - delay_prob, 1)
    stretch_factor = float(_REG.predict(x_vec)[0])

    recommended_weeks = max(duration_weeks, math.ceil(duration_weeks * stretch_factor))
    extra_weeks = max(0, recommended_weeks - duration_weeks)
    realistic_end_date = (d_start + timedelta(weeks=recommended_weeks)).isoformat()

    budget_shortfall = max(0.0, total_projected_cost - budget) if budget > 0 else total_projected_cost
    budget_sufficient = budget > 0 and budget >= total_projected_cost
    deadline_feasible = coverage_ratio >= 0.92 and delay_prob < 40.0

    summary_verdict = (
        "Feasible within current internal team capacity & budget."
        if (deadline_feasible and (budget_sufficient or budget == 0))
        else "Action required: current internal capacity or budget cannot absorb this scope by the target deadline."
    )

    return {
        "feasible_on_time": deadline_feasible,
        "on_time_probability": on_time_prob,
        "delay_probability": delay_prob,
        "duration_weeks": duration_weeks,
        "recommended_weeks": recommended_weeks,
        "extra_weeks_needed": extra_weeks,
        "realistic_end_date": realistic_end_date,
        "given_budget": round(budget, 0),
        "projected_total_cost": total_projected_cost,
        "internal_team_cost": round(estimated_internal_cost, 0),
        "contract_hiring_cost": round(estimated_contract_cost, 0),
        "budget_sufficient": budget_sufficient,
        "budget_increase_needed": round(budget_shortfall, 0),
        "coverage_pct": round(min(100.0, coverage_ratio * 100.0), 1),
        "summary_verdict": summary_verdict,
        "hiring_prescriptions": hiring_prescriptions,
        "matched_internal_members": matched_internal_members[:8],
        "role_breakdown": role_breakdown,
        "model_info": {
            "engine": "PortfolioIQ GradientBoosting Feasibility & Resource Optimizer",
            "version": "gb-feasibility-v1.0",
        },
    }
