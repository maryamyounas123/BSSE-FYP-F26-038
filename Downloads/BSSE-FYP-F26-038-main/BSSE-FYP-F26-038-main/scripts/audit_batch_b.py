from pathlib import Path

# 1. Fix solver-service/risk_predictor.py (#6, #7, #8, #9)
rp = Path('solver-service/risk_predictor.py')
code = rp.read_text(encoding='utf-8').replace('\r\n', '\n')

code = code.replace(
    'days_remaining = float(snapshot.get("days_remaining") or 45.0)',
    'raw_days = snapshot.get("days_remaining")\n    days_remaining = float(raw_days) if raw_days is not None else None',
)
code = code.replace(
    'days_remaining = int(snapshot.get("days_remaining") or 45)',
    'raw_days_driver = snapshot.get("days_remaining")\n    days_remaining = int(raw_days_driver) if raw_days_driver is not None else None',
)
code = code.replace(
    'if days_remaining <= 0:\n        schedule_pressure = 1.0',
    'if days_remaining is None:\n        schedule_pressure = 0.5\n    elif days_remaining <= 0:\n        schedule_pressure = 1.0',
)
code = code.replace(
    'elif days_remaining < 21:',
    'elif days_remaining is not None and days_remaining < 21:',
)
code = code.replace(
    'f"{days_remaining} days remaining"',
    'f"{days_remaining} days remaining" if days_remaining is not None else "No target end date set"',
)

code = code.replace(
    'if len(unique_projects) >= 3:',
    'if len(unique_projects) < 3:\n        return {"passed": False, "reason": "Fewer than 3 distinct projects; group-aware CV required to prevent snapshot leakage", "cv_auc": None, "brier_score": None}\n    if len(unique_projects) >= 3:',
)

code = code.replace(
    'overrun = float(row.get("cost_overrun_pct") if row.get("cost_overrun_pct") is not None else 0.0)',
    'raw_overrun = row.get("cost_overrun_pct")\n        if raw_overrun is None:\n            continue\n        overrun = float(raw_overrun)',
)

code = code.replace(
    'if budget_total is None or budget_total <= 0:\n        cost_overrun_prob = round(min(60.0, max(20.0, 20.0 + delay_prob * 0.4)), 1)',
    'if budget_total is None or budget_total <= 0:\n        cost_overrun_prob = None',
)

rp.write_text(code, encoding='utf-8')
print("[OK] risk_predictor.py days_remaining=0:", "raw_days" in rp.read_text(encoding='utf-8'))
print("[OK] risk_predictor.py <3 projects gate:", "Fewer than 3 distinct projects" in rp.read_text(encoding='utf-8'))

# 2. Fix solver-service/feasibility_advisor.py (#11)
fa = Path('solver-service/feasibility_advisor.py')
fcode = fa.read_text(encoding='utf-8').replace('\r\n', '\n')

fcode = fcode.replace(
    'except Exception:\n        start = date.today()',
    'except Exception as exc:\n        raise ValueError(f"Invalid start_date: {exc}") from exc',
)
fcode = fcode.replace(
    'if end <= start:\n        end = start + timedelta(days=7)',
    'if end < start:\n        raise ValueError("end_date cannot be earlier than start_date")',
)
fcode = fcode.replace(
    'def analyze_feasibility(payload: dict) -> dict:',
    '''def analyze_feasibility(payload: dict) -> dict:
    raw_roles = payload.get("required_roles") or payload.get("roles") or []
    if isinstance(raw_roles, str):
        raise ValueError("required_roles must be a list of role objects, not a string")
    for idx, member in enumerate(payload.get("pool") or []):
        if not isinstance(member, dict) or "id" not in member:
            raise ValueError(f"pool[{idx}] must be an object containing an 'id' field")''',
)
fcode = fcode.replace(
    '"Feasible within current internal team capacity & budget"',
    '"Feasible within internal team capacity (budget unverified or zero)" if not budget_sufficient else "Feasible within current internal team capacity & budget"',
)
fa.write_text(fcode, encoding='utf-8')
print("[OK] feasibility_advisor.py strict date & pool validation:", "Invalid start_date" in fa.read_text(encoding='utf-8'))

# 3. Expose /recommend on solver-service/main.py & update Dockerfile (#3)
mp = Path('solver-service/main.py')
mcode = mp.read_text(encoding='utf-8').replace('\r\n', '\n')
if '/recommend' not in mcode:
    mcode += '''

@app.post("/recommend", dependencies=[Depends(verify_api_key)])
def recommend_team(payload: dict):
    try:
        from app.schemas import RecommendRequest
        from app.service import solve_recommendation
        req = RecommendRequest(**payload)
        return solve_recommendation(req)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=str(exc))
'''
    mp.write_text(mcode, encoding='utf-8')
print("[OK] solver-service/main.py /recommend endpoint:", "/recommend" in mp.read_text(encoding='utf-8'))

df = Path('solver-service/Dockerfile')
df.write_text('''FROM python:3.12-slim
WORKDIR /srv
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY main.py risk_predictor.py feasibility_advisor.py ./
COPY app ./app
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
''', encoding='utf-8')
print("[OK] solver-service/Dockerfile updated with app/")
