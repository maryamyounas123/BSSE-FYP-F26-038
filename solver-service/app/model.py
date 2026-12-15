"""CP-SAT staffing model.

Decision variables
  x[p]    = 1 if employee p is on the team
  y[p,s]  = 1 if employee p is the one counted as covering required skill s
            (only created when p's level >= max(required level, global min level))

Hard constraints (strict model)
  skill coverage    : for every required skill s, sum_p y[p,s] >= 1, y[p,s] <= x[p]
  min level         : y exists only for qualifying (p,s); members need >= 1 required skill at >= min_level
  availability      : p must have free hours >= needed in EVERY delivery week (else x[p] = 0)
  headcount         : sum x == headcount (or 1..headcount when exact_headcount=False)
  budget            : sum cost[p] * x[p] <= budget_cap
  must-include      : x[p] = 1
  avoid             : x[p] = 0

Objective: satisfy hard constraints, then prefer fewer people and higher weighted fit.
Top-k: re-solve with a no-good cut per team found.

Relaxed model (used only when strict is infeasible) adds slack variables for missing
skills, unavailable members, headcount shortfall and budget overrun.
"""
from __future__ import annotations

import math
import time
from dataclasses import dataclass, field
from typing import Optional

from ortools.sat.python import cp_model

from .schemas import RecommendRequest

DEFAULT_HOURS_PER_WEEK = 20.0

# objective weights (see module docstring)
W_PEOPLE = 10_000
W_FIT = 1

SKILL_WEIGHT = 40
AVAILABILITY_WEIGHT = 20
EXPERIENCE_WEIGHT = 15
PERFORMANCE_WEIGHT = 10
COST_WEIGHT = 10
BONUS_WEIGHT = 5


def _round1(value: float) -> float:
    return math.floor(value * 10 + 0.5) / 10


@dataclass
class Cand:
    id: int
    name: str
    rate: float
    cap: float
    min_free: float
    avg_free: float
    levels: dict[str, int]
    available: bool
    relevant: bool
    planned_hours: float
    cost: int
    fit: int
    experience_years_avg: float = 0.0
    performance_rating: Optional[float] = None
    experience_score: float = 0.0
    performance_score: float = 0.0
    cost_score: float = 0.0
    cost_scored: bool = False
    bonus_score: float = 0.0
    qual: set[str] = field(default_factory=set)   # required skills this person fully qualifies for
    zero_weeks: int = 0


@dataclass
class Solution:
    member_ids: list[int]
    cost: int
    optimal: bool
    fit_sum: int = 0


# ---------------------------------------------------------------- preparation

def _window(free: list[float], start_idx: int, weeks: int) -> list[float]:
    w = free[start_idx:start_idx + weeks]
    if len(w) < weeks:  # horizon too short -> unknown weeks count as no capacity
        w = w + [0.0] * (weeks - len(w))
    return w


