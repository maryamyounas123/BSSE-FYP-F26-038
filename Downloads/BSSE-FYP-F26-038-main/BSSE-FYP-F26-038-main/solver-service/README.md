# Staffing solver service (FastAPI + OR-Tools CP-SAT)

    cd solver-service
    python -m venv .venv && .venv\Scripts\activate      # Windows  (Mac/Linux: source .venv/bin/activate)
    pip install -r requirements.txt
    $env:SOLVER_ALLOW_UNAUTHENTICATED="true"             # Local development only; otherwise configure SOLVER_API_KEY
    uvicorn app.main:app --port 8000

Health check: http://127.0.0.1:8000/health  ->  {"ok": true}
Interactive docs: http://127.0.0.1:8000/docs

Next.js env (.env.local):

    SOLVER_URL=http://127.0.0.1:8000
    SOLVER_TIMEOUT_MS=4000

Tests (46): `python -m pytest -q`  - CP-SAT is compared with a brute-force checker on 40 random small cases,
no-good-cut distinctness, infeasible reports, delay-start suggestion and the 300-employee < 2 s timing.

Evaluation: see `eval/` (make_cases.py -> cases.json + pm_workbook.xlsx, run_benchmark.py).

Model: x[p] selected, y[p,s] covers skill. Hard: skill coverage, min level, availability (every week), headcount,
budget, must-include, avoid. Objective: fewer people when headcount is flexible, then better weighted fit (skill match,
availability, experience, performance, cost efficiency, and over-qualification). Top-k via no-good cuts.
Infeasible: slack model -> nearest team, missing-skill report, suggestions (delay start, reduce hours, raise budget, contractor).
Skill levels: Junior=1, Mid=3, Senior=4, Advanced=5 (text levels are mapped in Next.js).
