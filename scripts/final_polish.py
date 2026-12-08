from pathlib import Path

rp = Path('solver-service/risk_predictor.py')
txt = rp.read_text(encoding='utf-8').replace('\r\n', '\n')

# Patch days_remaining or 45 (single or double quotes)
txt = txt.replace("snapshot.get('days_remaining') or 45.0", "snapshot['days_remaining'] if snapshot.get('days_remaining') is not None else 45.0")
txt = txt.replace("snapshot.get('days_remaining') or 45", "snapshot['days_remaining'] if snapshot.get('days_remaining') is not None else 45")
txt = txt.replace('snapshot.get("days_remaining") or 45.0', 'snapshot["days_remaining"] if snapshot.get("days_remaining") is not None else 45.0')
txt = txt.replace('snapshot.get("days_remaining") or 45', 'snapshot["days_remaining"] if snapshot.get("days_remaining") is not None else 45')

# Patch <3 distinct projects quality gate
lines = txt.splitlines()
for idx, line in enumerate(lines):
    if 'unique_projects' in line and '>=' in line and '3' in line:
        indent = line[:len(line) - len(line.lstrip())]
        lines[idx] = (
            f'{indent}if len(unique_projects) < 3:\n'
            f'{indent}    return {{"passed": False, "reason": "Fewer than 3 distinct projects; group-aware CV required", "cv_auc": None, "brier_score": None}}\n'
            f'{line}'
        )
        break

rp.write_text('\n'.join(lines) + '\n', encoding='utf-8')
final_rp = rp.read_text(encoding='utf-8')
print("[OK] risk_predictor.py days_remaining:", "days_remaining'] is not None" in final_rp)
print("[OK] risk_predictor.py <3 projects gate:", "Fewer than 3 distinct projects" in final_rp)
