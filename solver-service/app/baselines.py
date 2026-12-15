"""Reference implementations used to validate and benchmark the CP-SAT model."""
from __future__ import annotations

import itertools
import random
from typing import Optional

from .model import Cand, Solution, _size_bounds
from .schemas import RecommendRequest


def _allowed(cands: list[Cand], req: RecommendRequest) -> list[Cand]:
    must = set(req.must_include)
    return [c for c in cands if c.available and (c.relevant or c.id in must)]


def is_valid(team: list[Cand], req: RecommendRequest, ignore_budget: bool = False) -> bool:
    lo, hi = _size_bounds(req)
    if not (lo <= len(team) <= hi):
        return False
    ids = {c.id for c in team}
    if not set(req.must_include) <= ids:
        return False
    if any(not c.available for c in team):
        return False
    for s in req.skills:
        if not any(s.name in c.qual for c in team):
            return False
    if req.budget_cap is not None and not ignore_budget and sum(c.cost for c in team) > req.budget_cap + 1e-9:
        return False
    return True


def key(team: list[Cand]) -> tuple[int, int, int]:
    """Same lexicographic objective as the CP-SAT model (cost, people, -fit)."""
    return (sum(c.cost for c in team), len(team), sum(100 - c.fit for c in team))


def brute_force(cands: list[Cand], req: RecommendRequest, k: int = 1) -> list[Solution]:
    pool = _allowed(cands, req)
    lo, hi = _size_bounds(req)
    found: list[tuple[tuple, list[Cand]]] = []
    for n in range(lo, min(hi, len(pool)) + 1):
        for combo in itertools.combinations(pool, n):
            if is_valid(list(combo), req):
                found.append((key(list(combo)), list(combo)))
    found.sort(key=lambda t: (t[0], [c.id for c in t[1]]))
    return [Solution([c.id for c in t], sum(c.cost for c in t), True, sum(c.fit for c in t))
            for _, t in found[:k]]


def greedy(cands: list[Cand], req: RecommendRequest) -> Optional[Solution]:
    """Cheapest-per-new-skill greedy, then fill with cheapest eligible people."""
    pool = {c.id: c for c in _allowed(cands, req)}
    lo, hi = _size_bounds(req)
    team = [pool[i] for i in req.must_include if i in pool]
    if len(team) < len(req.must_include):
        return None
    uncovered = {s.name for s in req.skills} - {s for c in team for s in c.qual}
    while uncovered and len(team) < hi:
        rest = [c for c in pool.values() if c not in team and c.qual & uncovered]
        if not rest:
            return None
        best = min(rest, key=lambda c: ((c.cost + 1) / len(c.qual & uncovered), c.id))
        team.append(best)
        uncovered -= best.qual
    rest = sorted((c for c in pool.values() if c not in team), key=lambda c: (c.cost, c.id))
    while len(team) < lo and rest:
        team.append(rest.pop(0))
    if not is_valid(team, req):
        return None
    return Solution(sorted(c.id for c in team), sum(c.cost for c in team), False,
                    sum(c.fit for c in team))


def random_baseline(cands: list[Cand], req: RecommendRequest, tries: int = 300,
                    seed: int = 7) -> Optional[Solution]:
    rng = random.Random(seed)
    pool = _allowed(cands, req)
    lo, hi = _size_bounds(req)
    best = None
    for _ in range(tries):
        n = rng.randint(lo, min(hi, len(pool))) if len(pool) >= lo else 0
        if n < 1:
            break
        must = [c for c in pool if c.id in req.must_include]
        others = [c for c in pool if c.id not in req.must_include]
        if len(must) > n:
            continue
        team = must + rng.sample(others, n - len(must))
        if is_valid(team, req) and (best is None or key(team) < key(best)):
            best = team
    if best is None:
        return None
    return Solution(sorted(c.id for c in best), sum(c.cost for c in best), False,
                    sum(c.fit for c in best))
