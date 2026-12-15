"""Synthetic instance generator for tests, timing and the 20 evaluation cases."""
from __future__ import annotations

import random
from datetime import date, timedelta

from .schemas import EmployeeIn, RecommendRequest, SkillReq

SKILLS = ["React", "Node.js", "Python", "SQL", "QA Testing", "DevOps", "UI Design", "Java", "Data Analysis", "Mobile"]


def make_request(n_emp: int = 20, headcount: int = 4, n_skills: int = 4, seed: int = 1,
                 budget: float | None = None, weeks: int = 8, busy: float = 0.3,
                 min_level: int = 1, hours: float | None = None, must: int = 0, avoid: int = 0,
                 start: date | None = None, horizon_extra: int = 12, top_k: int = 3,
                 exact: bool = True) -> RecommendRequest:
    rng = random.Random(seed)
    start = start or date.today() + timedelta(days=7)
    horizon = weeks + horizon_extra
    emps = []
    for i in range(1, n_emp + 1):
        skills = {s: rng.randint(1, 5) for s in rng.sample(SKILLS, rng.randint(1, 4))}
        cap = 40
        free = []
        for _ in range(horizon):
            free.append(0.0 if rng.random() < busy * 0.25 else float(rng.choice([5, 10, 15, 20, 25, 30, 40]))
                        if rng.random() > busy else float(rng.choice([0, 5, 10])))
        emps.append(EmployeeIn(id=i, name=f"Emp {i}", hourly_rate=float(rng.choice([800, 1000, 1500, 2000, 3000, 4500])),
                               weekly_capacity=cap, free_hours=free, skills=skills))
    req_skills = [SkillReq(name=s, required_level=rng.randint(1, 4)) for s in rng.sample(SKILLS, n_skills)]
    ids = [e.id for e in emps]
    return RecommendRequest(
        employees=emps, skills=req_skills, headcount=headcount, exact_headcount=exact,
        budget_cap=budget, min_level=min_level, hours_per_week=hours,
        must_include=rng.sample(ids, must) if must else [],
        avoid=rng.sample([i for i in ids], avoid) if avoid else [],
        delivery_start=start, delivery_end=start + timedelta(days=7 * weeks - 1), top_k=top_k)
