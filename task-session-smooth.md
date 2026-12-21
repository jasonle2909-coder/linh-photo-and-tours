# task-session-smooth.md — order-20261220-200444 (cap 25 min)

Symptom (Le evidence 2026-12-20 19:03-19:04 PST): after logout → login back on homepage, the
Admin Dashboard/proposal shows "Phiên không hợp lệ" while the header shows logged in; Le:
"why wait, not smooth operation."

## Proven root cause (GSQ diagnosis — do not re-diagnose)
1. `backend/config.js` createClient() uses supabase-js DEFAULT options → `autoRefreshToken: true`.
   supabase-js then refreshes on its OWN timer + on focus/visibility events, WITHOUT respecting
   the app's single-flight lock / cooldown / cross-tab lock (order-20261220-162039 machinery).
   Two refresh owners race on refresh-token ROTATION → one side consumes the rotated refresh
   token → the other gets refresh_token_not_found / 400 → supabase-js clears the session →
   ensureAdminSession returns null → adminSessionOrInvalid renders "Phiên không hợp lệ"
   while the header (from local AUTH.user) still says logged in. Matches Le's Console evidence
   (order-20261220-155835): "refresh_token_not_found", "Session as retrieved from URL expires in 9s".
2. ensureAdminSession (order-20261220-162039) USES the present access_token REGARDLESS of
   expires_at and never pre-refreshes. With autoRefreshToken now OFF, a silently-expired token
   is only recovered via adminQueryRetry (401 → one single-flight refresh → retry once) — fine
   for queries wrapped in adminQueryRetry, but the guard path returns a stale session.
3. Admin login lands on the homepage; only the magic-link ?next=admin flow routes to #/admin
   (applyAuthReturn). Le asked: admin login should land on the Admin page.

## Required edits — index.html ONLY. Do NOT touch backend/config.js or backend/*.
All edits carry the comment marker `// order-20261220-200444` at the edit site.
Preserve ALL existing markers byte-identically (162039, 145642, 134601, 115301, 104743,
180439, 194833, gate-expired-msg, logout-guard). No signOut loops. No tokens logged/printed.

### Edit 1 — disable the competing refresher (sbClient(), ~line 3787)
Create the client with autoRefreshToken OFF, keeping persistSession/detectSessionInUrl default
(magic-link flow must keep working). Use the exposed URL/key from window.LinhSupabase:
```js
function sbClient() {
  if (window.LinhSupabase && typeof window.LinhSupabase.createClient === "function") {
    if (!window.__linhSb) {
      try {
        // order-20261220-200444: single refresh owner — the app's reactive single-flight
        // refresh (162039) is the ONLY refresher; supabase-js autoRefreshToken races it
        // on rotation (refresh_token_not_found -> invalid session while header logged in).
        if (window.supabase && typeof window.supabase.createClient === "function") {
          window.__linhSb = window.supabase.createClient(
            window.LinhSupabase.SUPABASE_URL,
            window.LinhSupabase.SUPABASE_PUBLISHABLE_KEY,
            { auth: { autoRefreshToken: false } }
          );
        } else {
          window.__linhSb = window.LinhSupabase.createClient();
        }
      } catch (e) { return null; }
    }
    return window.__linhSb;
  }
  return null;
}
```
(Adapt to the actual existing code shape; keep the try/catch + null fallback.)

### Edit 2 — expires_at handling in ensureAdminSession (~line 2814)
Keep the 162039 no-pre-refresh behavior for USABLE tokens, but recover a stale/expired token
ONCE before returning it, so the guard path does not hand out a dead token:
- session present + access_token present + expires_at missing OR expires_at > now + 30_000
  → return session unchanged (NO refresh, NO wait — this is the normal smooth path).
- session present + access_token present + expires_at <= now + 30_000 (expired or about to
  expire) → ONE adminSingleFlightRefresh(sb, ...) (cooldown-aware, single-flight, shared),
  then return the refreshed session (or null if refresh failed → existing invalid-session
  message, NO signOut).
- no token → existing single-flight path unchanged.
Do NOT reintroduce a pre-refresh on every guard call (that was the 162039 storm); the refresh
above fires only when the token is actually expired/near-expiry, once, cooldown-aware.

### Edit 3 — admin login lands on Admin page (~line 4067 onAuthStateChange / initAuth)
On SIGNED_IN (not TOKEN_REFRESHED, not INITIAL_SESSION replay storms): after refreshAuthState
resolves the role, if AUTH.role === "admin" AND location.hash does not already start with
"#/admin" AND there is no pending ?next=admin magic-link return (applyAuthReturn handles that
flow — do not duplicate/conflict) → set location.hash = "#/admin" and render() so the Admin
backend loads. Guest logins stay where they are. Do not fire on logout (guard/logging-out
logic from order-20261220-180439 must stay intact).

## Acceptance (harness will prove)
- Valid session → zero refreshSession calls on Dashboard/Quote/proposal load (no wait).
- Near-expiry/expired token → exactly ONE refresh, then data loads; no "Phiên không hợp lệ",
  no cooldown/rate-limit message.
- Tab focus/visibility events → zero refreshes (autoRefreshToken off), no invalid session.
- Admin login → lands on #/admin. Guest login → unchanged. Logout → home + cleared (180439 intact).
- Anon #/admin → gate (regression). All existing markers intact.

## Out of scope
- backend/config.js, Edge Function, Supabase dashboard, secrets. No signOut on session errors.
- No new markers beyond order-20261220-200444.