from pathlib import Path

# Inspect & patch exact lines in solver-service/risk_predictor.py and feasibility_advisor.py
rp = Path('solver-service/risk_predictor.py')
r_lines = rp.read_text(encoding='utf-8').replace('\r\n', '\n').splitlines()
for idx, line in enumerate(r_lines):
    if 'days_remaining' in line and '45' in line:
        r_lines[idx] = line.replace('snapshot.get("days_remaining") or 45.0', 'snapshot["days_remaining"] if snapshot.get("days_remaining") is not None else 45.0')
        r_lines[idx] = r_lines[idx].replace('snapshot.get("days_remaining") or 45', 'snapshot["days_remaining"] if snapshot.get("days_remaining") is not None else 45')
    if 'len(unique_projects) >= 3' in line:
        indent = line[:len(line) - len(line.lstrip())]
        r_lines[idx] = (
            f'{indent}if len(unique_projects) < 3:\n'
            f'{indent}    return {{"passed": False, "reason": "Fewer than 3 distinct projects; group-aware CV required", "cv_auc": None, "brier_score": None}}\n'
            f'{line}'
        )
rp.write_text('\n'.join(r_lines) + '\n', encoding='utf-8')

fa = Path('solver-service/feasibility_advisor.py')
f_lines = fa.read_text(encoding='utf-8').replace('\r\n', '\n').splitlines()
for idx, line in enumerate(f_lines):
    if 'start = date.today()' in line:
        indent = line[:len(line) - len(line.lstrip())]
        f_lines[idx] = f'{indent}raise ValueError("Invalid start_date format; expected YYYY-MM-DD")'
    if 'end = start + timedelta(days=7)' in line:
        indent = line[:len(line) - len(line.lstrip())]
        f_lines[idx] = f'{indent}raise ValueError("end_date cannot be earlier than start_date")'
    if 'Feasible within current internal team capacity & budget' in line:
        f_lines[idx] = line.replace(
            '"Feasible within current internal team capacity & budget"',
            '("Feasible within internal team capacity (budget unverified or zero)" if not budget_sufficient else "Feasible within current internal team capacity & budget")',
        )
fa.write_text('\n'.join(f_lines) + '\n', encoding='utf-8')

print("[OK] risk_predictor.py patched:", 'snapshot["days_remaining"]' in rp.read_text(encoding='utf-8'), 'Fewer than 3 distinct projects' in rp.read_text(encoding='utf-8'))
print("[OK] feasibility_advisor.py patched:", 'Invalid start_date' in fa.read_text(encoding='utf-8'))
