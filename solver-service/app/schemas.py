
"""Request / response models for the staffing solver service."""
from __future__ import annotations

from datetime import date
from typing import Optional

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)


class SkillMetaIn(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    years: Optional[float] = Field(None, ge=0)
    certified: Optional[bool] = None
    projects: Optional[int] = Field(None, ge=0)


class EmployeeIn(BaseModel):
    model_config = ConfigDict(
        allow_inf_nan=False,
        str_strip_whitespace=True,
    )

    id: int = Field(..., gt=0)
    name: str = Field(..., min_length=1, max_length=200)
    role: Optional[str] = Field(None, max_length=100)
    hourly_rate: float = Field(0, ge=0, le=100000)
    weekly_capacity: float = Field(40, gt=0, le=168)
    # Free hours per week over the whole horizon (delivery window + delay buffer).
    free_hours: list[float] = Field(default_factory=list, max_length=300)
    # Skill name -> level 1..5.
    skills: dict[str, int] = Field(default_factory=dict, max_length=100)
    performance_rating: Optional[float] = Field(None, ge=1, le=5)
    skill_meta: dict[str, SkillMetaIn] = Field(
        default_factory=dict,
        max_length=100,
    )

    @field_validator("free_hours")
    @classmethod
    def validate_free_hours(cls, values: list[float]) -> list[float]:
        if any(not 0 <= value <= 168 for value in values):
            raise ValueError("free_hours values must be between 0 and 168")
        return values

    @field_validator("skills")
    @classmethod
    def validate_skills(cls, values: dict[str, int]) -> dict[str, int]:
        normalized: dict[str, int] = {}

        for name, level in values.items():
            clean_name = name.strip()

            if not clean_name or len(clean_name) > 100:
                raise ValueError("skill names must contain 1 to 100 characters")

            key = clean_name.casefold()

            if key in normalized:
                raise ValueError("duplicate employee skill names are not allowed")

            if not 1 <= level <= 5:
                raise ValueError("employee skill levels must be between 1 and 5")

            normalized[key] = level

        return values

    @field_validator("skill_meta")
    @classmethod
    def validate_skill_meta(
        cls,
        values: dict[str, SkillMetaIn],
    ) -> dict[str, SkillMetaIn]:
        normalized: dict[str, SkillMetaIn] = {}
        for name, meta in values.items():
            clean_name = name.strip()
            key = clean_name.casefold()
            if not clean_name or len(clean_name) > 100:
                raise ValueError("skill metadata names must contain 1 to 100 characters")
            if key in normalized:
                raise ValueError("duplicate skill metadata names are not allowed")
            normalized[key] = meta
        return normalized


class SkillReq(BaseModel):
    model_config = ConfigDict(
        allow_inf_nan=False,
        str_strip_whitespace=True,
    )

    name: str = Field(..., min_length=1, max_length=100)
    required_level: int = Field(1, ge=1, le=5)


class RecommendRequest(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    employees: list[EmployeeIn] = Field(..., max_length=500)
    skills: list[SkillReq] = Field(..., max_length=100)
    headcount: int = Field(..., ge=1, le=50)
    exact_headcount: bool = True
    budget_cap: Optional[float] = Field(None, ge=0, le=1_000_000_000_000)
    min_level: int = Field(1, ge=1, le=5)
    must_include: list[int] = Field(default_factory=list, max_length=50)
    avoid: list[int] = Field(default_factory=list, max_length=500)
    hours_per_week: Optional[float] = Field(None, gt=0, le=80)
    delivery_start: date
    delivery_end: date
    weeks: Optional[int] = Field(None, ge=1, le=274)
    top_k: int = Field(3, ge=1, le=10)
    time_limit_s: float = Field(1.5, gt=0, le=30)
    max_delay_weeks: int = Field(12, ge=0, le=26)

    @model_validator(mode="after")
    def validate_request(self):
        if self.delivery_end < self.delivery_start:
            raise ValueError("delivery_end cannot be before delivery_start")

        employee_ids = [employee.id for employee in self.employees]

        if len(employee_ids) != len(set(employee_ids)):
            raise ValueError("duplicate employee IDs are not allowed")

        skill_names = [skill.name.casefold() for skill in self.skills]

        if len(skill_names) != len(set(skill_names)):
            raise ValueError("duplicate required skill names are not allowed")

        if len(self.must_include) != len(set(self.must_include)):
            raise ValueError("duplicate must_include employee IDs are not allowed")

        if len(self.avoid) != len(set(self.avoid)):
            raise ValueError("duplicate avoid employee IDs are not allowed")

        if set(self.must_include).intersection(self.avoid):
            raise ValueError("must_include and avoid cannot contain the same employee")

        if len(self.must_include) > self.headcount:
            raise ValueError("must_include cannot exceed requested headcount")

        known_employee_ids = set(employee_ids)
        unknown_required = set(self.must_include) - known_employee_ids

        if unknown_required:
            raise ValueError("must_include contains an unknown employee ID")

        if self.budget_cap is not None:
            invalid_rate_ids = [
                employee.id
                for employee in self.employees
                if employee.hourly_rate <= 0
            ]

            if invalid_rate_ids:
                raise ValueError(
                    "all employees must have a positive hourly rate when a budget cap is used"
                )

        if self.weeks is None:
            self.weeks = max(
                1,
                -(
                    -((self.delivery_end - self.delivery_start).days + 1)
                    // 7
                ),
            )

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
    type: str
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
    status: str
    teams: list[TeamOut]
    infeasibility: Optional[Infeasibility] = None
    solve_ms: float
    solver: str = "cp-sat"
