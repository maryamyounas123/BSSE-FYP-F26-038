PORTFOLIOIQ - C1 CAPACITY ENGINE CALCULATION FIX

Files included:
- src/app/api/dashboard/route.ts
- src/app/api/team-recommendations/route.ts

Changes:
1. Dashboard now gets the current-week capacity summary from the shared getCapacitySnapshots() helper. This keeps dashboard totals consistent with the Capacity Forecast, Employee availability and allocation validation logic.
2. Team Recommendations now caps each working-day leave/holiday deduction at weekly_capacity / 5, preventing deductions from exceeding one working day's capacity.
3. Both routes retain unstable_rethrow(error) handling required by the project's Next.js Cache Components setup.

Apply by extracting this ZIP into the project root and replacing the two destination files. No database migration is needed. Then run npm run build.

Manual checks after build:
- Open Dashboard and compare its weekly_capacity, allocated_hours, utilization and overloaded_people to the same week's Capacity Forecast totals.
- Open Team Recommendation for a project and verify candidate availability reflects approved leave and holidays without deducting more than an employee's daily capacity for any single day.
