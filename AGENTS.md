# GharJanaHai

- Follow the parent project's discussion-first rule in direct user chats. Delegated implementation tasks from a parent orchestrator thread already carry the user's explicit approval — proceed directly without pausing to re-confirm.
- Use requirement.md for scope and keep public-listing rollout distinct from private tracker coverage.
- Record root causes, architectural and approach lessons, and reusable principles from real mistakes in LEARNING.md. Keep one-off function patches and minor adapter quirks in their implementation history.
- Update data/DESIGN-DECISIONS.md at meaningful product or architecture milestones with concise, concrete decisions only—keep it lean and avoid bloat.
- Team workflow: Codex handles feature and fix implementation; Opus handles testing/QA verification; the orchestrator reviews diffs, applies migrations/deploys, and verifies live. At meaningful feature/fix milestones, Codex also adds a concise entry to `CODEX-EVIDENCE.md` (what changed + verification results; no secrets or personal emails).

## Test-first rules

- Before writing feature code for each slice, write integration tests against the real hosted Supabase dev project and Playwright end-to-end tests for the affected user journeys. Confirm the dev project ref before running tests, and isolate and clean up fixtures per run. Use the requirements, spec and verification matrix. Confirm the tests fail for the expected reason before implementation, then rerun after the fix.
- Exercise real Postgres/PostGIS, Auth, RLS and Storage for the guarantees under test. Never mock the database, RLS or Storage. Paid external APIs may use deterministic fixtures.
- Cover relevant failure, boundary and unauthorized-access cases. Never weaken assertions, skip failing tests or widen tolerances to make a build pass. Correct a genuine test defect with a recorded reason. Get approval before changing the expected behavior.
- Reserve unit tests for tricky pure calculations, such as cost totals, rent multipliers and unknown, included or zero amounts.
- Review the full test diff before completing each slice, including SQL tests outside `tests/`.
- During red and green iterations, run only the current slice’s integration and Playwright tests. Run the full regression suite once after the slice passes and before its checkpoint commit.
- Reuse existing test fixtures and helpers. Keep tests focused on acceptance cases and omit per-slice test READMEs.