def prepare(req: RecommendRequest, start_idx: int = 0,
            hours: Optional[float] = None) -> list[Cand]:
    hours = hours if hours is not None else req.hours_per_week
    need = hours if hours else 1.0
    weeks = req.weeks or 1
    avoid = set(req.avoid)
    required = {s.name: s.required_level for s in req.skills}
    known_rates = [
        e.hourly_rate
        for e in req.employees
        if math.isfinite(e.hourly_rate) and e.hourly_rate > 0
    ]
    has_known_rates = bool(known_rates)
    min_rate = min(known_rates) if known_rates else 0.0
    max_rate = max(known_rates) if known_rates else 0.0
    skill_weight = SKILL_WEIGHT + (0 if has_known_rates else COST_WEIGHT)
    out: list[Cand] = []
    for e in req.employees:
        if e.id in avoid:
            continue
        win = _window(e.free_hours, start_idx, weeks)
        min_free = min(win) if win else 0.0
        avg_free = sum(win) / len(win) if win else 0.0
        planned = hours if hours else min(min_free, DEFAULT_HOURS_PER_WEEK)
        cost = int(round(e.hourly_rate * planned * weeks))

        pts = []
        qual: set[str] = set()
        best_level = 0
        skill_levels = {
            key.strip().casefold(): value
            for key, value in e.skills.items()
            if isinstance(key, str)
        }
        for name, rl in required.items():
            have = skill_levels.get(name.strip().casefold(), 0)
            best_level = max(best_level, have)
            if have >= rl:
                pts.append(1.0)
            elif have > 0 and rl - have == 1:
                pts.append(0.5)
            elif have > 0:
                pts.append(0.25)
            else:
                pts.append(0.0)
            if have >= max(rl, req.min_level):
                qual.add(name)
        skill_score = (sum(pts) / len(pts) * skill_weight) if pts else float(skill_weight)
        cap = e.weekly_capacity if e.weekly_capacity > 0 else 40.0
        avail_score = (
            min(1, max(0, min_free / cap)) * .5
            + min(1, max(0, avg_free / cap)) * .5
        ) * AVAILABILITY_WEIGHT

        skill_meta = {
            key.strip().casefold(): value
            for key, value in e.skill_meta.items()
            if isinstance(key, str)
        }
        experience_values = []
        experience_years = []
        for name in required:
            meta = skill_meta.get(name.strip().casefold())
            years = min(8.0, max(0.0, meta.years or 0.0)) if meta else 0.0
            projects = min(10, max(0, meta.projects or 0)) if meta else 0
            certified = bool(meta and meta.certified)
            experience_values.append(
                (years / 8.0) * .65
                + (projects / 10.0) * .25
                + (1.0 if certified else 0.0) * .1
            )
            experience_years.append(years)
        experience_score = (
            sum(experience_values) / len(experience_values) * EXPERIENCE_WEIGHT
            if experience_values else 0.0
        )
        experience_years_avg = (
            sum(experience_years) / len(experience_years)
            if experience_years else 0.0
        )

        rating = e.performance_rating
        performance_score = (
            (rating / 5.0) * PERFORMANCE_WEIGHT
            if rating is not None and 1 <= rating <= 5
            else 0.0
        )
        cost_score = 0.0
        if has_known_rates and e.hourly_rate > 0:
            cost_score = (
                COST_WEIGHT / 2
                if min_rate == max_rate
                else (max_rate - e.hourly_rate) / (max_rate - min_rate) * COST_WEIGHT
            )
        bonus_score = min(
            BONUS_WEIGHT,
            sum(
                max(0, skill_levels.get(name.strip().casefold(), 0) - level)
                for name, level in required.items()
                if skill_levels.get(name.strip().casefold(), 0) >= level
            ),
        )
        fit = int(math.floor(
            sum(_round1(value) for value in (
                skill_score,
                avail_score,
                experience_score,
                performance_score,
                cost_score,
                bonus_score,
            )) + 0.5
        ))

        out.append(Cand(
            id=e.id, name=e.name, rate=e.hourly_rate, cap=cap, min_free=min_free,
            avg_free=avg_free, levels=e.skills,
            available=min_free + 1e-9 >= need,
            relevant=(not required) or best_level >= req.min_level,
            planned_hours=planned, cost=cost, fit=fit, qual=qual,
            experience_years_avg=experience_years_avg,
            performance_rating=rating,
            experience_score=experience_score,
            performance_score=performance_score,
            cost_score=cost_score,
            cost_scored=has_known_rates,
            bonus_score=bonus_score,
            zero_weeks=sum(1 for v in win if v + 1e-9 < need),
        ))
    return out


# ---------------------------------------------------------------- strict model

def _size_bounds(req: RecommendRequest) -> tuple[int, int]:
    return (req.headcount if req.exact_headcount else 1), req.headcount


def solve_strict(cands: list[Cand], req: RecommendRequest, k: int = 1,
                 time_limit_s: float = 1.0, ignore_budget: bool = False) -> list[Solution]:
    """Return up to k distinct optimal-ordered teams (empty list = infeasible)."""
    must = set(req.must_include)
    by_id = {c.id: c for c in cands}
    if any(m not in by_id for m in must):       # must-include person avoided / unknown
        return []
    allowed = [c for c in cands
               if c.available and (c.relevant or c.id in must)]
    if any(m not in {c.id for c in allowed} for m in must):
        return []
    lo, hi = _size_bounds(req)
    if len(allowed) < lo:
        return []

    sols: list[Solution] = []
    cuts: list[set[int]] = []
    deadline = time.perf_counter() + time_limit_s
    for _ in range(k):
        remaining = deadline - time.perf_counter()
        if remaining <= 0.02 and sols:
            break
        sol = _solve_once(allowed, req, must, cuts, max(0.05, remaining / max(1, k - len(sols))),
                          ignore_budget)
        if sol is None:
            break
        sols.append(sol)
        cuts.append(set(sol.member_ids))
    return sols


