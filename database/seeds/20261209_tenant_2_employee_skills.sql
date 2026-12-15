-- Ensure each tenant-2 employee has at least one demo-model skill row.
-- Existing employee-skill rows are never overwritten.

BEGIN;

SELECT set_config('app.tenant_id', '2', true);

INSERT INTO public.skills (name)
VALUES
  ('React'),
  ('Node.js'),
  ('QA'),
  ('QA Automation'),
  ('Python'),
  ('UX Design'),
  ('PostgreSQL'),
  ('Cloud Infrastructure')
ON CONFLICT (name) DO NOTHING;

WITH demo_skills(name, position) AS (
  VALUES
    ('React', 1),
    ('Node.js', 2),
    ('QA', 3),
    ('QA Automation', 4),
    ('Python', 5),
    ('UX Design', 6),
    ('PostgreSQL', 7),
    ('Cloud Infrastructure', 8)
),
ranked_employees AS (
  SELECT
    e.id,
    ROW_NUMBER() OVER (ORDER BY e.id) AS position
  FROM public.employees e
  WHERE e.tenant_id = 2
),
demo_rows AS (
  SELECT
    e.id AS employee_id,
    s.id AS skill_id,
    CASE ((e.position - 1) % 3)
      WHEN 0 THEN 'Advanced'
      WHEN 1 THEN 'Intermediate'
      ELSE 'Working'
    END AS level
  FROM ranked_employees e
  JOIN demo_skills model
    ON model.position = ((e.position - 1) % 8) + 1
  JOIN public.skills s
    ON s.name = model.name
)
INSERT INTO public.employee_skills (employee_id, skill_id, level)
SELECT employee_id, skill_id, level
FROM demo_rows
ON CONFLICT (employee_id, skill_id) DO NOTHING;

COMMIT;
