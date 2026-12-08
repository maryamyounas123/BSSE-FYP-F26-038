from __future__ import annotations

import hmac
import logging
import math
import os
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, Header, HTTPException, Request, Depends
from fastapi.responses import JSONResponse
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ValidationError,
    field_validator,
)

from feasibility_advisor import evaluate_project_feasibility
from risk_predictor import predict_project_risk, train_or_load_models

logger = logging.getLogger(__name__)

app = FastAPI(title="PortfolioIQ Optimization & ML Service", version="3.2.0")

MAX_HISTORICAL_SNAPSHOTS = 500


def _verify_api_key(x_api_key: Optional[str]) -> None:
    expected = (os.getenv("SOLVER_API_KEY") or "").strip()
    allow_unauth = (
        (os.getenv("SOLVER_ALLOW_UNAUTHENTICATED") or "").strip().lower()
        in ("1", "true", "yes")
    )

    if not expected:
        if allow_unauth:
            return
        raise HTTPException(
            status_code=503,
            detail="Solver authentication is not configured",
        )

    provided = (x_api_key or "").strip()

    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(status_code=401, detail="Invalid or missing X-API-Key")


def verify_api_key(x_api_key: Optional[str] = Header(default=None)) -> None:
    _verify_api_key(x_api_key)


class RiskPredictionRequest(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    project_id: int = Field(..., gt=0)
    project_name: Optional[str] = Field(None, max_length=200)
    budget: float = Field(0, ge=0)
    budget_known: bool = True
    committed_cost: float = Field(0, ge=0)
    actual_cost: float = Field(0, ge=0)
    allocated_hours: float = Field(0, ge=0)
    actual_hours: float = Field(0, ge=0)
    member_count: int = Field(0, ge=0, le=10000)
    overloaded_member_count: int = Field(0, ge=0, le=10000)
    avg_utilization_pct: float = Field(0, ge=0, le=10000)
    overdue_demand_count: int = Field(0, ge=0, le=100000)
    days_remaining: int = Field(45, ge=-3650, le=36500)
    historical_snapshots: List[Dict[str, Any]] = Field(
        default_factory=list,
        max_length=MAX_HISTORICAL_SNAPSHOTS,
    )

    @field_validator(
        "budget",
        "committed_cost",
        "actual_cost",
        "allocated_hours",
        "actual_hours",
        "avg_utilization_pct",
    )
    @classmethod
    def validate_finite_non_negative(cls, value: float) -> float:
        if not math.isfinite(value) or value < 0:
            raise ValueError("Numeric telemetry must be finite and non-negative")
        return value

    @field_validator(
        "member_count",
        "overloaded_member_count",
        "overdue_demand_count",
    )
    @classmethod
    def validate_non_negative_int(cls, value: int) -> int:
        if value < 0:
            raise ValueError("Count telemetry must be non-negative")
        return value


class TrainRiskRequest(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    historical_snapshots: List[Dict[str, Any]] = Field(
        default_factory=list,
        max_length=MAX_HISTORICAL_SNAPSHOTS,
    )
    force_retrain: bool = True


@app.exception_handler(ValueError)
async def value_error_handler(_request: Request, _exc: ValueError):
    return JSONResponse(
        status_code=422,
        content={"detail": "The supplied data could not be processed"},
    )


@app.get("/health")
def health():
    return {
        "status": "ok",
        "service": "portfolioiq-solver-ml",
        "version": "3.2.0",
    }


@app.post("/predict/risk")
def predict_risk_endpoint(
    req: RiskPredictionRequest,
    x_api_key: Optional[str] = Header(default=None),
):
    _verify_api_key(x_api_key)

    try:
        return predict_project_risk(req.model_dump())
    except (ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=422,
            detail="Risk prediction input could not be processed",
        ) from exc
    except Exception:
        logger.exception("Unexpected risk prediction failure")
        raise HTTPException(
            status_code=500,
            detail="Risk prediction service failed",
        )


@app.post("/train/risk")
def train_risk_endpoint(
    req: TrainRiskRequest,
    x_api_key: Optional[str] = Header(default=None),
):
    _verify_api_key(x_api_key)

    try:
        art = train_or_load_models(
            req.historical_snapshots,
            force_retrain=req.force_retrain,
        )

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
        raise HTTPException(
            status_code=422,
            detail="Training input could not be processed",
        ) from exc
    except Exception:
        logger.exception("Unexpected risk training failure")
        raise HTTPException(
            status_code=500,
            detail="Risk training service failed",
        )


@app.post("/feasibility/analyze")
def feasibility_endpoint(
    payload: Dict[str, Any],
    x_api_key: Optional[str] = Header(default=None),
):
    _verify_api_key(x_api_key)

    try:
        return evaluate_project_feasibility(payload)
    except (ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=422,
            detail="Feasibility input could not be processed",
        ) from exc
    except Exception:
        logger.exception("Unexpected feasibility analysis failure")
        raise HTTPException(
            status_code=500,
            detail="Feasibility analysis service failed",
        )


@app.post(
    "/recommend",
    dependencies=[Depends(verify_api_key)],
)
def recommend_team(payload: dict):
    try:
        from app.schemas import RecommendRequest, RecommendResponse
        from app.service import recommend

        req = RecommendRequest.model_validate(payload)
        result = recommend(req)

        return RecommendResponse.model_validate(result)

    except ValidationError as exc:
        print("422 VALIDATION ERROR:", exc.errors(), flush=True)
        raise HTTPException(
            status_code=422,
            detail=exc.errors(),
        ) from exc
    except (ValueError, TypeError) as exc:
        print("422 VALUE/TYPE ERROR:", str(exc), flush=True)
        raise HTTPException(
            status_code=422,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        print("500 UNEXPECTED ERROR:", repr(exc), flush=True)
        raise HTTPException(
            status_code=500,
            detail="Team recommendation service failed",
        ) from exc