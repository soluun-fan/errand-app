---
name: live-triage
description: Find why something is broken on the live site — read Vercel runtime errors/logs and Supabase logs, match them to the deploy and commit, find the cause in the code, propose a fix. Read-only on production. Use when the owner says something is broken, failing, slow, "doesn't work on the site", reports an error a user saw, or a push alert from Ops → Алдаа.
---

# Live triage (read-only)

Production never changes from this skill: no redeploys, rollbacks, env edits, SQL writes or `db push`. Fixes are made locally, checked with `staging-check`, and the owner pushes.

## IDs (reuse; never probe for them)

- Vercel team **to-go2** `team_BWPF65mEpVGAOpYb2N4bzl84`, project `errand-app` `prj_hjnyWOzU1g1I537jqcDnTHy8Bv1O`. Live URL https://errand-app-five.vercel.app. A 403 scope error → `authorize_team_access` with the team id, give the owner the link.
- Supabase production `iwspflbymoixzhpsvdsz` (Seoul), staging `ivaoltwgzxntytqnwkih` (errand-extra). The Supabase MCP is read-only — keep it that way.

## 1. Pin down the symptom

Who (customer / helper / Ops), which screen or action, roughly when (Ulaanbaatar = UTC+8; tools use UTC). If the owner gave none, start from step 2 over the last 24 h and ask only if nothing shows up.

## 2. Which code is live

`list_deployments` (projectId, teamId, limit 5) → the production deploy's commit SHA and time. If the problem started after a deploy, `git show --stat <sha>` is the first suspect. Local `main` may hold unpushed work — compare against the live SHA, not the working tree.

## 3. Server errors (Vercel)

1. `get_runtime_errors` (since `24h`, or `7d`) → clusters with route, count, first/last seen.
2. `get_runtime_logs` with `level: ["error","warning"]`, a `query` (route, error text) or `requestId` for the individual lines. Use `group_by: "requestPath"` to see which routes fail.
3. Build failures: the deployment's build logs, not runtime logs.

## 4. Database / auth side (Supabase, production)

- `query_logs` on `iwspflbymoixzhpsvdsz` with a ≤24 h window, e.g. `select timestamp, event_message from logs where source = 'postgres_logs' and event_message ilike '%error%' order by timestamp desc limit 50`. Run `select distinct source from logs` first if unsure. Auth/OTP problems: source `auth_logs`; API (PostgREST) failures: `edge_logs` with status ≥ 400.
- `get_advisors` (security, performance) after anything permission-shaped (RLS, `PGRST` codes, 401/403 from the API).
- `PGRST205` / "relation does not exist" → schema drift: compare `list_migrations` with `ls supabase/migrations` (see `release-check`).
- App-level errors are also stored in the `app_errors` table (shown at Ops → Алдаа). `execute_sql` reads are fine; never select phone numbers, names, bank details or chat text — count and group instead.

## 5. Background jobs

Expiries, auto-confirm, refunds, payouts and dispatch waves all run from `/api/cron/tick`. Check: `GET /api/health` (200 = ticking, 503 = stopped) via `web_fetch_vercel_url`, and `npm run check:live` (read-only). Past cause: `CRON_SECRET` missing on Vercel.

## 6. Find the cause

Open the code at the failing route/action, reproduce locally or on staging (`npm run staging:dev`), and write a failing test first when the bug is in the engine, money or a server action (`docs/rules.md` §Tests). Keep the money invariants in mind: integer tögrög, `helperNet + refund + platform == held`, state changes only through `runCommand()` / webhooks.

## 7. Report

Plain language, short:

- **What users see** and since when (UB time), how many times.
- **Cause** — observed (log line, file:line) vs suspected; say which.
- **Fix** — what changed locally, `staging-check` result, and the exact commands for the owner to ship. If the fix needs an env var or a Supabase setting, give the dashboard path and the variable name, never a secret value.
- If money may have moved wrongly (double charge, missing refund, wrong payout), say so first and point to Ops → Төлбөр / `/ops/safety` (freeze switch) — the owner decides.
