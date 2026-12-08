import re
from pathlib import Path

# 3. Robust regex patch for solver-service/risk_predictor.py
rp = Path('solver-service/risk_predictor.py')
code = rp.read_text(encoding='utf-8').replace('\r\n', '\n')

# Replace any `snapshot.get("days_remaining") or 45` (single or double quotes, 45 or 45.0)
code = re.sub(
    r'float\(\s*snapshot\.get\(\s*["\']days_remaining["\']\s*\)\s*or\s*45(?:\.0)?\s*\)',
    'float(snapshot["days_remaining"]) if snapshot.get("days_remaining") is not None else None',
    code,
)
code = re.sub(
    r'int\(\s*snapshot\.get\(\s*["\']days_remaining["\']\s*\)\s*or\s*45(?:\.0)?\s*\)',
    'int(snapshot["days_remaining"]) if snapshot.get("days_remaining") is not None else None',
    code,
)
code = re.sub(
    r'if\s+days_remaining\s*<=\s*0\s*:',
    'if days_remaining is None:\n        schedule_pressure = 0.5\n    elif days_remaining <= 0:',
    code,
)
code = re.sub(
    r'elif\s+days_remaining\s*<\s*21\s*:',
    'elif days_remaining is not None and days_remaining < 21:',
    code,
)
code = re.sub(
    r'f["\']\{days_remaining\} days remaining["\']',
    '(f"{days_remaining} days remaining" if days_remaining is not None else "No target end date set")',
    code,
)

# Require >= 3 distinct projects for Group-CV quality gate
code = re.sub(
    r'if\s+len\(\s*unique_projects\s*\)\s*>=\s*3\s*:',
    'if len(unique_projects) < 3:\n        return {"passed": False, "reason": "Fewer than 3 distinct projects; group-aware CV required to prevent snapshot leakage", "cv_auc": None, "brier_score": None}\n    if len(unique_projects) >= 3:',
    code,
)

# Unknown cost_overrun_pct -> skip instead of fabricating 1.0
code = re.sub(
    r'overrun\s*=\s*float\(\s*row\.get\(\s*["\']cost_overrun_pct["\']\s*\)\s*if\s*row\.get\(\s*["\']cost_overrun_pct["\']\s*\)\s*is\s+not\s+None\s+else\s+0\.0\s*\)',
    'raw_overrun = row.get("cost_overrun_pct")\n        if raw_overrun is None:\n            continue\n        overrun = float(raw_overrun)',
    code,
)

# Unknown budget -> cost_overrun_prob = None
code = re.sub(
    r'if\s+budget_total\s+is\s+None\s+or\s+budget_total\s*<=\s*0\s*:\s*\n\s*cost_overrun_prob\s*=\s*[^\n]+',
    'if budget_total is None or budget_total <= 0:\n        cost_overrun_prob = None',
    code,
)

rp.write_text(code, encoding='utf-8')
rp_txt = rp.read_text(encoding='utf-8')
print("[OK] risk_predictor.py days_remaining=0:", 'snapshot["days_remaining"]' in rp_txt)
print("[OK] risk_predictor.py <3 projects gate:", 'Fewer than 3 distinct projects' in rp_txt)

# 4. Robust regex patch for solver-service/feasibility_advisor.py
fa = Path('solver-service/feasibility_advisor.py')
fcode = fa.read_text(encoding='utf-8').replace('\r\n', '\n')

fcode = re.sub(
    r'except\s+Exception\s*:\s*\n\s*start\s*=\s*date\.today\(\)',
    'except Exception as exc:\n        raise ValueError(f"Invalid start_date: {exc}") from exc',
    fcode,
)
fcode = re.sub(
    r'if\s+end\s*<=\s*start\s*:\s*\n\s*end\s*=\s*start\s*\+\s*timedelta\(days=7\)',
    'if end < start:\n        raise ValueError("end_date cannot be earlier than start_date")',
    fcode,
)
fcode = re.sub(
    r'def\s+analyze_feasibility\([^)]*\)\s*(?:->\s*dict)?\s*:',
    '''def analyze_feasibility(payload: dict) -> dict:
    raw_roles = payload.get("required_roles") or payload.get("roles") or []
    if isinstance(raw_roles, str):
        raise ValueError("required_roles must be a list of role objects, not a string")
    for idx, member in enumerate(payload.get("pool") or []):
        if not isinstance(member, dict) or "id" not in member:
            raise ValueError(f"pool[{idx}] must be an object containing an 'id' field")''',
    fcode,
)
fcode = fcode.replace(
    '"Feasible within current internal team capacity & budget"',
    '("Feasible within internal team capacity (budget unverified or zero)" if not budget_sufficient else "Feasible within current internal team capacity & budget")',
)
fa.write_text(fcode, encoding='utf-8')
fa_txt = fa.read_text(encoding='utf-8')
print("[OK] feasibility_advisor.py strict validation:", 'Invalid start_date' in fa_txt)
