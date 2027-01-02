# AGENTS.md

## Repo shape

- Two independent npm packages, **no root package.json / no workspaces**: `backend/` and `frontend/`. Run every npm command from inside those directories.
- **Backend** — Express 5 + TypeScript ESM (`"type": "module"`), Drizzle ORM + Postgres. Entry: `src/index.ts` (listens on `:3000`) → `src/server.ts`, which mounts all routes (`/api/*`, `/auth/*`) and the central error handler. Layers: `routes/ → middlewares/ → services/ → repository/ → db/`.
- **Frontend** — React 19 + Vite 7, **plain JS/JSX: no TypeScript and no typecheck script** (the `frontend/README.md` TypeScript notes are stock Vite-template boilerplate). Entry `src/main.jsx` → `src/app/App.jsx` → `src/app/router.jsx`; route guards are centralized in `src/app/guards/RequireRole.jsx`. Tailwind 3. Server state lives behind `features/<feature>/api/` (`*.api.js` + `queries.js` + `mutations.js`); shared plumbing is `lib/env.js`, `lib/api.js`, `lib/queryKeys.js`, `lib/queryClient.js`. Pages/components never call `fetch` or read `VITE_BACKEND_HOST` directly.
- `README.md` is truncated mid-"Getting Started" — it contains no run/test instructions. Trust package.json/scripts over docs.
- **Active frontend refactor**: `docs/frontend-refactor-plan.md` (status: active, phases 0–5), derived from `docs/frontend-architecture.md`. Rules: `npm run lint` + `npm run build` green at the end of every phase; one phase per PR; never combine a folder move with a logic change; no behavior changes in Phases 1–3; non-goals: no TypeScript, no Redux/Zustand, no router rewrite. Don't kick off uncoordinated refactors — follow this plan or ask. Progress: **Phase 0 merged as PR #27** (2026-10-15 — smoke checklist `docs/smoke-checklist.md` executed & signed off, Vitest added); **Phase 1 merged as PR #28** (2026-10-23 — env/client/fonts/UI primitives); **Phase 2 data-layer implementation complete** (2026-10-24); **Phase 3 structure implementation complete** on `refactor/phase-3-structure` (2026-10-31 — lint/build/test pass; full manual smoke re-run still pending because the local backend/API was not running). Phase 3 is not yet merged. (Historical: the earlier `refactor/phase-1` PR #26 was a _visual_ restyle, not plan-Phase 1.)
- **`implementation-steps.md` (repo root) is a throwaway scratch file** for writing disposable implementation-phase plans (currently: the FileViewer zoom feature plan). Don't treat its contents as durable docs or as a source of truth — overwrite it freely for the next feature that needs phased steps. (Historical: it once held the admin panel plan — backend contract + phased execution; that content is gone. The admin delivery rule was one commit per phase, gates green at each STOP, a single PR once end-to-end — unlike the refactor plan's one-phase-per-PR rule.) Frontend scaffold for the admin panel exists in `frontend/src/features/admin/`; the temporary mock layer was removed in Phase 4 after the live `/admin` cutover.
- Stale docs (don't trust): `docs/past-changes/frontend-refactor-notes.md` is a copy of an older AGENTS.md (flat `pages/`/`components/` layout, `reference.jsx`). `backend/TEST_RUN_TROUBLESHOOTING.md` describes a Jest config problem that has since been fixed.

## Commands

Backend (`backend/`):

- `npm run dev` — dev server on `:3000` (`tsx watch`). This is the only way to run it: `npm run build` is `tsc` with `noEmit: true` (`outDir` commented out), so it emits nothing and `npm start` (`node dist/index.js`) can never work.
- `npx tsc --noEmit` — typecheck. There is **no backend lint/format script** and no backend ESLint config.
- `npm test` (= `npm run test:unit`) — unit suite, no DB needed.
- `npm run test:int` — integration suite (prereqs below).
- Filter tests: `npm test -- --testPathPatterns <regex>`. Jest 30 renamed the flag — the singular `--testPathPattern` fails with "Option was replaced".

Frontend (`frontend/`):

- `npm run dev` (Vite, default `:5173`), `npm run lint`, `npm run build`, `npm run preview`, `npm test` (Vitest; suites live in `frontend/src/tests/*.test.jsx` — small by design, a refactor safety net, not coverage). Verification for any frontend change: `npm run lint` + `npm run build` + `npm test`.

Prettier config sits at the repo root (`.prettierrc`: semi, tabWidth 2); no format script exists.

## Environment / services

- Backend reads `backend/.env` (dotenv, at import). **Hard-required at import time** (`src/db/db.ts`): `DATABASE_URL`, `JWT_SECRET`, `REFRESH_TOKEN_SECRET`. Also used: `AI_API_KEY` (chat-completions AI — the OpenAI-compatible client lives in `src/lib/aiClient.ts`; env is read at call time so *importing* it (e.g. in unit tests) needs no key; `index.ts` calls `assertAiConfigured()` at boot so the server still fails fast if it's missing; switch providers via `AI_BASE_URL`/`AI_MODEL` — defaults stay on Groq `https://api.groq.com/openai/v1` + `openai/gpt-oss-120b`, plus optional `AI_TIMEOUT_MS`), `CORS_ORIGIN` (defaults to `http://localhost:5173`).
- **Embeddings** are centralized in `src/lib/embedText.ts` — the only module that knows the provider (transport: global `fetch`; the `ollama` npm package was removed). Switch with `EMBEDDING_PROVIDER` (`ollama` default, local dev | `jina`, production) plus `EMBEDDING_MODEL`/`OLLAMA_HOST` (ollama) or `JINA_API_KEY` + `JINA_EMBED_MODEL` (required when provider=jina), `JINA_BASE_URL`, `EMBEDDING_TIMEOUT_MS` (plain integer ms). `index.ts` calls `assertEmbeddingConfigured()` at boot so a bad config fails fast (mirrors `assertAiConfigured()`). **Never flip providers on a populated DB** — both are 1024-dim, so mixed vectors fail silently (garbage retrieval, no error); full checklist in `docs/embedding-deployment.md`.
- **Redis rate limiting is bypassed outside production** (`NODE_ENV=development` or `test`): `src/lib/redis.ts` only creates a client when `NODE_ENV=production` (no client → no `REDIS_URL` needed), and both limiter middlewares also `next()` early when `NODE_ENV` is `development`/`test` or `redis` is undefined. **Only production requires `REDIS_URL`.** `server.ts` currently leaves `ipRateLimiter` unmounted; `userBasedRateLimiter` is used on most routes.
- Migrations: **no committed migration files** — `/backend/src/db/migration/` is gitignored. `npm run db:migrate` = `drizzle-kit push` (schema push is the source of truth; `npm run db:generate` writes SQL files locally).
- Fresh clone: `backend/.env`, `backend/.env.test`, and `frontend/.env` are all gitignored — copy the tracked `.env.example` files. `frontend/.env` needs `VITE_BACKEND_HOST=http://localhost:3000`; it is read only in `src/lib/env.js` (Phase 1).

## Testing quirks

- Configs: `jest.config.js` → re-exports `jest.config.unit.js` (default run = unit). `jest.config.integration.js` adds `globalSetup`/`globalTeardown`/`loadEnv`. Base is ESM + ts-jest, so jest must run via `node --experimental-vm-modules ...` — the npm scripts already do this; don't hand-roll jest commands.
- Layout: unit tests `src/tests/unit/*.unit.test.ts`, integration `src/tests/integration/*.int.test.ts`.
- Unit suite is pure (10 suites / 71 tests) — needs no DB, Redis, or API keys (the `embedText` suite stubs `fetch`).
- Integration prerequisites: a pgvector Postgres reachable via **`backend/.env.test` → `DATABASE_URL`** (filled 2026-11-17 with an owner-confirmed **disposable** Neon DB — `globalSetup` pushes schema and truncates every table, so never point it at real data). No Redis needed. `globalSetup.ts` itself runs `npx drizzle-kit push`, truncates every table, and seeds:
  - `teacher@test.com` / `TeacherPass1!`
  - `student@test.com` / `StudentPass1!`
  - `student2@test.com` / `Student2Pass2!`
- Since the isVerified guard (2026-11-21), `verifyTeacher` 403s unverified teachers with `{ message: "Awaiting verification" }` — the seeded `teacher@test.com` and `dashboard.int.test`'s own teachers are seeded `is_verified: true`, and `admin.int.test.ts` seeds its own pending (unverified, active) teacher for the `verified=false` list test. Keep new teacher fixtures explicit about `is_verified`.
- **Test DB needs the `vector` extension before schema push** — `globalSetup` now runs `CREATE EXTENSION IF NOT EXISTS vector` *before* `drizzle-kit push` (same order as CI), so a fresh pgvector-less DB is handled automatically. If you run `drizzle-kit push` manually yourself, create the extension first or the `document_chunks_db.vector` column fails.
- Shared helpers (`loginAs`, `authHeader`, `*_CREDS`, `generateShareToken`) live in `src/tests/integration/setup/testHelpers.ts`.
- Frontend vitest: `lib-env.test.jsx` imports `main.jsx` (the whole app tree) inside the default 5s timeout — adding a **new** test file that imports `AppRoutes` pushes it over the limit under parallel load (seen 2026-11-21: suite went red with a `lib-env` timeout, green again once the tests were folded into `app-teacher-routes.test.jsx`). Consolidate AppRoutes-based tests into existing files instead of adding new ones.

## CI

- Only workflow: `.github/workflows/ci.yml` (display name `CI`, on PRs). Three jobs run in parallel: **`frontend-lint`** (`npm run lint` in `frontend/` — eslint only, no typecheck: the frontend is plain JS/JSX), **`unit`** (`npm test`, no DB/env needed), and **`test`** (installs backend deps, enables pgvector, `drizzle-kit push`, then `npm run test:int` against a local pgvector container; its job env supplies `DATABASE_URL`/secrets/`FILESTRG_*` dummies since `.env.test` doesn't exist in CI). All test steps genuinely run as of 2026-12-08 (the old `if: false` was removed) — but CI hasn't been observed green on a real PR yet, so confirm on the first PR after this change.
- `CODEOWNERS`: everything → `@SodaBeats`.

## Conventions (frontend styling)

- Colors: single source of truth is `src/theme/colors.js`; `tailwind.config.js` exposes tokens as Tailwind utilities (`bg-surface`, `text-ink`, `border-muted/20`), emits `:root` vars (`var(--surface)`, `rgb(var(--accent-rgb) / 0.4)` via `--*-rgb` channels), and `colors.*` for inline styles — **never raw hex outside `colors.js`** (status colors are the exception: Tailwind defaults like `red-400`/`green-600`/`amber-500`).
- Palette facts: **13 tokens**, despite the header comment still saying "flat 5-token palette" — trust the object. `accent` is brand **red** (`#A01412`); solid primary buttons are `accept` green (`bg-accept hover:bg-green-600`).
- Design: no gradients, no box-shadows (the single `box-shadow` is a focus ring); radius tops out at `rounded-lg` (cards) / `rounded-md` (buttons, inputs), `rounded-full` only for true circles.
- Fonts: one Google Fonts `@import` in `src/styles/index.css`; families are Tailwind tokens (`font-display` = Baloo 2, `font-displayAlt` = Space Grotesk, `font-body` = Inter). Don't add inline font imports.

## Known Gotchas (read before touching these areas)

- TanStack Query: `cacheTime` is dead — it's `gcTime` now. Defaults live in `src/lib/queryClient.js` (`staleTime` 5 min, `refetchOnWindowFocus: false`, `retry: 1`); don't re-add per-call `staleTime`/`refetchOnWindowFocus` overrides. Keys live in `src/lib/queryKeys.js` — prefix invalidation (`quizKeys.all`, `quizKeys.lists`) is what keeps the quiz maker and quizzes page in sync. Avoid `staleTime: Infinity`-style settings that can permanently cache a bad transient state.
- Drizzle: `pgTable`'s third argument must be an **array**, not an object (see `quiz_access_db` in `src/db/schema.js`); `primaryKey()` requires a `name` property.
- SQL: plain INNER JOINs silently drop zero-attempt records — use LEFT JOIN where absence is meaningful (see `QuizAttemptsRepository`).
- Backend: `db.ts` has a `pool.on('error')` listener to survive Neon idle-connection errors — keep it if you touch pools.

## Baseline at HEAD (re-verified 2027-01-02)

- Backend: `npx tsc --noEmit` ✓, `npm test` ✓ (**13 suites / 143 tests**), and `npm run test:int` ✓ (**12 suites / 192 tests, exit 0** — re-verified 2027-01-02 on the student-dashboard feature branch (`feat/student-dashboard`, Phase 4 full verification); previous 2026-12-21 baseline was 9 suites / 128 tests and 2026-12-08 was 8 suites / 116 tests — the growth since also absorbs suites merged after 2026-12-21, e.g. manual grading). Note: the first `test:int` attempt on 2026-12-21 failed in `globalSetup` with `password authentication failed for user 'neondb_owner'` — stale `.env.test` credentials, fixed by the owner before the suite could run; the integration suite runs against the disposable Neon test database from `backend/.env.test` and resets it through `globalSetup`/`globalTeardown`. Expected logged errors for invalid credentials, suspended accounts, invalid AI URLs, and unavailable reasoning/summary services do not indicate failing tests.
- Frontend: `npm run lint` ✓, `npm run build` ✓, and `npm test` ✓ (**40 files / 322 tests** — re-verified 2027-01-02 on the student-dashboard feature branch, which added `student-dashboard-page.test.jsx` (16 tests); remaining growth absorbs suites merged since the 2026-12-21 baseline of 37 files / 245 tests). History: on 2026-12-12 the suite was RED at HEAD with 53 failures, traced to (a) PR #79 (`feature-theme-toggle`, merged 2026-12-08) adding `ThemeToggle` to `TeacherTopbar`/`StudentTopbar`/`AdminSidebar` without a `ThemeProvider` in test renders — fixed by wrapping the six affected suites' render helpers in `ThemeProvider`; (b) stale className assertions after style commits — **deleted per owner decision: color/styling tests are disposable** (`ui-spinner` tone/default cases + `appends className`, and the `text-amber-300` "Skipped" assertion in `exam-attempts-detail`; `6852497 style: use inkondark color for answered text` had changed the color the test asserted); (c) `lib-env`'s 5s timeout mounting the whole app tree — given an explicit 15s per-test timeout. If similar color-only test failures appear, delete the assertion rather than chasing the palette. Vitest gotcha for new tests: RTL's `findBy` hangs under `vi.useFakeTimers()` — advance timers explicitly with `vi.advanceTimersByTimeAsync` + `act` and assert with `getBy` (seen 2026-12-21 in `results-page.test.jsx`). The 500 kB chunk warning is informational; there is no build failure.
- If any of these fail before you change something, that's new information — update this section.
