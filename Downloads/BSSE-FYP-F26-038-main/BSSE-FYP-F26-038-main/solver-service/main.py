from __future__ import annotations

import logging
import os
import hmac
import math
from typing import Any, Dict, List, Optional
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator

from feasibility_advisor import evaluate_project_feasibility
from risk_predictor import predict_project_risk, train_or_load_models

logger = logging.getLogger("uvicorn.error")

app = FastAPI(title="PortfolioIQ Optimization & ML Service", version="3.2.0")

MAX_HISTORICAL_SNAPSHOTS = 500


def _verify_api_key(x_api_key: Optional[str]) -> None:
    expected = (os.getenv("SOLVER_API_KEY") or "").strip()
    allow_unauth = (os.getenv("SOLVER_ALLOW_UNAUTHENTICATED") or "").strip().lower() in ("1", "true", "yes")
    if not expected:
        if allow_unauth:
            return
        raise HTTPException(
            status_code=503,
            detail="SOLVER_API_KEY is not configured; service fails closed unless SOLVER_ALLOW_UNAUTHENTICATED=true",
        )
    provided = (x_api_key or "").strip()
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=401, detail="Invalid or missing X-API-Key")


def verify_api_key(x_api_key: Optional[str] = Header(default=None, alias="X-API-Key")) -> None:
    _verify_api_key(x_api_key)

class RiskPredictionRequest(BaseModel):
    project_id: int
    project_name: Optional[str] = None
    budget: float = 0.0
    budget_known: bool = True
    committed_cost: float = 0.0
    actual_cost: float = 0.0
    allocated_hours: float = 0.0
    actual_hours: float = 0.0
    member_count: int = 0
    overloaded_member_count: int = 0
    avg_utilization_pct: float = 0.0
    overdue_demand_count: int = 0
    days_remaining: int = 45
    historical_snapshots: List[Dict[str, Any]] = Field(default_factory=list, max_length=MAX_HISTORICAL_SNAPSHOTS)

    @field_validator(
        "budget",
        "committed_cost",
        "actual_cost",
        "allocated_hours",
        "actual_hours",
        "avg_utilization_pct",
    )
    @classmethod
    def _validate_finite_non_negative(cls, v: float) -> float:
        if not math.isfinite(v) or v < 0:
            raise ValueError("Numeric telemetry must be finite and non-negative")
        return v

    @field_validator("member_count", "overloaded_member_count", "overdue_demand_count")
    @classmethod
    def _validate_non_negative_int(cls, v: int) -> int:
        if v < 0:
            raise ValueError("Count telemetry must be non-negative")
        return v


class TrainRiskRequest(BaseModel):
    historical_snapshots: List[Dict[str, Any]] = Field(default_factory=list, max_length=MAX_HISTORICAL_SNAPSHOTS)
    force_retrain: bool = True


@app.exception_handler(ValueError)
async def _value_error_handler(_request: Request, exc: ValueError):
    return JSONResponse(status_code=422, content={"detail": str(exc)})


@app.get("/health")
def health():
    return {"status": "ok", "service": "portfolioiq-solver-ml", "version": "3.2.0"}


@app.post("/predict/risk")
def predict_risk_endpoint(req: RiskPredictionRequest, x_api_key: Optional[str] = Header(default=None)):
    _verify_api_key(x_api_key)
    try:
        return predict_project_risk(req.model_dump())
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/train/risk")
def train_risk_endpoint(req: TrainRiskRequest, x_api_key: Optional[str] = Header(default=None)):
    _verify_api_key(x_api_key)
    try:
        art = train_or_load_models(req.historical_snapshots, force_retrain=req.force_retrain)
        return {
            "model_source": art.model_source,
            "cold_start_active": art.cold_start_active,
            "quality_gate_passed": art.quality_gate_passed,
            "tenant_gate_passed": art.tenant_gate_passed,
            "metrics": {
                "precision": art.precision,
                "recall": art.recall,
                "roc_auc": art.roc_auc,
                "brier_score": art.brier_score,
                "mae_cost_multiplier": art.mae_cost,
                "training_rows": art.training_rows,
            },
        }
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/feasibility/analyze")
def feasibility_endpoint(payload: Dict[str, Any], x_api_key: Optional[str] = Header(default=None)):
    _verify_api_key(x_api_key)
    try:
        return evaluate_project_feasibility(payload)
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.post("/recommend", dependencies=[Depends(verify_api_key)])
def recommend_team(payload: dict):
    from pydantic import ValidationError

    from app.schemas import RecommendRequest, RecommendResponse
    from app.service import recommend

    try:
        req = RecommendRequest.model_validate(payload)
    except ValidationError as exc:
        # Log exact field-level errors (no raw payload) so a 422 is diagnosable in the uvicorn console.
        errors = exc.errors(include_url=False, include_context=False, include_input=False)
        logger.error("POST /recommend 422 validation errors: %s", errors)
        raise HTTPException(status_code=422, detail=errors) from exc

    try:
        return RecommendResponse.model_validate(recommend(req)).model_dump(mode="json")
    except ValidationError as exc:
        logger.error("POST /recommend solver response invalid: %s",
                     exc.errors(include_url=False, include_context=False, include_input=False))
        raise HTTPException(status_code=500, detail="Solver response failed validation") from exc
    except Exception:
        logger.exception("POST /recommend unexpected failure")
        raise HTTPException(status_code=500, detail="Team recommendation service failed")
