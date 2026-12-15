-- Run after the migration. Every query should return 0 rows (or the counts you expect).

-- 1. Skill levels outside 1..5 or text levels that could not be mapped
SELECT e.name, s.name AS skill, es.level, es.level_num
FROM employee_skills es JOIN employees e ON e.id = es.employee_id JOIN skills s ON s.id = es.skill_id
WHERE es.level_num IS NULL OR es.level_num NOT BETWEEN 1 AND 5;

-- 2. Employees without an hourly rate (cost would be 0, solver would prefer them unfairly)
SELECT id, name, role, hourly_rate FROM employees WHERE hourly_rate IS NULL OR hourly_rate <= 0;

-- 3. Suspicious rates (more than 10x the median) - likely typos
SELECT id, name, hourly_rate FROM employees
WHERE hourly_rate > 10 * (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY hourly_rate) FROM employees WHERE hourly_rate > 0);

-- 4. Employees with no skills at all (can never be recommended)
SELECT e.id, e.name FROM employees e LEFT JOIN employee_skills es ON es.employee_id = e.id WHERE es.employee_id IS NULL;

-- 5. Required levels outside the scale
SELECT * FROM recommendation_skill WHERE required_level_num NOT BETWEEN 1 AND 5;

-- Summary
SELECT count(*) AS employees, min(hourly_rate) AS min_rate, max(hourly_rate) AS max_rate FROM employees;
