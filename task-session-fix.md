# Task — proposal session guard (order-20261220-115301 + order-20261220-120044)

Repo: E:\coding-pipeline\projects\linh-photo-and-tours  (index.html, ~3920 lines)
Do NOT touch any file except index.html. Do NOT reformat, do NOT delete/reorder unrelated code.
Add the marker comment `order-20261220-115301` at each edit site.

## Problem
The `#ab-send` proposal submit handler calls `sb.from("bookings").insert(...)` directly with NO
session check. If the admin access_token is empty/expired/demoted at that instant, supabase-js
falls back to the publishable apikey (anon role) -> Postgres returns [42501] permission denied for
table bookings. Grants/cache are already proven fine; this is a client session-lifecycle gap.

## Existing helper (already in the file, reuse it — do not rewrite)
`ensureAdminSession()` (~line 2675): getSession -> if `session.access_token` present, returns the
session; else calls `sb.auth.refreshSession()`, and if the refreshed session has an access_token,
calls refreshAuthState() and returns it; otherwise returns null. It does NOT sign out.

## Required change (in the `#ab-send` click handler, ~line 3010)
Wrap the insert so that BEFORE `sb.from("bookings").insert(...)` runs:
1. Call `ensureAdminSession()`.
2. If it returns falsy (no session / no access_token after refresh): set
   `pm.textContent` to a clear re-login message (VI + EN via `al(...)`, e.g.
   "Phiên không hợp lệ — vui lòng đăng nhập lại." / "Session invalid — please log in again.")
   and RETURN (abort). Do NOT insert. Do NOT call signOut. Do NOT kick out to the gate.
3. If it returns a session: re-check the admin role with
   `sb.from("profiles").select("role").eq("id", session.user.id).maybeSingle()`.
   If role !== "admin": set `pm.textContent` to a clear message ("Cần quyền quản trị — đăng nhập
   lại bằng tài khoản admin." / "Admin access required — log in again with an admin account.") and
   RETURN (abort). Do NOT insert.
4. Only when the session is valid AND role === "admin", proceed with the existing insert -> quote
   update -> invokeLinhEmail chain UNCHANGED (same payload, same success/error handling).

Keep the existing dd14d73 error handling (safeErrText, no signOut) inside the insert .then() exactly
as-is. The guard is ADDED before the insert; the insert body itself is not modified.

## Same guard for the follow-up actions
The quote_requests update (~line 3029) and invokeLinhEmail (~line 3031) run after a successful
insert within the same handler, so they already operate under the validated session — no separate
guard needed there, but do NOT remove or alter them.

## Acceptance
- Marker `order-20261220-115301` present in index.html.
- The insert is gated: no insert happens unless ensureAdminSession() returned a session with
  access_token AND profiles.role === "admin".
- Invalid-session path shows a clear re-login message and aborts with NO signOut / NO gate kick-out.
- Nothing else in the file changes (diff must be minimal and localised to the #ab-send handler).