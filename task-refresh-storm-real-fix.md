# Task: refresh-storm-real fix — order-20261220-162039 (URGENT, cap 20 min)

## HARD RULES
- Edit ONLY `index.html`. Touch `backend/config.js` ONLY if disabling supabase autoRefresh is proven necessary (note it in the report).
- Do NOT print/store/log/console-output any token, cookie, JWT, magic-link URL, `access_token` or `refresh_token` VALUE. Booleans and sanitized error categories only.
- Do NOT email Linh / real guests / example.invalid.
- PRESERVE all existing markers byte-identically: `order-20261220-145642`, `order-20261220-134601`, `order-20261220-115301`, `gate-expired-msg`. Do NOT reformat unrelated code.
- Add a NEW marker `order-20261220-162039` on every changed block.
- Do NOT restructure the `#ab-send` 115301 session+role guard; only add the retry wrapper around its queries.
- OpenCode+Strata route; one GPU executor; no silent GSQ fallback.

## Problem (evidence — Le Console 2026-12-20 15:20, after 37f6443 live)
Real session still storms: repeated `session-guard ... refresh_error=ok/cooldown/rate-limited-429`, counts 6/13/15, multiple `POST refresh_token` 429, Admin page "Too many refresh requests", Dashboard cannot load. Mocked counts did not match real.

Root cause: `ensureAdminSession()` PRE-refreshes whenever `adminTokenNearExpiry(s)` is true. A stale magic-link URL session carries a near-past `expires_at`, so every guard call fires `refreshSession()`. The single-flight promise and cooldown are module-level only — lost across rerenders/tabs/reloads — and the cooldown resolves `null`, which BLOCKS the Dashboard instead of using the present token.

## Required design
1. USE the present `access_token` for the Admin query WITHOUT pre-refresh, regardless of `expires_at`. In `ensureAdminSession()` (~2717): if `s && s.access_token`, return `s` immediately. Remove the proactive `adminTokenNearExpiry`-driven refresh. Only when there is NO token at all, attempt one `adminSingleFlightRefresh`.
2. Refresh ONLY on 401/42501 from an actual query, once, single-flight, then retry that query once. Add `adminIsAuthError(err)` (matches code 401 / PGRST301 / 42501, or an expired/invalid-JWT message) and `adminQueryRetry(sb, makeQuery)` that runs `makeQuery()`, and on `adminIsAuthError(res.error)` calls `adminSingleFlightRefresh` then retries `makeQuery()` exactly once.
3. Cooldown must persist across rerenders: mirror the cooldown-until timestamp into `sessionStorage` (a bare timestamp, NO token value) and read it on init; keep the module var for same-page single-flight.
4. During cooldown, if `access_token` is present the guard must return the usable session — do NOT block the Dashboard.
5. `logDiag`: log once per state change (token-present flip, refresh-category flip), not on every `ensureAdminSession()` call.
6. Cross-tab coordination: use a `localStorage` timestamp (or BroadcastChannel) so a refresh started in one tab is visible to others; never store token values.
7. Treat `refresh_token_not_found` / "Invalid Refresh Token" as a TERMINAL re-login (no retry loop) — the gate-expired-msg path already shows the request-a-new-link message.
8. If supabase-js `autoRefreshToken` is proven to compete, disable it (`createClient` auth option) — only if needed.

## Query sites to wrap with adminQueryRetry
- `abLoad` list query (~2947).
- `abWire` row actions: qstatus (~3021), bsave (~3035), guest-referral (~3041), gcanrefer (~3052), ract (~3066).
- Dashboard stats `settle(...)` block (~2846-2853).
- `#ab-send` proposal queries (~3117, ~3127) — keep the 115301 guard intact; wrap only the queries.

## Proof (Playwright, near-expiry fake token)
- Dashboard -> Quote -> proposal: `refreshSession` count 0.
- Force a 401 from a query: exactly 1 refresh + 1 retry.
- Repeated tab clicks / rerenders: 0 extra refreshes.
- 429 cooldown: Dashboard still queries with the present token (or shows a clear wait with countdown), no loop.
- Desktop 1366 + mobile 390 screenshots; 0 console errors.

## Marker
order-20261220-162039