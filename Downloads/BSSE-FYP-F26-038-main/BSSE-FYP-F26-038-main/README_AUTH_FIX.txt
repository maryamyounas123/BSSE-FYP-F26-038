PORTFOLIOIQ AUTH PRERENDER REPAIR

This patch corrects the Next.js 16 Cache Components prerender bailout handling.
It restores authenticated API route.ts files from the supplied latest source archive,
then adds unstable_rethrow(error) at the start of catch blocks in routes that call getAuthUser().
It also includes the three API route files introduced by the 2026-11-21 backend patch.

HOW TO APPLY
1. Stop the dev server in VS Code terminal with Ctrl+C.
2. Extract this ZIP directly into: C:\Users\Maryam Younas\Desktop\project_portfolioiq
3. When Windows asks, replace the destination files. Only listed API route.ts files are replaced.
4. Run: npm run build

Do not run database SQL for this fix.
