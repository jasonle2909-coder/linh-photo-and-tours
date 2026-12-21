# order-20261220-180439 + 180747 — logout-home-clear fix

## Goal
On logout, clear AUTH + storage session + Admin backend DOM/data, land on homepage `#/`, header "Log in"/"Đăng nhập". Logout must persist across tab-focus/refresh rerenders (NO auth event resurrects the logged-in state). Anonymous direct `#/admin` still gates with no data.

## Bug (Le's evidence)
1. order-180439: after logout the header shows "Đăng nhập" but Admin Page Content + the Quote requests list WITH GUEST NAMES/EMAILS stays visible at `#/admin`. Logout does not return to homepage.
2. order-180747: logout does not persist across tab focus — switching to a Gmail tab and back resurrects the logged-in header (email / My Trips / Admin / Log out) at `#/`.

## Root cause (current code, index.html)
- Logout handler (~3984-3989, `#auth-logout` click): only `AUTH.user=null; AUTH.role=*** renderAuth();`. It does NOT clear the Admin backend DOM (`#admin-backend`, populated by `wireAdminBackend` ~2875 via `abBuild`), does NOT navigate to `#/` (URL stays `#/admin` so `render()` ~3708 keeps the admin route rendered), and does NOT guarantee the storage session is cleared.
- `renderAuth()` (~3970-3997) reads `sb.auth.getSession()`. `onAuthStateChange` (~4027-4035) calls `refreshAuthState()` (~3873-3885) + `applyAuthReturn()` (~3891-3915) + `render()` when `isAdminRoute()`. A stale/uncleared storage session resurrects the logged-in header on tab focus / auth rerender.

## Required edits — edit ONLY index.html
1. Add a persisted "logging-out" guard (sessionStorage — survives rerenders; a module var does NOT survive render()/auth-event re-runs). Set it SYNCHRONOUSLY at the logout click, BEFORE `signOut()`.
2. In the logout handler's clear callback (runs on resolve OR reject): set `AUTH.user=null; AUTH.role=null`; clear the Admin backend DOM (`#admin-backend`.innerHTML="" and reset any admin data state); ensure the storage session is cleared; set `location.hash="#/"` (triggers hashchange -> render -> homepage); `renderAuth()` shows "Log in".
3. In `onAuthStateChange`: if the logging-out guard is set, do NOT resurrect — keep AUTH logged out, render "Log in", and do NOT call `applyAuthReturn()`/`render()` for the admin route. Clear the guard once the homepage is settled (and on a fresh successful login the guard must not block a legitimate re-login).
4. Keep `ensureAdminSession` / `#ab-send` / Dashboard / `kickoutToLogin` / the reactive refresh redesign (b059455) INTACT. Do NOT touch them. Do NOT add signOut on proposal/action errors.
5. Preserve all existing markers byte-identically (`order-20261220-162039`, `145642`, `134601`, `115301`, `gate-expired-msg`). Add a `// order-20261220-180439` comment at each edit site.

## Constraints
- Edit ONLY index.html. Do NOT touch backend/config.js or backend/*.
- Do NOT print/store/log/console-output any token, cookie, JWT, magic-link URL, access_token or refresh_token VALUE. Booleans and sanitized error categories only.
- Do NOT email Linh / real guests / example.invalid. No test emails.
- No secrets. No DNS/GoDaddy changes. Free tools only. Do not stop Strata.
- Cap 15 min. Report minutes vs cap (include model-switch time).

## Acceptance (Playwright checker, desktop 1366 + mobile 390)
- Logged in with admin data visible -> logout -> homepage `#/`: NO guest email / Admin tabs / quote-request list in DOM; header shows "Log in"/"Đăng nhập".
- Refresh after logout stays logged out (gate at `#/admin` if visited directly).
- Tab-focus / visibility rerender after logout stays logged out (no resurrection).
- Anonymous direct `#/admin` still gates, no data.
- 0 console errors, 0 failed requests.