"""Request / response models for the staffing solver service."""
from __future__ import annotations

from datetime import date
from typing import Optional

from pydantic import BaseModel, Field, model_validator


class EmployeeIn(BaseModel):
    id: int
    name: str
    role: Optional[str] = None
    hourly_rate: float = Field(0, ge=0)
    weekly_capacity: float = Field(40, gt=0)
    # Free hours per week over the whole horizon (delivery window + delay buffer).
    free_hours: list[float] = Field(default_factory=list)
    # skill name -> level 1..5
    skills: dict[str, int] = Field(default_factory=dict)


class SkillReq(BaseModel):
    name: str
    required_level: int = Field(1, ge=1, le=5)


class RecommendRequest(BaseModel):
    employees: list[EmployeeIn]
    skills: list[SkillReq]
    headcount: int = Field(..., ge=1, le=50)
    exact_headcount: bool = True          # False -> 1..headcount people, fewer people preferred
    budget_cap: Optional[float] = Field(None, ge=0)
    min_level: int = Field(1, ge=1, le=5)
    must_include: list[int] = Field(default_factory=list)
    avoid: list[int] = Field(default_factory=list)
    hours_per_week: Optional[float] = Field(None, gt=0)
    delivery_start: date
    delivery_end: date
    weeks: Optional[int] = None           # derived from dates if omitted
    top_k: int = Field(3, ge=1, le=10)
    time_limit_s: float = Field(1.5, gt=0, le=30)
    max_delay_weeks: int = Field(12, ge=0, le=26)

    @model_validator(mode="after")
    def _check(self):
        if self.delivery_end < self.delivery_start:
            raise ValueError("delivery_end before delivery_start")
        if self.weeks is None:
            self.weeks = max(1, -(-((self.delivery_end - self.delivery_start).days + 1) // 7))
        return self


class MemberOut(BaseModel):
    id: int
    name: str
    hourly_rate: float
    planned_hours_per_week: float
    cost: int
    min_free_hours: float
    fit: int
    covers: list[str]
    available: bool


class TeamOut(BaseModel):
    rank: int
    member_ids: list[int]
    members: list[MemberOut]
    cost: int
    budget_cap: Optional[float]
    within_budget: bool
    score: int
    coverage: list[str]
    missing_skills: list[str]
    optimal: bool
    explanation: list[str]


class SkillReport(BaseModel):
    skill: str
    required_level: int
    qualified_people: int
    available_people: int
    qualified_employee_names: list[str]
    available_employee_names: list[str]


class Suggestion(BaseModel):
    type: str   # delay_start | reduce_hours | raise_budget | contractor
    message: str
    offset_weeks: Optional[int] = None
    new_start: Optional[date] = None
    new_end: Optional[date] = None
    hours_per_week: Optional[float] = None
    budget_cap: Optional[float] = None
    contractor_skills: Optional[list[str]] = None
    contractor_count: Optional[int] = None


class Infeasibility(BaseModel):
    reasons: list[str]
    missing_skill_report: list[SkillReport]
    available_eligible_people: int
    headcount_shortfall: int
    nearest_team: Optional[TeamOut] = None
    nearest_violations: dict = Field(default_factory=dict)
    suggestions: list[Suggestion]


class RecommendResponse(BaseModel):
    status: str   # feasible | infeasible
    teams: list[TeamOut]
    infeasibility: Optional[Infeasibility] = None
    solve_ms: float
    solver: str = "cp-sat"
