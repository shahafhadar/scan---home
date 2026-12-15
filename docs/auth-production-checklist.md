# Auth hardening — owner checklist

The code and database changes for the OTP hardening work are done and tested.
These remaining items need a person with dashboard access; a tool cannot do
them. Nothing here is required for the existing email/phone sign-in to keep
working on `develop` — they switch the new protections on and prepare release.

## Needed to open the pull requests
- [ ] **GitHub access** — `gh auth login`, or enable the GitHub connector for
  this session, so the local branches can be pushed and the PRs opened.
  Branches: `feat/otp-abuse-protection`, `feat/account-states`,
  `feat/account-recovery`, `feat/auth-observability` (each stacked on the one
  before, except the first).

## Turn on the abuse protections (dev first, then prod)
- [ ] **OTP_PEPPER** in Vercel (Preview and Production), marked *Sensitive*:
  `openssl rand -hex 32`. Optional since 2026-12-09: without it the code
  budget derives its pepper from `SEND_SMS_HOOK_SECRET`, so it is always on.
- [ ] **Cloudflare Turnstile**: create a Turnstile site, then
  - put its **secret** in Supabase → Authentication → Settings → *Enable CAPTCHA* → Turnstile (dev project, and prod at release);
  - put its **site key** in Vercel as `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (Preview, and Production at release);
  - redeploy (the key is inlined at build time).
- [ ] **Supabase Auth settings** (dev and prod): OTP expiry and length, rate
  limits, secure email change, refresh token rotation, and the access token
  hook. The exact values: [`auth-hardening.md`](auth-hardening.md). No tool can
  read these; set them in the dashboard.

## Account-state model
- [ ] Nothing to configure. To suspend/restore an account, run in the Supabase
  SQL editor (service role): `select public.set_account_status('<user-id>', 'suspended');`
  (or `'active'`, `'disabled'`, `'deleted'`). Suspending ends every session at
  once. Every change is recorded in `public.security_events`. Step by step:
  [`processes/account-support.md`](processes/account-support.md).

## End-to-end tests in CI (optional)
- [ ] To run the Playwright E2E job on PRs: set repository **variable**
  `E2E_ENABLED=true`, and **secrets** `E2E_SUPABASE_URL` and
  `E2E_SUPABASE_ANON_KEY` (the dev project's public URL and anon key). Until
  then the job is skipped and never reddens CI.
- [ ] To run the full OTP sign-in specs (not just redirect/render): enable a
  Supabase **test OTP** (a fixed code for a fixed test identifier) so no real
  SMS/e-mail goes out, then set `E2E_TEST_OTP` and fill in the gated specs in
  `e2e/auth.spec.ts`.

## Retention (decide, then schedule)
- [ ] `otp_sends` self-prunes after 2 days. `security_events` grows unbounded —
  decide a retention window and add a scheduled delete (pg_cron or a routine).

## Production release (branch `main`, project `scan-home-prod`) — only with explicit go-ahead
The first launch, every migration, the production variables and Auth settings
included, is one written process: [`processes/launch.md`](processes/launch.md).

## Verify after switching on
- [ ] `GET /api/health` → ok; sign in by e-mail and by phone on the preview.
- [ ] Over-budget: ask for many codes to one number → later requests refused.
- [ ] Suspend a test account → it lands on `/no-access` and sees no data.
- [ ] Export returns data without the device secret; delete requires a recent
  sign-in and then blocks access.
