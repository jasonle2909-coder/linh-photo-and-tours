# task-otp-8digit.md — order-20261220-211255 (cap 15 min)

Le evidence 20:12 PST: Supabase sends an 8-DIGIT code, UI only allows 6. Header code form wraps
the site name ugly. Fix: accept 6-8 digits, labels VI/EN "login code" (not "6-digit"), maxlength 8,
verify the full code; header layout no wrap/overlap at 1366 AND 390 — render the header login/OTP
form in a panel BELOW the header row. Edit ONLY index.html. Marker `// order-20261220-211255` at
each edit site. Preserve ALL existing markers byte-identically (203955, 203440, 201101, 200444,
162039, 145642, 134601, 115301, 104743, 180439, gate-expired-msg, logout-guard).

## Edit 1 — renderOtpForm: maxlength 8 + 6-8 validation + wrapping row (~line 4145-4185)
- `maxlength="6"` -> `maxlength="8"` (width stays 130px).
- `if (code.length !== 6)` -> `if (code.length < 6 || code.length > 8)` (same codeRequired msg).
- verifyOtpCode already sends the full input value — full 8-digit code verified (no change).
- Wrap the form controls in `<div class="otp-row">...</div>` inside zone.innerHTML so controls
  wrap gracefully at narrow widths (admin gate + panel both benefit).

## Edit 2 — CSS: .otp-row + .login-panel (add near the .auth-zone CSS ~line 172, outside media queries)
```
// order-20261220-211255: OTP form controls wrap; header login renders in a panel below the row.
.otp-row { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
.login-panel { border-top: 1px solid var(--border); padding: .6rem 1rem; }
```

## Edit 3 — header login panel (HTML ~line 489 + showLogin ~line 4201)
- HTML: inside `<header class="site">`, right AFTER the closing `</div>` of `.wrap.header-in`
  (before `<nav class="mobile-menu"`), add:
  `<div id="login-panel" class="login-panel" hidden></div>`
- showLogin: keep the #auth-login "Log in" button. On click, render email + send button into
  #login-panel (unhide it) instead of into auth-zone. Keep ids: auth-email, auth-send, auth-msg.
  On send success: renderOtpForm into #login-panel (prefix "auth") — same magic-link backup.
- Hide the panel when logged in: in renderAuth's logged-in branch (or wherever AUTH.user is
  rendered), `var lp = document.getElementById("login-panel"); if (lp && AUTH.user) lp.hidden = true;`
  (guard element existence; SIGNED_IN landing re-renders and hides it).
- The panel is a full-width block below the header row inside sticky header.site — no overlap with
  brand/site-name at any width; .otp-row wraps controls.

## Edit 4 — labels VI/EN: "login code", drop "6-digit" (~line 3810-3833)
- VI: codePlaceholder "Mã 6 chữ số" -> "Mã đăng nhập"; codeRequired "Nhập mã 6 chữ số." ->
  "Nhập mã đăng nhập."
- EN: codePlaceholder "6-digit code" -> "Login code"; codeRequired "Enter the 6-digit code." ->
  "Enter your login code."
- Update the two dictionary comment lines' wording ("6-digit email OTP login keys" -> "email OTP
  login keys") — keep the `// order-20261220-203955` marker text byte-identical.
- No "6-digit"/"6 chữ số" may remain in any user-visible string (comments may keep the marker).

## Acceptance (harness proves, desktop 1366 + mobile 390)
- maxlength attribute == 8 on the code input; an 8-digit code verifies (mocked ok) -> admin #/admin
  backend / guest #/my-trips; a 5-digit code -> codeRequired error; wrong 8-digit -> wrongCode.
- Header: after clicking Log in and sending the code, #login-panel is visible BELOW the header row;
  no OTP control's bounding box intersects #wordmark (brand) at 1366 and 390; header row height sane.
- Labels: body contains "Login code"/"Mã đăng nhập"; NO "6-digit"/"6 chữ số" in body text.
- All markers intact; no signOut loops; no secrets.

## Out of scope
- backend/*, Edge Function, Supabase dashboard, secrets. Never print any code/token value.