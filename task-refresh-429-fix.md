# TASK — order-20261220-145642: stop the refresh storm (refresh-token 429)

Target: `index.html` at repo root, branch `main`. Marker comment `order-20261220-145642`
at each changed site. Change ONLY the sites listed below. Do NOT reformat, delete, or
reorder unrelated code.

## ROOT CAUSE (evidence — do NOT re-diagnose grants/cache/SQL)
Le's Console after fix 09670f0 shows `POST .../auth/v1/token?grant_type=refresh_token`
→ **429 (Too Many Requests)**. `ensureAdminSession()` is called by every admin tab query,
every row action, and the backend-wire/auth-rerender chain. When the access_token is
absent/expired each caller fires its own `sb.auth.refreshSession()`; refreshes run
concurrently, each rotates the token, and Supabase rate-limits the refresh endpoint →
429 → the session dies. There is no single-flight sharing, no expiry check, and no
cooldown after a failed refresh.

## HARD RULES
- Do NOT print/store/log/console-output any token, cookie, JWT, magic-link URL,
  `access_token` or `refresh_token` VALUE. Booleans and sanitized error categories only.
  (`safeErrText` already redacts anything token-like — reuse it.)
- Do NOT email anyone; no test email to real guests or Linh.
- Keep the `#ab-send` proposal guard (`order-20261220-115301`) byte-identical.
- Keep the logout header-clear fix (`order-20261220-134601`, `signOut().then(clear, clear)`) intact.
- Keep every existing `adminSessionOrInvalid` guard site as-is — they keep calling
  `ensureAdminSession()`; only the internals of `ensureAdminSession` change.
- Ensure all inline scripts parse (`node --check` clean).

## FIX — change ONLY these sites

### 1. Module-level refresh state + helpers (insert immediately BEFORE `ensureAdminSession`, ~line 2673)
```js
// order-20261220-145642: single-flight refresh + expiry check + cooldown. Stops the
// refresh storm that rate-limits Supabase /auth/v1/token?grant_type=refresh_token (429).
var _adminRefreshPromise = null;          // one in-flight refreshSession shared by all callers
var _adminRefreshCooldownUntil = 0;       // epoch ms; no refresh attempted before this time
var _adminLastRefreshFail = "";           // last refresh failure category ("", "rate-limited-429", ...)
var ADMIN_REFRESH_COOLDOWN_MS = 20000;    // cooldown after a failed refresh
var ADMIN_REFRESH_429_COOLDOWN_MS = 60000;// longer cooldown after a 429
var ADMIN_REFRESH_MARGIN_MS = 45000;      // refresh when the token expires within this window

function adminTokenNearExpiry(s) {
  if (!s || !s.access_token) return true;             // no token -> needs refresh
  var expMs = s.expires_at ? s.expires_at * 1000 : 0;
  if (!expMs) return false;                           // unknown expiry -> reuse, avoid storm
  return (expMs - Date.now()) < ADMIN_REFRESH_MARGIN_MS;
}

// Share ONE in-flight refresh. Respect cooldown. Detect 429 and back off longer.
function adminSingleFlightRefresh(sb, onDone) {
  if (Date.now() < _adminRefreshCooldownUntil) { onDone(null, "cooldown"); return Promise.resolve(null); }
  if (_adminRefreshPromise) return _adminRefreshPromise;   // concurrent callers share this one
  _adminRefreshPromise = sb.auth.refreshSession().then(function (r2) {
    _adminRefreshPromise = null;
    var s2 = r2 && r2.data && r2.data.session;
    if (s2 && s2.access_token) { refreshAuthState(); onDone(s2, "ok"); return s2; }
    _adminLastRefreshFail = "no-session-after-refresh";
    _adminRefreshCooldownUntil = Date.now() + ADMIN_REFRESH_COOLDOWN_MS;
    onDone(null, _adminLastRefreshFail);
    return null;
  }, function (err) {
    _adminRefreshPromise = null;
    var m = safeErrText(err);
    var is429 = /429|too many requests|rate.?limit/i.test(m);
    _adminLastRefreshFail = is429 ? "rate-limited-429" : m;
    _adminRefreshCooldownUntil = Date.now() + (is429 ? ADMIN_REFRESH_429_COOLDOWN_MS : ADMIN_REFRESH_COOLDOWN_MS);
    onDone(null, _adminLastRefreshFail);
    return null;
  });
  return _adminRefreshPromise;
}
```

### 2. `ensureAdminSession()` (~2674-2697): reuse valid token, single-flight otherwise
Keep the existing sanitized diagnostic (`session_present` / `access_token_present` /
`refresh_error`, marker `order-20261220-134601`). Replace the body so that:
- If `s && s.access_token && !adminTokenNearExpiry(s)` → `return s` (valid token, **no refresh**).
- Otherwise → `return adminSingleFlightRefresh(sb, function (sess, cat) { refresh_error = cat; logDiag(); })`.
- Keep the `getSession` reject branch as-is (`refresh_error = "getSession-rejected: " + safeErrText(err); logDiag(); return null;`).
Do NOT change the return contract (session or null).

### 3. `wireAdminBackend()` (~2737-2743): do NOT kick out on a rate-limit
Currently: `ensureAdminSession().then(function (session) { if (!session) { kickoutToLogin(); ... } ... })`.
Change the `!session` branch so that when `_adminLastRefreshFail === "rate-limited-429"` it shows a
clear, sanitized message (e.g. `al("Quá nhiều yêu cầu làm mới phiên — đợi một chút rồi thử lại.", "Too many refresh requests — wait a moment and try again.")`)
and **does NOT call `kickoutToLogin()` / signOut**. For other `!session` causes keep the existing
`kickoutToLogin()` behavior (order-20261220-104743 permits kickout only when the session is truly absent).
Marker `order-20261220-145642` on the changed branch.

## DO NOT CHANGE
- `adminSessionOrInvalid` and every guard site (abLoad ~2897, abWire ~2971/2985/2992/3002/3016).
- The `#ab-send` proposal guard (~3055-3058, order-20261220-115301).
- The logout handler (`signOut().then(clear, clear)`, order-20261220-134601).
- `refreshAuthState`, `applyAuthReturn`, `onAuthStateChange`, `saveQuoteRequest`.
- `adminSessionError`, `safeErrText`, `kickoutToLogin` signatures.

## ACCEPTANCE (Playwright, mocked fake supabase client — count refreshSession calls)
- Dashboard → Quote → proposal flow with a VALID token: refreshSession count === 0.
- Expired token: refreshSession count <= 1 (single-flight), session recovered or clean re-login.
- Concurrent guards: shared in-flight refresh → count === 1.
- 429 path: no retry loop, no signOut, clear rate-limit message.
- Desktop + mobile screenshots, console + network clean. Deploy + live verify.