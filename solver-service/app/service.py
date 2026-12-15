"""Orchestration: strict solve -> explanation, or infeasible analysis + suggestions."""
from __future__ import annotations

import math
import time
from datetime import date, timedelta

from .model import Cand, Solution, prepare, solve_relaxed, solve_strict
from .schemas import (Infeasibility, MemberOut, RecommendRequest, RecommendResponse,
                      SkillReport, Suggestion, TeamOut)


def _fmt(n: float) -> str:
    return f"{int(round(n)):,}"


def build_team(rank: int, sol_ids: list[int], cost: int, optimal: bool, cands: list[Cand],
               req: RecommendRequest, best_cost: int | None = None,
               violations: dict | None = None) -> TeamOut:
    by = {c.id: c for c in cands}
    members = [by[i] for i in sol_ids]
    required = [s.name for s in req.skills]
    coverage = [s for s in required if any(s in m.qual for m in members)]
    missing = [s for s in required if s not in coverage]
    within = req.budget_cap is None or cost <= req.budget_cap + 1e-9
    score = (
        int(math.floor(sum(m.fit for m in members) / len(members) + 0.5))
        if members else 0
    )

    why: list[str] = []
    why.append(f"Covers {len(coverage)} of {len(required)} required skills"
               + (f" (gaps: {', '.join(missing)})" if missing else ""))
    average_experience = (
        sum(member.experience_years_avg for member in members) / len(members)
        if members else 0.0
    )
    why.append(
        f"Avg {average_experience:.1f} yrs experience on required skills"
    )
    rated = [member.performance_rating for member in members
             if member.performance_rating is not None]
    if rated:
        why.append(
            f"Performance rating {sum(rated) / len(rated):.1f}/5 "
            f"({len(rated)}/{len(members)} rated)"
        )
    else:
        why.append("Performance ratings unavailable")
    if any(member.cost_scored for member in members):
        average_cost_score = (
            sum(member.cost_score for member in members) / len(members)
            if members else 0.0
        )
        why.append(f"Average cost efficiency score {average_cost_score:.1f}/10")
    else:
        why.append("Cost efficiency scoring skipped; no hourly rates are available")
    if req.budget_cap is not None:
        pct = cost / req.budget_cap * 100 if req.budget_cap else 0
        why.append(f"Cost PKR {_fmt(cost)} vs budget PKR {_fmt(req.budget_cap)} ({pct:.0f}% used)"
                   if within else
                   f"Cost PKR {_fmt(cost)} is PKR {_fmt(cost - req.budget_cap)} over the PKR {_fmt(req.budget_cap)} budget")
    else:
        why.append(f"Estimated cost PKR {_fmt(cost)} (no budget cap set)")
    if rank == 1 and not violations:
        why.append("Lowest-cost team that satisfies every constraint; fewer people and better fit break ties")
    elif best_cost is not None and not violations:
        extra = cost - best_cost
        why.append(f"Next-best distinct team: PKR {_fmt(extra)} more than option 1" if extra > 0
                   else "Same cost as option 1 but a different mix of people")
    if req.must_include and any(m.id in req.must_include for m in members):
        names = [m.name for m in members if m.id in req.must_include]
        why.append(f"Includes required person(s): {', '.join(names)}")
    if req.avoid:
        why.append("Excludes the people you asked to avoid")
    if violations:
        if violations.get("unavailable"):
            why.append("Needs capacity you do not have: " + ", ".join(violations["unavailable"]))
        if violations.get("over_budget"):
            why.append(f"Over budget by PKR {_fmt(violations['over_budget'])}")
        if violations.get("headcount_shortfall"):
            why.append(f"{violations['headcount_shortfall']} person(s) short of the requested headcount")
    if not optimal:
        why.append("Solver hit its time limit; this is a good team but not proven optimal")

    return TeamOut(
        rank=rank, member_ids=sol_ids,
        members=[MemberOut(
            id=m.id, name=m.name, hourly_rate=m.rate,
            planned_hours_per_week=round(m.planned_hours, 1), cost=m.cost,
            min_free_hours=round(m.min_free, 1), fit=m.fit,
            covers=[s for s in required if s in m.qual], available=m.available) for m in members],
        cost=cost, budget_cap=req.budget_cap, within_budget=within, score=score,
        coverage=coverage, missing_skills=missing, optimal=optimal, explanation=why)


def skill_report(cands: list[Cand], req: RecommendRequest) -> list[SkillReport]:
    rows = []
    for s in req.skills:
        q = [c for c in cands if s.name in c.qual]
        a = [c for c in q if c.available]
        rows.append(SkillReport(
            skill=s.name, required_level=max(s.required_level, req.min_level),
            qualified_people=len(q), available_people=len(a),
            qualified_employee_names=[c.name for c in q],
            available_employee_names=[c.name for c in a]))
    return rows


def recommend(req: RecommendRequest) -> RecommendResponse:
    t0 = time.perf_counter()
    cands = prepare(req)
    sols = solve_strict(cands, req, k=req.top_k, time_limit_s=req.time_limit_s)
    if sols:
        best = sols[0].cost
        teams = [build_team(i + 1, s.member_ids, s.cost, s.optimal, cands, req, best)
                 for i, s in enumerate(sols)]
        return RecommendResponse(status="feasible", teams=teams,
                                 solve_ms=round((time.perf_counter() - t0) * 1000, 1))
    infeas = analyse_infeasible(cands, req, deadline=t0 + max(req.time_limit_s, 3.0))
    return RecommendResponse(status="infeasible", teams=[], infeasibility=infeas,
                             solve_ms=round((time.perf_counter() - t0) * 1000, 1))


