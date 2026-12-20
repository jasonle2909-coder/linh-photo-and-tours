# task-session-root-cause.md — order-20261220-134601

Target file: `index.html` (repo root). Branch `main`. Add the marker comment
`order-20261220-134601` at each changed site.

## HARD RULES (do not violate)
- Do NOT print, store, log, or console-output any token, cookie, JWT, magic-link URL,
  `access_token`, or `refresh_token` VALUE. Booleans and sanitized error categories only.
- Do NOT send any email. No test email to real guests.
- Do NOT reformat, delete, or reorder unrelated code. Change only the sites listed below.
- Do NOT call `signOut` on any guard-abort path. Abort = show the re-login message only.
- Do NOT change the `#ab-send` proposal guard (commit 667d13a) — leave it byte-identical.

## Evidence (already diagnosed — do NOT re-diagnose SQL / cache / grants)
- `ensureAdminSession()` (~line 2674) returns the session only when it has `access_token`;
  otherwise it tries `refreshSession()`; otherwise returns `null`.
- The proposal submit `#ab-send` (~3023) ALREADY guards with `ensureAdminSession()`. Keep it.
- PROVEN BUG: admin tab queries and row actions do NOT guard. A demoted session falls back
  to the anon apikey -> `[42501] permission denied`. Sites:
  - `abLoad` ~2877: `sb.from(def[3]).select("*")...` (tab data query, renders into `#ab-body`).
  - `abWire` actions: qstatus `quote_requests.update` (~2948), bsave `bookings.update` (~2959),
    guest-referral `profiles.update` (~2964), gcanrefer `profiles.update` (~2972),
    ract `referrals`/`refund_requests.update` (~2983).

## Fix 1 — guard every admin tab query + row action (symptom: Quote requests 42501)
Add a small helper next to `ensureAdminSession`:
```
// order-20261220-134601: guard every admin query so a demoted session never falls back
// to the anon apikey (42501). Invalid session -> re-login message, no query, NO signOut.
function adminSessionOrInvalid(renderInvalid) {
  return ensureAdminSession().then(function (session) {
    if (!session) { renderInvalid(); return null; }
    return session;
  });
}
```
Then wrap each site so the query/mutation runs ONLY when the session is valid:
- In `abLoad` (~2877), before the `sb.from(def[3]).select(...)` query:
  `adminSessionOrInvalid(function () { body.innerHTML = '<p class="dim">' + esc(al("Phiên không hợp lệ — vui lòng đăng nhập lại.", "Session invalid — please log in again.")) + "</p>"; }).then(function (session) { if (!session) return; <existing select + .then unchanged> });`
- In each `abWire` action handler, wrap the `.update(...)` mutation:
  `adminSessionOrInvalid(function () { msg(al("Phiên không hợp lệ — vui lòng đăng nhập lại.", "Session invalid — please log in again.")); }).then(function (session) { if (!session) return; <existing update + .then unchanged> });`
  Do not change the success/error rendering inside.

## Fix 2 — logout reliably clears the header (symptom: Log out did not clear header)
In `renderAuth` (~3785-3787) the logout button currently does
`sb.auth.signOut().then(function () { renderAuth(); })` — if `signOut` rejects (already-invalid
session) the header is never re-rendered. Reset `AUTH` and re-render on BOTH resolve and reject:
```
lo.addEventListener("click", function () {
  // order-20261220-134601: clear the header even when signOut rejects on a dead session.
  var clear = function () { AUTH.user = null; AUTH.role = null; renderAuth(); };
  sb.auth.signOut().then(clear, clear);
});
```
Do NOT signOut twice; do not navigate; do not touch other handlers.

## Fix 3 — session-readiness diagnostic (evidence capture for the UNPROVEN session-death)
Do NOT attempt to fix the root cause of the session dying immediately after magic-link login —
it is unproven and needs a live repro. Instead add ONE sanitized diagnostic inside
`ensureAdminSession` so the next live magic-link repro reveals the exact failure category.
Capture booleans + sanitized category only:
- whether `getSession()` returned a session at all, and whether it had an `access_token`;
- the `refreshSession()` error message passed through the EXISTING `safeErrText` redaction.
Log via `console.warn` a single line tagged `[session-guard order-20261220-134601]` with
`access_token_present=<true|false>` and `refresh_error=<sanitized category>`. NEVER log
token/cookie/JWT/magic-link values. Do not change `ensureAdminSession`'s return behavior.

## Acceptance
- `abLoad` + all five `abWire` mutations guard with `ensureAdminSession`; invalid session ->
  re-login message, no query/mutation, no signOut.
- Logout clears the header on resolve AND reject; `AUTH` state reset.
- Diagnostic logs booleans/category only, no token values anywhere.
- Marker `order-20261220-134601` present at each changed site.
- All inline scripts parse (syntax valid).
- `#ab-send` guard (667d13a) unchanged.