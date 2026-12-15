PORTFOLIOIQ C1 / OVERLOAD ALERT THRESHOLD SYNC

Files included:
- src/lib/capacity-alerts.ts
- src/app/capacity/alerts/page.tsx

What changed:
- Capacity Alerts now receives the saved tenant overload rule from the existing API response.
- Alert percentage colours use the saved warning and critical thresholds instead of hardcoded 90/120 values.
- At-risk and critical KPI descriptions reflect the saved rules.
- The fixed >100% definition of an overloaded employee remains unchanged.
- No database migration, seed data, or new dependency is required.

Install:
Extract this ZIP into the project root and replace the two included files.

Verify copy in CMD:
findstr /n "rule: resolutionData.rule" src\lib\capacity-alerts.ts
findstr /n "rule.warning_threshold" src\app\capacity\alerts\page.tsx
findstr /n "rule.critical_threshold" src\app\capacity\alerts\page.tsx

Then run:
npm run build
