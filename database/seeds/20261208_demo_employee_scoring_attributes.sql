-- OPTIONAL demo-only values for existing employees.
-- Only fills defaults/missing values; do not run against production data.

BEGIN;

UPDATE public.employees
SET performance_rating =
  (3.2 + ((id % 18)::numeric / 10))::numeric(2,1)
WHERE performance_rating IS NULL;

WITH skill_levels AS (
  SELECT
    es.employee_id,
    es.skill_id,
    CASE COALESCE(
      es.level_num,
      CASE LOWER(TRIM(COALESCE(es.level, '')))
        WHEN 'junior' THEN 1
        WHEN 'beginner' THEN 1
        WHEN '2' THEN 2
        WHEN 'mid' THEN 3
        WHEN 'intermediate' THEN 3
        WHEN 'senior' THEN 4
        WHEN 'advanced' THEN 5
        WHEN 'expert' THEN 5
        WHEN 'lead' THEN 5
        WHEN '1' THEN 1
        WHEN '3' THEN 3
        WHEN '4' THEN 4
        WHEN '5' THEN 5
        ELSE 1
      END
    )
      WHEN 1 THEN 1
      WHEN 2 THEN 2
      WHEN 3 THEN 3
      WHEN 4 THEN 4
      ELSE 5
    END AS rank
  FROM public.employee_skills es
)
UPDATE public.employee_skills es
SET years_experience = LEAST(
      8,
      CASE sl.rank
        WHEN 1 THEN 0.5
        WHEN 2 THEN 1.5
        WHEN 3 THEN 2.5
        WHEN 4 THEN 4
        ELSE 5.5
      END + (((es.employee_id + es.skill_id) % 7) * 0.25)
    ),
    projects_done = LEAST(
      10,
      CASE sl.rank
        WHEN 1 THEN 1
        WHEN 2 THEN 2
        WHEN 3 THEN 4
        WHEN 4 THEN 6
        ELSE 8
      END + ((es.employee_id + es.skill_id) % 4)
    ),
    certified = sl.rank >= 3 AND ((es.employee_id + es.skill_id) % 3 = 0)
FROM skill_levels sl
WHERE sl.employee_id = es.employee_id
  AND sl.skill_id = es.skill_id
  AND es.years_experience = 0
  AND es.projects_done = 0
  AND es.certified = FALSE;

COMMIT;
