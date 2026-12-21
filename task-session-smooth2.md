# task-session-smooth2.md — order-20261220-203440 (cap 20 min)

Le retest evidence 19:33-19:34 PST: collapse menus work; fresh magic-link login lands #/admin
logged in, BUT Booking & requests shows "Too many refresh requests — wait a moment". The 4181303
fix mocked PASS but not real PASS. Root cause (GSQ diagnosis — do not re-diagnose):
- The persisted cooldown keys (sessionStorage `linh-admin-refresh-cooldown-until` + localStorage
  `linh-admin-refresh-cooldown-until-xtab`, order-162039) SURVIVE logout/login. A 429 from an
  earlier session leaves a 60s cooldown + module var `_adminLastRefreshFail="rate-limited-429"`.
- A fresh login then hits that stale cooldown (ensureAdminSession expired/near-expiry path or
  adminQueryRetry refresh) -> adminSingleFlightRefresh returns null "cooldown" -> guard renders
  the 429 wait message (line ~2917) even though the new session's token is fine.

## Required edits — index.html ONLY. Marker `// order-20261220-203440` at each edit site.
Preserve ALL existing markers byte-identically (201101, 200444, 162039, 145642, 134601, 115301,
104743, 180439, gate-expired-msg, logout-guard). No signOut/kickout behavior changes beyond below.

### Edit 1 — fresh SIGNED_IN clears the persisted cooldown + stale failure marker
In the onAuthStateChange SIGNED_IN branch (the order-200444 Edit 3 site, ~line 4100+): on a
FRESH SIGNED_IN (not TOKEN_REFRESHED / INITIAL_SESSION), before the admin-landing logic:
- clear BOTH cooldown keys (sessionStorage + localStorage xtab) and the module cooldown var,
- reset `_adminLastRefreshFail = null` (fresh login = fresh state; the stale 429 marker must
  not render the wait message).
Implement a helper `adminClearCooldown()` near the cooldown helpers (~line 2697-2740; check what
exists — adminSetCooldown etc. — and mirror its storage access; timestamps only, NO token values).
Call it in the SIGNED_IN branch.

### Edit 2 — cooldown never blocks a present-token query
- `adminSingleFlightRefresh(sb, onDone, opts)`: add optional `opts`. When `opts.bypassCooldown`
  is truthy, SKIP the `Date.now() < adminCooldownUntil()` check (keep the single-flight
  `_adminRefreshPromise` sharing and the cross-tab start-marker check).
- ensureAdminSession's expired/near-expiry path (order-200444 Edit 2): call
  `adminSingleFlightRefresh(sb, cb, { bypassCooldown: true })` — a session WITH an access_token
  is a real recovery need; the cooldown must not block it.
- adminQueryRetry's refresh-once path (~line 2804): it fires after a 401 on a query made WITH a
  present token — pass `{ bypassCooldown: true }` there too.
- The no-token path (kickout prevention) keeps honoring the cooldown unchanged.

### Edit 3 — cooldown set only after a REAL 429
In adminSingleFlightRefresh both failure handlers (resolve-with-error and reject): call
`adminSetCooldown(...)` ONLY when `is429` is true. For terminal (refresh_token_not_found /
invalid refresh token) and other failures: do NOT set a cooldown (keep `_adminLastRefreshFail`
markers so the gate-expired-msg / kickout paths still behave). The 429 keeps the 60s cooldown.

## Acceptance (harness will prove — the order's exact proof)
- PERSISTED OLD COOLDOWN (both keys future timestamps) + FRESH SIGNED_IN -> both keys cleared,
  `_adminLastRefreshFail` reset, Dashboard/Booking render with refresh count 0 and NO
  "Too many refresh requests" / "Phiên không hợp lệ" text.
- Expired token + persisted cooldown -> ONE refresh (bypassCooldown) succeeds, data loads, no wait msg.
- Real 429 from refreshSession -> cooldown IS set (60s key present) and the wait message renders
  (legitimate rate-limit case unchanged).
- Normal valid-token login -> zero refreshes, no wait message (4181303 behavior intact).
- Desktop 1366 + mobile 390. All existing markers intact. No signOut loops.

## Out of scope
- backend/*, Edge Function, secrets, auth flow changes beyond the above.