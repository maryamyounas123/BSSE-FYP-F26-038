"""Builds the 20 constructed evaluation cases.

Outputs (next to this file):
  cases.json          - machine readable cases used by run_benchmark.py
  pm_workbook.xlsx    - one sheet per case + 'PM Decisions' sheet for 2-3 PMs to fill in
Run:  python eval/make_cases.py
"""
import json
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.synth import make_request  # noqa: E402

HERE = Path(__file__).parent
START = date(2026, 12, 14)

# (label, description, kwargs, mutator)
SPEC = [
    ("baseline small team", dict(n_emp=12, headcount=3, n_skills=3, seed=101, busy=0.1, weeks=6)),
    ("baseline mid team", dict(n_emp=12, headcount=4, n_skills=4, seed=102, busy=0.1, weeks=6)),
    ("baseline wide skills", dict(n_emp=14, headcount=4, n_skills=5, seed=103, busy=0.1, weeks=6)),
    ("baseline short project", dict(n_emp=12, headcount=3, n_skills=3, seed=104, busy=0.1, weeks=3)),
    ("baseline long project", dict(n_emp=12, headcount=3, n_skills=3, seed=105, busy=0.1, weeks=12)),
    ("baseline busy staff", dict(n_emp=14, headcount=3, n_skills=3, seed=106, busy=0.4, weeks=6)),
    ("tight budget (optimum +10%)", dict(n_emp=12, headcount=3, n_skills=3, seed=107, busy=0.1, weeks=6, hours=20), "budget_x:1.10"),
    ("very tight budget (optimum +2%)", dict(n_emp=12, headcount=3, n_skills=3, seed=108, busy=0.1, weeks=6, hours=20), "budget_x:1.02"),
    ("generous budget (optimum x3)", dict(n_emp=12, headcount=4, n_skills=3, seed=109, busy=0.1, weeks=6, hours=20), "budget_x:3.0"),
    ("budget + hours cap (optimum +10%)", dict(n_emp=14, headcount=4, n_skills=4, seed=110, busy=0.1, weeks=8, hours=15), "budget_x:1.10"),
    ("must include one person", dict(n_emp=12, headcount=4, n_skills=3, seed=111, busy=0.1, weeks=6, must=1)),
    ("must include two people", dict(n_emp=14, headcount=4, n_skills=3, seed=112, busy=0.1, weeks=6, must=2)),
    ("avoid one person", dict(n_emp=12, headcount=3, n_skills=3, seed=113, busy=0.1, weeks=6, avoid=1)),
    ("avoid three people", dict(n_emp=14, headcount=3, n_skills=3, seed=114, busy=0.1, weeks=6, avoid=3)),
    ("high minimum level", dict(n_emp=14, headcount=3, n_skills=3, seed=115, busy=0.1, weeks=6, min_level=3)),
    ("very high minimum level", dict(n_emp=16, headcount=3, n_skills=3, seed=116, busy=0.1, weeks=6, min_level=4)),
    ("INFEASIBLE missing skill", dict(n_emp=12, headcount=3, n_skills=3, seed=117, busy=0.1, weeks=6), "missing_skill"),
    ("INFEASIBLE nobody free early", dict(n_emp=12, headcount=3, n_skills=3, seed=118, busy=0.1, weeks=6, hours=20), "busy_start"),
    ("INFEASIBLE budget too low", dict(n_emp=12, headcount=3, n_skills=3, seed=119, busy=0.1, weeks=6, budget=5_000, hours=20)),
    ("INFEASIBLE headcount > people", dict(n_emp=6, headcount=5, n_skills=3, seed=120, busy=0.55, weeks=6, hours=25)),
]


