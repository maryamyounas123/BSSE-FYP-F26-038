import os
import hmac
from fastapi import Depends, FastAPI, Header, HTTPException

from .model import prepare
from .schemas import RecommendRequest, RecommendResponse
from .service import recommend

app = FastAPI(title="PortfolioIQ staffing solver", version="1.0.0")


def verify_api_key(x_api_key: str | None = Header(default=None)):
    expected = os.getenv("SOLVER_API_KEY", "").strip()
    if not expected:
        return
    if not x_api_key or not hmac.compare_digest(x_api_key.strip(), expected):
        raise HTTPException(status_code=401, detail="Invalid or missing X-API-Key")


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/recommend", response_model=RecommendResponse, dependencies=[Depends(verify_api_key)])
def recommend_endpoint(req: RecommendRequest) -> RecommendResponse:
    return recommend(req)


@app.post("/baselines", dependencies=[Depends(verify_api_key)])
def baselines(req: RecommendRequest):
    """Greedy + random baselines next to CP-SAT, handy for the evaluation report."""
    from .baselines import greedy, random_baseline
    cands = prepare(req)
    g, r = greedy(cands, req), random_baseline(cands, req)
    return {"greedy": g.__dict__ if g else None, "random": r.__dict__ if r else None}
