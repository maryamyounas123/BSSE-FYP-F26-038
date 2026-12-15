# C3 Team Optimiser — Core algorithm batch (2026-11-28)

## Included in this batch
- Replaced the greedy “pick one member at a time” builder with deterministic whole-team combination search.
- Uses exhaustive combinations for small evaluation fixtures (up to 24 eligible candidates and headcount 6); uses a bounded 1,500-state beam for larger workspaces to keep request cost bounded.
- Only recommends people who have positive free hours in every week of the delivery window.
- Preserves per-person skill-level explanations and adds a structured feasibility response: available headcount, headcount shortfall, and skills for which no available qualified employee exists.
- Results page now explains why no team can be returned, rather than assuming only that the workspace has too few employees.
- Server validation now requires at least one skill, a positive optional budget, valid date ordering, and a delivery start that is today or later.

## Important scope limits — not complete C3 sign-off
The existing database does not contain employee hourly cost/rate, per-skill required weekly hours, must-include/avoid member constraints, or stored recommendation snapshots. This batch does **not** pretend to enforce budget or those missing constraints. The current budget field remains stored but is not used to rank/filter teams. The existing assign endpoint still records team membership only; it does not create week-by-week `allocations` rows. These need a separately designed migration and integration with the C1 allocation booking transaction.

The required OR-Tools CP-SAT solver, brute-force optimality comparison, 300-employee <2-second benchmark, PM blind evaluation, and deterministic repeat-run report are also not claimed as passed by this batch. The bounded TypeScript search is a functional improvement over the prior greedy heuristic, not a substitute for the specified solver evaluation.

## Apply
Extract this ZIP into the PortfolioIQ project root and replace matching files. Keep `.env` untouched. No Neon migration is included or executed.
