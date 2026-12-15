PORTFOLIOIQ — CONSOLIDATED C1 CAPACITY / HOURS / OVERLOAD PATCH

This patch is designed to merge into the existing project root:
C:\Users\Maryam Younas\Desktop\project_portfolioiq

FILES INCLUDED
1) src/app/api/plan-actual/route.ts
   - Fixes the lower date boundary so all rows from the first displayed Monday are counted.
   - Supports Last 12 weeks and Last 24 weeks.
   - Keeps approved weekly time entries as the only actual-hours source.
   - Returns range metadata and the actual-hours basis.

2) src/app/projects/cost/page.tsx
   - Adds a 12/24-week history selector to Plan vs Actual.
   - Reloads the selected range and presents a loading/empty state.

3) src/app/api/allocations/[id]/route.ts
   - Existing new-booking endpoint already locks employee rows in a DB transaction.
   - This patch makes editing/reassigning an allocation lock both old and new employee rows in stable ID order.
   - Deletion is also serialized against bookings for that employee.
   - Uses PostgreSQL row locks as the cross-process protection; the in-memory mutex is only an additional same-process guard.

4) src/app/api/overloads/route.ts + src/lib/capacity-alerts.ts
   - Uses server-calculated overload weeks as the authoritative filter for the Alerts screen.
   - The client still enriches the server-qualified weeks with project names and allocated hours.
   - Uses tenant-configured thresholds and consecutive-week rules.

5) src/app/capacity/alerts/page.tsx
   - Keeps alert labels and visual thresholds tied to the configured rules.

6) src/app/time-entries/page.tsx
   - Clarifies that only manager-approved actual hours flow into Plan vs Actual.
   - Shows a success message after approval/rejection.

7) src/app/api/leaves/[id]/route.ts
   - A manager's leave approval/rejection is no longer blocked if the linked Team Member login has since been deactivated.
   - Notification is sent when an active linked account exists; the leave decision and capacity update still complete otherwise.

DATABASE / MIGRATION
- No new SQL migration is required for this patch.
- It uses the existing weekly_time_entries, leaves, capacity_alert_resolutions and overload_rules tables.

IMPORTANT EXISTING IMPLEMENTATION (NOT REBUILT)
- Weekly time entry submission and manager approval APIs already exist.
- Plan vs Actual already reads approved weekly_time_entries only; this patch fixes range accuracy and adds 12/24 selection.
- Capacity forecast already supports 12 and 24 weeks via /api/capacity and the Availability page.
- New allocations already use a transaction and SELECT ... FOR UPDATE on the employee row; this patch extends the same lock discipline to edit/reassign/delete.
- Leave request creation is available to Team Member users whose users.employee_id is linked to an employee profile. Manager approval/rejection is already implemented.
- Sustained overload calculation and alert resolution use /api/overloads and capacity_alert_resolutions. This patch connects the Alerts screen to the server calculation as the authoritative source.

C2 DEPENDENCY FOR EMPLOYEE SELF-SERVICE LEAVE
A Team Member login must be linked to the employee profile. The existing Users & Roles > Create account flow supports Role = Team Member and selecting the matching Employee Profile. This is a C2 identity/profile link, not a C1 capacity calculation change. No new account should be created if that employee already has a linked account.

AFTER MERGING
1) Run: npm run build
2) Run: npm run dev
3) Do one consolidated verification pass:
   - Weekly Hours Entry: submit hours as a linked Team Member or manager, approve as manager, then open Projects > Cost > Plan vs Actual and confirm approved actual hours appear.
   - Availability: switch between Next 12 weeks and Next 24 weeks; each should load its selected horizon.
   - Capacity Alerts: confirm the page loads alerts from the configured server rules; resolving and reopening an alert should persist.
   - Leave: a linked Team Member submits a request; a manager approves/rejects it; approved leave reduces effective capacity.
   - Allocation editing/reassignment: existing save path performs DB employee-row locking and capacity recheck.

The code has been syntax-transpiled in this patch environment. The final production build must still be run in the user's local project because its package files and active Neon environment are local.
