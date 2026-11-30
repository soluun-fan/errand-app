---
name: release-check
description: Before and after the owner pushes to production — check the live database has every migration the code needs (in the right order), Vercel has every required setting, then confirm the new deploy is live, error-free and the background jobs tick. Use when the owner says "push", "release", "deploy", "ship it", "is it live", or after they say they pushed.
---

# Release check

Production database: Supabase `iwspflbymoixzhpsvdsz`. Vercel: team `team_BWPF65mEpVGAOpYb2N4bzl84`, project `prj_hjnyWOzU1g1I537jqcDnTHy8Bv1O`, live https://errand-app-five.vercel.app. Vercel deploys `main` on every `git push`.

The owner runs `git push` and production `db push` themselves. Claude only reads production. Run `staging-check` first for code changes; this skill is about production being ready for them.

## Before the push

### 1. Migrations — the code must never reach production before its schema

Production once ran 5 migrations behind (2026-11-22). Compare:

- live: Supabase MCP `list_migrations` (project `iwspflbymoixzhpsvdsz`) → versions
- code: `ls supabase/migrations` (versions = filename prefix)
- what will ship: `git diff --name-only origin/main -- supabase/migrations`

Report three lists: **pending** (in code, not live), **unknown** (live, not in code — stop and ask), and whether each pending one was applied to staging (`list_migrations` on `ivaoltwgzxntytqnwkih`). Read each pending migration and flag anything that changes money, deletes or rewrites data, or drops columns — the owner must know before pushing. Order to ship:

```
npx supabase migration list --linked          # same comparison from the CLI
npx supabase db push --remote --dry-run       # what will be applied
npx supabase db push --remote                 # owner runs this, before git push
```

### 2. Vercel settings (names only — never decrypt or print values)

`filter_project_envs` (idOrName project, teamId). Production must have:
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `CRON_SECRET`, `PAYMENT_PROVIDER` (+ `WIRE_SECRET_KEY`, `WIRE_WEBHOOK_SECRET` when it is `wire`), `SMS_PROVIDER` (+ `VERIFY_MN_API_KEY` for `verify-mn`).
Flag: a name the new code reads (`grep -rhoE "process\.env\.[A-Z0-9_]+" src | sort -u`) that Vercel lacks; `CALLS_ENABLED` set without both `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_API_TOKEN`; test-only switches on production (`DEV_SHOW_SMS_CODES`, `UNVERIFIED_HELPERS_TEST_MODE`, `E2E_DEVICE_BYPASS`, `TEST_PHONES`) — ask the owner whether they are still intended. Changed variables only apply after a redeploy.
Locally, `npm run check:deploy` must end with `✓ Ready to deploy`.

### 3. Give the owner the commands, in order

```
npx supabase db push --remote     # only if step 1 found pending migrations
git push                          # Vercel deploys main
```

## After the push

1. `list_deployments` (limit 3): the newest production deploy has the pushed SHA and state `READY`. `ERROR` → read its build logs and report.
2. `web_fetch_vercel_url` on `/` (200, `<title>`) and `/api/health` (200 `{ok:true}`; 503 = scheduler stopped → `npm run scheduler:configure -- --status`).
3. `get_runtime_errors` since the deploy time, and `get_runtime_logs` level error for ~15 min. New error clusters after the deploy → switch to `live-triage`.
4. `npm run check:live` (read-only) — scheduler, tracking, presence, free-plan usage.
5. `list_migrations` again: live now matches `supabase/migrations`.

## Report

One short block the owner can paste: commit + message live, migrations applied (or none), settings OK / missing, health, errors since deploy. If anything failed, say what and the next step; a rollback is the owner's call (Vercel → Deployments → previous → Promote).
