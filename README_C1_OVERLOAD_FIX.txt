PortfolioIQ C1 Capacity Engine - Overload Alert Fix

File to replace:
  src/app/api/overloads/route.ts

Changes:
1. Uses the same default thresholds as the other Capacity Alerts / Overload Rules flows:
   warning_threshold = 90, critical_threshold = 120, consecutive_weeks = 1.
2. Includes an employee with booked hours but zero effective capacity (utilization_percentage = null) as overloaded, instead of silently dropping the employee.
3. Applies the configured consecutive_weeks rule to each employee's weekly alert sequence.
4. Preserves the Next.js Cache Components prerender-signal handling with unstable_rethrow(error).

No database migration or data changes are required.

After copying, run:
  npm run build

Then verify as a manager:
  /api/overloads?start_date=<a Monday>&weeks=12
The response should contain the stored rules or the 90/120 default rules. If capacity is zero while booked hours are greater than zero, that week should still appear as severity "critical". A warning alert should appear only after the configured number of consecutive weeks.
