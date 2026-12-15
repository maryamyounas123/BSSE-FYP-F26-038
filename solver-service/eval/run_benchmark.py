"""Benchmark CP-SAT vs greedy vs random vs PM decisions on the 20 constructed cases.

Usage:
  python eval/make_cases.py                       # once
  python eval/run_benchmark.py                    # solver/greedy/random only
  python eval/run_benchmark.py pm_decisions.csv   # + PM comparison (export 'PM Decisions' sheet as CSV)

Writes benchmark_results.csv and (with PM file) staffing_decision_inserts.sql.
"""
import csv
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.baselines import greedy, is_valid, key, random_baseline  # noqa: E402
from app.model import prepare, solve_strict  # noqa: E402
from app.schemas import RecommendRequest  # noqa: E402
from app.service import recommend  # noqa: E402

HERE = Path(__file__).parent


def load_pm(path):
    rows = {}
    with open(path, newline="", encoding="utf-8-sig") as fh:
        for r in csv.DictReader(fh):
            ids_raw = (r.get("chosen_employee_ids (comma separated, e.g. 3,7,9)") or r.get("chosen_employee_ids") or "").strip()
            if not ids_raw:
                continue
            ids = [int(x) for x in ids_raw.replace(";", ",").split(",") if x.strip().isdigit()]
            rows.setdefault(r["case_id"], []).append({"pm": r["pm_name"], "ids": ids, "min": r.get("minutes_taken"), "why": r.get("reasoning / 'no feasible team'", "")})
    return rows


def main():
    cases = json.loads((HERE / "cases.json").read_text())
    pm = load_pm(sys.argv[1]) if len(sys.argv) > 1 else {}
    out, sql = [], []
    for case in cases:
        req = RecommendRequest(**case["request"])
        cands = prepare(req)
        by = {c.id: c for c in cands}
        t = time.perf_counter()
        resp = recommend(req)
        ms = (time.perf_counter() - t) * 1000
        cp = resp.teams[0] if resp.teams else None
        g, r = greedy(cands, req), random_baseline(cands, req)
        row = {
            "case_id": case["case_id"], "label": case["label"], "status": resp.status, "solve_ms": round(ms, 1),
            "cpsat_cost": cp.cost if cp else "", "cpsat_team": " ".join(map(str, cp.member_ids)) if cp else "",
            "greedy_cost": g.cost if g else "", "random_cost": r.cost if r else "",
            "greedy_gap_%": round((g.cost - cp.cost) / cp.cost * 100, 1) if g and cp and cp.cost else "",
            "random_gap_%": round((r.cost - cp.cost) / cp.cost * 100, 1) if r and cp and cp.cost else "",
        }
        for p in pm.get(case["case_id"], []):
            tag = p["pm"]
            team = [by[i] for i in p["ids"] if i in by]
            valid = len(team) == len(p["ids"]) and is_valid(team, req)
            cost = sum(c.cost for c in team)
            row[f"{tag}_team"] = " ".join(map(str, p["ids"]))
            row[f"{tag}_valid"] = valid
            row[f"{tag}_cost"] = cost
            row[f"{tag}_extra_cost_%"] = round((cost - cp.cost) / cp.cost * 100, 1) if cp and cp.cost and valid else ""
            row[f"{tag}_in_top3"] = bool(cp and set(p["ids"]) in [set(t.member_ids) for t in resp.teams])
            row[f"{tag}_minutes"] = p["min"]
            sql.append(
                "INSERT INTO staffing_decision (tenant_id, case_label, decided_by, source, chosen_member_ids, chosen_cost, rationale) "
                f"VALUES (:tenant_id, '{case['case_id']}', '{tag}', 'pm_benchmark', ARRAY[{','.join(map(str, p['ids']))}]::integer[], {cost}, "
                f"'{(p['why'] or '').replace(chr(39), chr(39)*2)}');")
        out.append(row)

    cols = []
    for r in out:
        for k in r:
            if k not in cols:
                cols.append(k)
    with open(HERE / "benchmark_results.csv", "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=cols)
        w.writeheader()
        w.writerows(out)
    if sql:
        (HERE / "staffing_decision_inserts.sql").write_text("-- replace :tenant_id with your tenant id\n" + "\n".join(sql) + "\n")

    feas = [r for r in out if r["status"] == "feasible"]
    print(f"cases: {len(out)} | feasible: {len(feas)} | infeasible: {len(out) - len(feas)}")
    print(f"max solve time: {max(r['solve_ms'] for r in out)} ms")
    gg = [r["greedy_gap_%"] for r in feas if r["greedy_gap_%"] != ""]
    rg = [r["random_gap_%"] for r in feas if r["random_gap_%"] != ""]
    if gg: print(f"greedy avg cost gap vs CP-SAT: {sum(gg)/len(gg):.1f}%  (failed to find a team in {sum(1 for r in feas if r['greedy_cost']=='')} cases)")
    if rg: print(f"random avg cost gap vs CP-SAT: {sum(rg)/len(rg):.1f}%  (failed to find a team in {sum(1 for r in feas if r['random_cost']=='')} cases)")
    print("wrote", HERE / "benchmark_results.csv")


if __name__ == "__main__":
    main()
