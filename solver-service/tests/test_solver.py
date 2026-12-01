import pytest

from app.baselines import brute_force, greedy, is_valid, random_baseline, key
from app.model import prepare, solve_strict
from app.service import recommend
from app.synth import make_request


def _cost_key(sols):
    return [s.cost for s in sols]


@pytest.mark.parametrize("seed", range(40))
def test_cpsat_matches_bruteforce(seed):
    """Optimal cost/people/fit must equal the exhaustive answer on small instances."""
    req = make_request(n_emp=14, headcount=3 + seed % 2, n_skills=3, seed=seed, busy=0.15,
                       budget=[None, 200_000, 120_000, None][seed % 4],
                       hours=[None, 10, None, 20][seed % 4], must=seed % 2, avoid=seed % 3 == 0 and 1 or 0,
                       min_level=1 + seed % 3, exact=seed % 5 != 0)
    cands = prepare(req)
    bf = brute_force(cands, req, k=3)
    cp = solve_strict(cands, req, k=3, time_limit_s=3)
    assert bool(bf) == bool(cp), f"feasibility mismatch seed={seed}"
    if bf:
        by = {c.id: c for c in cands}
        k_bf = [key([by[i] for i in s.member_ids]) for s in bf]
        k_cp = [key([by[i] for i in s.member_ids]) for s in cp]
        assert k_bf[0] == k_cp[0]                       # optimum identical
        assert len(set(map(tuple, (s.member_ids for s in cp)))) == len(cp)   # distinct (no-good cuts)
        assert k_cp == sorted(k_cp)                     # ranked
        for s in cp:
            assert is_valid([by[i] for i in s.member_ids], req)


def test_cpsat_never_worse_than_baselines():
    wins = 0
    for seed in range(30):
        req = make_request(n_emp=40, headcount=5, n_skills=4, seed=seed, busy=0.2, budget=None)
        cands = prepare(req)
        cp = solve_strict(cands, req, k=1, time_limit_s=2)
        g, r = greedy(cands, req), random_baseline(cands, req)
        if not cp:
            continue
        for b in (g, r):
            if b:
                assert cp[0].cost <= b.cost
                wins += cp[0].cost < b.cost
    assert wins > 0


def test_infeasible_has_report_and_suggestions():
    req = make_request(n_emp=15, headcount=4, n_skills=3, seed=3, busy=0.2, budget=None)
    for e in req.employees:
        e.free_hours = [40.0] * len(e.free_hours)
        e.hourly_rate = 1000
    assert recommend(req).status == "feasible"          # feasible without a budget...
    req.budget_cap = 1                                    # ...impossible with PKR 1
    resp = recommend(req)
    assert resp.status == "infeasible"
    inf = resp.infeasibility
    assert inf.reasons and inf.missing_skill_report
    assert inf.nearest_team is not None
    assert any(s.type == "raise_budget" for s in inf.suggestions)


def test_missing_skill_report():
    req = make_request(n_emp=10, headcount=3, n_skills=3, seed=5)
    for e in req.employees:
        e.skills.pop(req.skills[0].name, None)
    resp = recommend(req)
    assert resp.status == "infeasible"
    row = [r for r in resp.infeasibility.missing_skill_report if r.skill == req.skills[0].name][0]
    assert row.qualified_people == 0
    assert any(s.type == "contractor" for s in resp.infeasibility.suggestions)


def test_delay_start_suggestion_makes_feasible():
    req = make_request(n_emp=12, headcount=3, n_skills=2, seed=11, busy=0, hours=30, weeks=4)
    for e in req.employees:                      # everybody busy for first 3 weeks only
        e.free_hours = [0.0, 0.0, 0.0] + [40.0] * (len(e.free_hours) - 3)
        e.skills = {s.name: 5 for s in req.skills}
    resp = recommend(req)
    assert resp.status == "infeasible"
    d = [s for s in resp.infeasibility.suggestions if s.type == "delay_start"]
    assert d and d[0].offset_weeks == 3
    shifted = req.model_copy(update={"delivery_start": d[0].new_start, "delivery_end": d[0].new_end})
    # emulate "Try this date": same horizon data, start index moved by offset
    cands = prepare(shifted, start_idx=d[0].offset_weeks)
    assert solve_strict(cands, shifted, k=1)


def test_must_include_and_avoid_respected():
    req = make_request(n_emp=25, headcount=4, n_skills=3, seed=2, busy=0.1)
    req.must_include = [3]
    req.avoid = [5]
    resp = recommend(req)
    if resp.status == "feasible":
        for t in resp.teams:
            assert 3 in t.member_ids and 5 not in t.member_ids


def test_300_employees_under_two_seconds():
    worst = 0
    for seed in range(5):
        req = make_request(n_emp=300, headcount=6, n_skills=5, seed=seed, busy=0.2, budget=400_000, top_k=3)
        resp = recommend(req)
        worst = max(worst, resp.solve_ms)
    assert worst < 2000, worst
