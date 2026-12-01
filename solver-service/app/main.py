from fastapi import FastAPI

from .model import prepare
from .schemas import RecommendRequest, RecommendResponse
from .service import recommend

app = FastAPI(title="PortfolioIQ staffing solver", version="1.0.0")


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/recommend", response_model=RecommendResponse)
def recommend_endpoint(req: RecommendRequest) -> RecommendResponse:
    return recommend(req)


@app.post("/baselines")
def baselines(req: RecommendRequest):
    """Greedy + random baselines next to CP-SAT, handy for the evaluation report."""
    from .baselines import greedy, random_baseline
    cands = prepare(req)
    g, r = greedy(cands, req), random_baseline(cands, req)
    return {"greedy": g.__dict__ if g else None, "random": r.__dict__ if r else None}
