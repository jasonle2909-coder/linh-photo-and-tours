# task-otp-login.md — order-20261220-203955 (cap 20 min)

Le approved: magic link opens a new tab (unprofessional). Build 6-digit EMAIL OTP code login
in the SAME tab; magic link stays as a BACKUP button. Admin lands #/admin, guest lands My Trips
(#/my-trips). Supabase verifyOtp type "email". UI VI/EN. Resend cooldown, wrong/expired errors,
no duplicate tabs. Edit ONLY index.html. Marker `// order-20261220-203955` at each edit site.
Preserve ALL existing markers byte-identically (203440, 201101, 200444, 162039, 145642, 134601,
115301, 104743, 180439, gate-expired-msg, logout-guard). No backend/* changes, no secrets.

## Edit 1 — i18n keys (both dictionaries; VI ~line 3808-3820, EN ~line 3824-3836)
Add next to the login keys (sendLink/checkEmail), same style:
VI: sendCode:"Gửi mã", codePlaceholder:"Mã 6 chữ số", verify:"Xác nhận", resendCode:"Gửi lại mã",
    codeSent:"Đã gửi mã — kiểm tra email của bạn.", wrongCode:"Mã sai hoặc đã hết hạn. Kiểm tra email và thử lại.",
    codeRequired:"Nhập mã 6 chữ số.", magicLinkBackup:"Dùng liên kết ma thuật thay thế"
EN: sendCode:"Send code", codePlaceholder:"6-digit code", verify:"Verify", resendCode:"Resend code",
    codeSent:"Code sent — check your email.", wrongCode:"Wrong or expired code. Check your email and try again.",
    codeRequired:"Enter the 6-digit code.", magicLinkBackup:"Use magic link instead"

## Edit 2 — shared OTP helper block (place just before function showLogin, ~line 4108)
```
// order-20261220-203955: 6-digit email OTP login (same tab). Magic link kept as backup.
var __otpState = { email: "", sentAt: 0, timer: 0 };
function otpResendCooldownMs() { try { return window.__loginResendCooldownMs || 60000; } catch (e) { return 60000; } }
function sendOtpCode(sb, email) {           // CODE path: no emailRedirectTo -> Le's {{ .Token }} template
  return sb.auth.signInWithOtp({ email: email });
}
function sendMagicLink(sb, email, redirect) { // BACKUP path: unchanged magic-link behavior
  return sb.auth.signInWithOtp({ email: email, options: { emailRedirectTo: redirect } });
}
function verifyOtpCode(sb, email, code) {
  return sb.auth.verifyOtp({ email: email, token: code, type: "email" });
}
function renderOtpForm(zone, email, prefix, onMagicLink) {
  // zone.innerHTML = code input (id prefix+"-code", inputmode numeric, maxlength 6),
  // Verify button (prefix+"-verify"), Resend button (prefix+"-resend") disabled while
  // Date.now() < __otpState.sentAt + otpResendCooldownMs() with countdown text updated every
  // second via __otpState.timer (clear previous timer first; guard element existence),
  // and a magic-link backup button (prefix+"-magiclink") calling onMagicLink().
  // Verify click: read code; if length !== 6 -> msg d().codeRequired; else verifyOtpCode ->
  //   success: render d().codeSent + let the SIGNED_IN event do landing (do NOT redirect here);
  //   error: msg d().wrongCode (sanitized — never log/print token values).
  // Resend click: sendOtpCode again -> __otpState.sentAt = Date.now(); disable + countdown restart.
}
```
Countdown text: `d().resendCode + " (" + secs + "s)"` is fine (no new i18n key needed) — or reuse
resendCode with seconds appended. Keep it simple and VI/EN-safe.

## Edit 3 — showLogin (header, ~line 4108): OTP-first
Keep the email input id "auth-email" and the send button id "auth-send" (label now d().sendCode).
On send: validate email (d().emailRequired) -> sbClient -> sendOtpCode -> on success set
__otpState {email, sentAt: Date.now()} and renderOtpForm(zone, email, "auth", magicLinkHandler).
magicLinkHandler = sendMagicLink(sb, email, origin+pathname) -> on success zone shows d().checkEmail
(backup path keeps old behavior). Errors on send -> msg res.error.message (existing pattern).

## Edit 4 — wireAdminGate (~line 4028): OTP-first
Keep gate-email / gate-send ids (label d().sendCode). On send -> sendOtpCode -> renderOtpForm
with prefix "gate" inside the admin-gate zone (keep the <h1>Admin</h1> title), magicLink backup
uses the EXISTING redirect `window.location.origin + window.location.pathname + "?next=admin"`.
Verify success: do NOT redirect manually — the existing SIGNED_IN landing logic (order-200444
Edit 3, ~line 4166) puts the admin on #/admin automatically.

## Edit 5 — guest My Trips landing (onAuthStateChange SIGNED_IN branch, ~line 4157-4172)
After the admin landing block (event === "SIGNED_IN" && AUTH.role === "admin" ...), add:
```
// order-20261220-203955: a fresh guest login lands on My Trips (never INITIAL_SESSION,
// never TOKEN_REFRESHED; the 180439 logging-out guard above already returned for logouts).
if (event === "SIGNED_IN" && AUTH.role !== "admin") {
  var h0 = location.hash || "#/";
  if (h0 !== "#/my-trips") { location.hash = "#/my-trips"; render(); }
}
```
Do not touch the 203440 adminClearCooldown block or the 200444 admin landing block.

## Acceptance (harness proves)
- Admin OTP: gate shows Send code -> code form -> 6 digits -> Verify (mocked ok) -> session ->
  SIGNED_IN -> #/admin admin backend renders. No manual redirect needed.
- Wrong code: verify error -> wrongCode message, no session, no backend.
- Resend cooldown: resend disabled + countdown; after cooldown (harness sets
  window.__loginResendCooldownMs = 1500) resend enabled -> signInWithOtp called again.
- Guest: header login -> Send code -> Verify ok -> lands #/my-trips.
- Magic-link backup: signInWithOtp called WITH emailRedirectTo set (admin backup keeps ?next=admin).
- Desktop 1366 + mobile 390. All markers intact.

## Out of scope
- backend/*, Edge Function, Supabase dashboard (Le's manual template step is separate), secrets.

## Security note (innerHTML)
renderOtpForm builds markup ONLY from i18n dictionary strings (d().*) and static ids/labels —
never from user input. The email value is passed to signInWithOtp/verifyOtp, never interpolated
into HTML. This matches the existing gate/login pattern (which escapes dynamic values with esc()).
No untrusted content reaches innerHTML.