def _solve_once(allowed: list[Cand], req: RecommendRequest, must: set[int],
                cuts: list[set[int]], time_limit: float, ignore_budget: bool) -> Optional[Solution]:
    m = cp_model.CpModel()
    x = {c.id: m.NewBoolVar(f"x_{c.id}") for c in allowed}
    lo, hi = _size_bounds(req)
    m.Add(sum(x.values()) >= lo)
    m.Add(sum(x.values()) <= hi)

    member_skill_vars = {}

    for s in req.skills:
        ys = []
        for c in allowed:
            if s.name in c.qual:
                y = m.NewBoolVar(f"y_{c.id}_{s.name}")
                m.Add(y <= x[c.id])
                ys.append(y)
        if not ys:
            return None
        m.Add(sum(ys) >= 1)

    _ = member_skill_vars  # unused; keep variable for readability

    for pid in must:
        m.Add(x[pid] == 1)
    if req.budget_cap is not None and not ignore_budget:
        m.Add(sum(c.cost * x[c.id] for c in allowed) <= int(math.floor(req.budget_cap)))

    for cut in cuts:  # no-good cuts -> next best distinct team
        inside = [x[i] for i in cut if i in x]
        outside = [x[c.id] for c in allowed if c.id not in cut]
        m.Add(sum(inside) - sum(outside) <= len(cut) - 1)

    m.Minimize(sum((W_PEOPLE + W_FIT * (100 - c.fit)) * x[c.id] for c in allowed))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit
    solver.parameters.num_workers = 1
    solver.parameters.random_seed = 1
    status = solver.Solve(m)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return None
    ids = sorted(i for i, v in x.items() if solver.Value(v))
    by = {c.id: c for c in allowed}
    return Solution(ids, sum(by[i].cost for i in ids), status == cp_model.OPTIMAL,
                    sum(by[i].fit for i in ids))


# --------------------------------------------------------------- relaxed model

W_MISS = 10**16
W_UNAVAIL = 10**15
W_SHORT = 10**15
W_OVER = 10**8


def solve_relaxed(cands: list[Cand], req: RecommendRequest, time_limit: float = 1.0) -> Optional[dict]:
    """Nearest-to-feasible team using slack variables. Must-include/avoid stay hard."""
    must = set(req.must_include)
    by_id = {c.id: c for c in cands}
    if any(mid not in by_id for mid in must):
        return None
    pool = [c for c in cands if c.relevant or c.id in must]
    if not pool:
        pool = list(cands)
    if not pool:
        return None
    lo, hi = _size_bounds(req)
    m = cp_model.CpModel()
    x = {c.id: m.NewBoolVar(f"x_{c.id}") for c in pool}
    n = sum(x.values())
    m.Add(n <= hi)
    short = m.NewIntVar(0, lo, "short")
    m.Add(n + short >= lo)

    miss = {}
    for s in req.skills:
        ys = []
        for c in pool:
            if s.name in c.qual:
                y = m.NewBoolVar(f"y_{c.id}_{s.name}")
                m.Add(y <= x[c.id])
                ys.append(y)
        miss[s.name] = m.NewBoolVar(f"miss_{s.name}")
        m.Add(sum(ys) + miss[s.name] >= 1)

    for pid in must:
        m.Add(x[pid] == 1)

    over = None
    if req.budget_cap is not None:
        ub = sum(c.cost for c in pool)
        over = m.NewIntVar(0, ub, "over")
        m.Add(sum(c.cost * x[c.id] for c in pool) - int(math.floor(req.budget_cap)) <= over)

    obj = W_MISS * sum(miss.values()) + W_SHORT * short
    obj += sum(((W_UNAVAIL if not c.available else 0) + W_PEOPLE + (100 - c.fit)) * x[c.id]
               for c in pool)
    if over is not None:
        obj += W_OVER * over
    m.Minimize(obj)

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = time_limit
    solver.parameters.num_workers = 1
    solver.parameters.random_seed = 1
    status = solver.Solve(m)
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return None
    ids = sorted(i for i, v in x.items() if solver.Value(v))
    by = {c.id: c for c in pool}
    return {
        "member_ids": ids,
        "cost": sum(by[i].cost for i in ids),
        "missing_skills": [s for s, v in miss.items() if solver.Value(v)],
        "unavailable_ids": [i for i in ids if not by[i].available],
        "headcount_shortfall": int(solver.Value(short)),
        "over_budget": int(solver.Value(over)) if over is not None else 0,
    }
