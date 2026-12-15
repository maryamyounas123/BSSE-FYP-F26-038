PortfolioIQ — Employee Directory + Backend Permission Integration Patch

HOW TO APPLY
1. Extract this ZIP directly into the existing PortfolioIQ project root:
   C:\Users\Maryam Younas\Desktop\project_portfolioiq
2. If Windows asks whether to replace files, choose Replace the files in the destination.
3. Do not delete or replace .env. This ZIP does not contain .env.
4. No SQL migration is included or required for this patch. It uses the workspace permissions tables from the migration already run on before-final-hardening.

WHAT THIS PATCH CHANGES
- Adds a shared canonical employee job-title catalogue. Job titles are separate from the seven workspace access roles.
- Derives and validates the department on the server when creating an employee; a mismatched or unknown title/department is rejected.
- Applies people.view / people.manage checks to employee directory GET, employee creation, profile update, and deletion (deletion remains Admin-only).
- Keeps all employee reads/writes scoped by the authenticated tenant; Project Managers remain limited to assigned employees.
- Allows HR & Operations Manager to use the People directory according to its default people permissions.
- Adds /api/me/permissions so the People page shows Add Employee only when the signed-in user has people.manage.
- Prevents cached employee directory responses and keeps the post-create refresh/verification in the People page.
- Employee profile email lookup now recognises any linked workspace role, not only Team Member.

IMPORTANT LIMITATIONS
- This patch updates employee-related APIs and People UI only. It does not yet integrate hasPermission() into every API route in the application.
- The source ZIP provided for inspection contained src/ files, not the complete local project, package manifest, or live database. TypeScript/TSX syntax transpilation passed for the files in this patch, but a full project build and live Neon/runtime test were not possible here.
- Continue using the before-final-hardening branch. Do not apply this patch to production before the combined verification and explicit rollout approval.