def densify(req, seed):
    """Make a case solvable: 3 qualified people per required skill, most people free."""
    import random
    rng = random.Random(seed)
    need = req.hours_per_week or 10
    for e in req.employees:
        if rng.random() < 0.75:
            e.free_hours = [max(w, need + rng.choice([0, 5, 10, 20])) for w in e.free_hours]
    for sk in req.skills:
        lvl = max(sk.required_level, req.min_level)
        for e in rng.sample(req.employees, min(3, len(req.employees))):
            e.skills[sk.name] = min(5, lvl + rng.randint(0, 1))
    # keep must-include people usable and avoid list from wiping out all experts
    for e in req.employees:
        if e.id in req.must_include:
            e.free_hours = [max(w, need) for w in e.free_hours]
            e.skills.setdefault(req.skills[0].name, max(req.skills[0].required_level, req.min_level))


def build():
    cases = []
    for i, row in enumerate(SPEC, 1):
        label, kw = row[0], row[1]
        mut = row[2] if len(row) > 2 else None
        req = make_request(start=START, **kw)
        if label != "INFEASIBLE headcount > people":
            densify(req, 900 + i)
        else:   # only 3 people free for the whole period but 5 requested
            for e in req.employees[3:]:
                e.free_hours = [0.0] * len(e.free_hours)
        if mut and mut.startswith("budget_x:"):
            import math
            from app.model import prepare, solve_strict
            best = solve_strict(prepare(req), req, k=1, time_limit_s=2)
            assert best, f"{label}: base case must be feasible"
            req.budget_cap = float(math.ceil(best[0].cost * float(mut.split(":")[1])))
        if mut == "missing_skill":
            for e in req.employees:
                e.skills.pop(req.skills[0].name, None)
        if mut == "busy_start":
            for e in req.employees:
                e.free_hours[:2] = [0.0, 0.0]
        cases.append({"case_id": f"case-{i:02d}", "label": label, "request": json.loads(req.model_dump_json())})
    return cases


def write_workbook(cases):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font, PatternFill

    wb = Workbook()
    ws = wb.active
    ws.title = "PM Decisions"
    ws.append(["case_id", "pm_name", "chosen_employee_ids (comma separated, e.g. 3,7,9)", "minutes_taken", "reasoning / 'no feasible team'"])
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="2868E8")
    for col, w in zip("ABCDE", (12, 18, 46, 14, 60)):
        ws.column_dimensions[col].width = w
    for case in cases:
        for pm in ("PM-1", "PM-2", "PM-3"):
            ws.append([case["case_id"], pm, "", "", ""])

    for case in cases:
        r = case["request"]
        sh = wb.create_sheet(case["case_id"])
        sh.append([f"{case['case_id']} - {case['label']}"])
        sh["A1"].font = Font(bold=True, size=13)
        sh.append(["Team size", r["headcount"], "Budget (PKR)", r["budget_cap"] or "none",
                   "Hours/week", r["hours_per_week"] or "not set", "Min skill level", r["min_level"]])
        sh.append(["Delivery", f"{r['delivery_start']} to {r['delivery_end']}", "Weeks", r["weeks"]])
        sh.append(["Must include (ids)", ", ".join(map(str, r["must_include"])) or "-",
                   "Avoid (ids)", ", ".join(map(str, r["avoid"])) or "-"])
        sh.append(["Required skills", "; ".join(f"{s['name']} >= L{max(s['required_level'], r['min_level'])}" for s in r["skills"])])
        sh.append([])
        head = ["id", "name", "hourly rate", "skills (level 1-5)"] + [f"free h wk{w+1}" for w in range(r["weeks"])]
        sh.append(head)
        for c in sh[7]:
            c.font = Font(bold=True)
        for e in r["employees"]:
            sk = ", ".join(f"{k}:{v}" for k, v in sorted(e["skills"].items()))
            sh.append([e["id"], e["name"], e["hourly_rate"], sk] + e["free_hours"][: r["weeks"]])
        sh.column_dimensions["D"].width = 48
    wb.save(HERE / "pm_workbook.xlsx")


if __name__ == "__main__":
    cases = build()
    (HERE / "cases.json").write_text(json.dumps(cases, indent=1))
    write_workbook(cases)
    print(f"wrote {len(cases)} cases")