def analyse_infeasible(cands: list[Cand], req: RecommendRequest, deadline: float | None = None) -> Infeasibility:
    def _rem(cap: float) -> float:
        if deadline is None:
            return cap
        return max(0.05, min(cap, deadline - time.perf_counter()))

    reasons: list[str] = []
    report = skill_report(cands, req)
    lo, hi = (req.headcount if req.exact_headcount else 1), req.headcount
    elig = [c for c in cands if c.available and (c.relevant or c.id in req.must_include)]
    shortfall = max(0, lo - len(elig))
    by = {c.id: c for c in cands}

    for r in report:
        if r.qualified_people == 0:
            reasons.append(f"Nobody has {r.skill} at level {r.required_level} or higher")
        elif r.available_people == 0:
            reasons.append(f"{r.skill}: {r.qualified_people} qualified but none free for the whole period")
    if shortfall:
        reasons.append(f"Only {len(elig)} available people for a team of {lo}")
    for mid in req.must_include:
        c = by.get(mid)
        if c is None:
            reasons.append(f"Must-include employee #{mid} is also on the avoid list or unknown")
        elif not c.available:
            reasons.append(f"Must-include {c.name} is not free for the whole period")

    # budget diagnosis: is the problem only the budget?
    min_budget = None
    if req.budget_cap is not None and (deadline is None or time.perf_counter() < deadline):
        free = solve_strict(cands, req, k=1, time_limit_s=_rem(0.75), ignore_budget=True)
        if free:
            min_budget = free[0].cost
            reasons.append(f"Cheapest otherwise-valid team costs PKR {_fmt(min_budget)}, above the PKR {_fmt(req.budget_cap)} budget")

    suggestions: list[Suggestion] = []
    if min_budget is not None:
        suggestions.append(Suggestion(
            type="raise_budget", budget_cap=float(min_budget),
            message=f"Raise the budget to at least PKR {_fmt(min_budget)}"))

    # delay start: first future week offset that makes a strict team feasible
    today = date.today()
    duration_days = max(7, (req.delivery_end - req.delivery_start).days)
    for off in range(1, req.max_delay_weeks + 1):
        if deadline is not None and time.perf_counter() >= deadline:
            break
        ns = req.delivery_start + timedelta(days=7 * off)
        if ns < today:
            continue
        ne = ns + timedelta(days=duration_days)
        shifted_req = req.model_copy(update={"delivery_start": ns, "delivery_end": ne})
        shifted = prepare(shifted_req, start_idx=off)
        found = solve_strict(shifted, shifted_req, k=1, time_limit_s=_rem(0.35))
        if found:
            suggestions.append(Suggestion(
                type="delay_start", offset_weeks=off, new_start=ns, new_end=ne,
                message=f"Start {off} week(s) later on {ns.isoformat()} - a full team is free"))
            break

    # reduce hours
    if req.hours_per_week and (deadline is None or time.perf_counter() < deadline):
        for pct in (0.75, 0.5, 0.25):
            if deadline is not None and time.perf_counter() >= deadline:
                break
            h = round(req.hours_per_week * pct, 1)
            if h <= 0:
                continue
            reduced_req = req.model_copy(update={"hours_per_week": h})
            found = solve_strict(prepare(reduced_req, hours=h), reduced_req, k=1, time_limit_s=_rem(0.35))
            if found:
                suggestions.append(Suggestion(
                    type="reduce_hours", hours_per_week=h,
                    message=f"Reduce load to {h} h/week per person (from {req.hours_per_week:g})"))
                break

    # contractor
    no_one = [r.skill for r in report if r.available_people == 0]
    if no_one or shortfall:
        parts = []
        if no_one:
            parts.append("skills: " + ", ".join(no_one))
        if shortfall:
            parts.append(f"{shortfall} extra person(s)")
        suggestions.append(Suggestion(
            type="contractor", contractor_skills=no_one or None, contractor_count=shortfall or None,
            message="Bring in a contractor for " + " and ".join(parts)))

    # nearest team via slack model
    nearest = None
    violations: dict = {}
    if deadline is None or time.perf_counter() < deadline:
        relaxed = solve_relaxed(cands, req, time_limit=_rem(0.75))
        if relaxed and relaxed["member_ids"]:
            violations = {
                "missing_skills": relaxed["missing_skills"],
                "unavailable": [by[i].name for i in relaxed["unavailable_ids"]],
                "headcount_shortfall": relaxed["headcount_shortfall"],
                "over_budget": relaxed["over_budget"],
            }
            nearest = build_team(1, relaxed["member_ids"], relaxed["cost"], True, cands, req,
                                 violations={k: v for k, v in violations.items() if v} or {"x": 1})
    if not reasons:
        reasons.append("No team satisfies all constraints together (see nearest team for the closest option)")

    return Infeasibility(
        reasons=reasons, missing_skill_report=report,
        available_eligible_people=len(elig), headcount_shortfall=shortfall,
        nearest_team=nearest, nearest_violations=violations, suggestions=suggestions)