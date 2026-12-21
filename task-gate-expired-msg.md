# task-gate-expired-msg.md — make an expired/stale magic-link obvious at the admin gate

Target: `index.html` (repo root, branch `main`). ONE targeted change. Do NOT reformat, do NOT touch any other function, do NOT change the message text.

## Problem (evidence from Le's live retry, screenshot 2026-12-20)
Le clicked a STALE magic-link URL. The session looked valid at boot (`session_present=true access_token_present=true`), so `applyAuthReturn` set `GATE_SHOW_ERR=false`. The refresh then failed with `refresh_token_not_found` ("Invalid Refresh Token: Refresh Token Not Found"), `wireAdminBackend` called `kickoutToLogin()`, and Le was bounced to the admin login gate with NO explanation — a silent bounce. He does not know the link expired.

## Key facts (already in the file — do NOT re-implement)
- `adminGateHtml()` (~line 3799) ALREADY renders this exact message when `GATE_SHOW_ERR` is true (~line 3805-3807):
  `"Couldn't sign in — the link may have expired or is invalid. Please request a new link below."` / Vietnamese `"Không đăng nhập được — liên kết có thể đã hết hạn hoặc không hợp lệ. Hãy yêu cầu liên kết mới bên dưới."`
- `GATE_SHOW_ERR` is only set true today by `applyAuthReturn()` (~line 3794) for the `?next=admin` + no-user case. It is NOT set when `kickoutToLogin()` bounces an admin whose session died on refresh.
- `kickoutToLogin()` (~line 2765) is called from exactly ONE site: `wireAdminBackend()` (~line 2788), the invalid-session path. It sets `AUTH.user=null` then calls `render()`.

## The change (ONLY this)
In `kickoutToLogin()`, set `GATE_SHOW_ERR = true;` BEFORE the `render()` call, so the gate re-renders showing the existing expired-link message. Keep the `if (!AUTH.user) return;` early-out exactly as is (avoids render loops; also means a never-logged-in visitor sees no error message, which is correct).

Add the marker comment `// gate-expired-msg` on the new line.

## Hard rules
- Do NOT print/store/log/console-output any token, cookie, JWT, magic-link URL, `access_token` or `refresh_token` VALUE. Booleans and sanitized categories only.
- Do NOT change the message text, the gate layout, `applyAuthReturn`, `adminGateHtml`, or any other function.
- Do NOT add/remove any `signOut` call. `kickoutToLogin` already signs out; leave it.
- Do NOT touch the 115301 `#ab-send` guard, the 134601 guards, or the 145642 refresh code.
- Only edit `index.html`. No new files.

## Verify before finishing
- `grep -c "gate-expired-msg" index.html` → 1.
- `grep -c "order-20261220-145642" index.html` → 4 (unchanged). `order-20261220-134601` → 10. `order-20261220-115301` → 1.
- `grep -n "\.signOut("` → still exactly 2 sites.
- Inline scripts still parse (no syntax error).