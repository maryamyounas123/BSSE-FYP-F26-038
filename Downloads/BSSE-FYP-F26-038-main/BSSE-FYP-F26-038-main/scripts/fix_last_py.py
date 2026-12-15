from pathlib import Path

rp = Path('solver-service/risk_predictor.py')
txt = rp.read_text(encoding='utf-8').replace('\r\n', '\n')

# 1. Line 129: preserve days_remaining=0 instead of coercing `0.0 or 45.0`
txt = txt.replace(
    'days_rem = _parse_strict_float(raw.get("days_remaining", 45), "days_remaining", min_val=None) or 45.0',
    'raw_days_rem = _parse_strict_float(raw.get("days_remaining"), "days_remaining", min_val=None, allow_none=True)\n        days_rem = raw_days_rem if raw_days_rem is not None else 45.0',
)

# Also fix any driver text `... or 45` on days_remaining later in file
txt = txt.replace(
    'raw.get("days_remaining") or 45',
    '(raw.get("days_remaining") if raw.get("days_remaining") is not None else 45)',
)
txt = txt.replace(
    'snapshot.get("days_remaining") or 45',
    '(snapshot.get("days_remaining") if snapshot.get("days_remaining") is not None else 45)',
)

# 2. Line 185: require >= 3 distinct projects (never fall back to leaky RepeatedStratifiedKFold on <3 projects)
txt = txt.replace(
    'if groups is not None and len(unique_groups) >= 3:',
    'if groups is None or len(unique_groups) < 3:\n        raise ValueError("At least 3 distinct projects are required for group-aware cross-validation")\n    if len(unique_groups) >= 3:',
)

rp.write_text(txt, encoding='utf-8')
updated = rp.read_text(encoding='utf-8')
print("[OK] risk_predictor.py days_remaining=0 preserved:", "raw_days_rem" in updated)
print("[OK] risk_predictor.py <3 projects leakage blocked:", "At least 3 distinct projects" in updated)
