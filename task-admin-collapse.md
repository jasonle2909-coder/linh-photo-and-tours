# task-admin-collapse.md — order-20261220-201101 (cap 15 min)

Le evening screenshots: in the Admin **Page Content** tab the sections "Tên trang web, logo &
ảnh chính", "Kích thước chữ & logo", "Màu nền", slideshow render EXPANDED by default -> long
scroll. Requirement: all Admin Page Content menus collapsed by default like the existing
Facebook / Cảm nhận khách hàng / Nội dung mọi trang / Tour & ảnh minh họa sections (plain
`<details class="admin-group">`), click to expand for adjustment. Dashboard stays visible/
default; Booking & requests tabs stay usable.

## GSQ diagnosis (do not re-diagnose)
Admin sections are `<details class="admin-group">`. Collapsed-by-default sections use
`<details class="admin-group"><summary>` (no open attr). The Page Content sections wrongly
carry `open`:
- line ~2281: "Kích thước chữ & logo" (sizeSectionHtml)
- line ~2386: "Màu nền trang web" (backgroundSectionHtml)
- line ~2593: "Tên trang web, logo & ảnh chính" (includes the main-photos/slideshow fields)
Line ~2932 ("Quản lý đặt tour & yêu cầu (admin)" — the Booking tab wrapper) MUST STAY OPEN
(Booking & requests tabs must be immediately usable). Do not touch it.

## Required edits — index.html ONLY. Marker `// order-20261220-201101` at each edit site.
Preserve ALL existing markers byte-identically (200444, 162039, 145642, 134601, 115301,
104743, 180439, gate-expired-msg, logout-guard). No auth/session/logout code changes.

### Edit 1 — collapse the three Page Content sections
Remove the `open` attribute from the three `<details class="admin-group" open>` renders at
~2281, ~2386, ~2593 so they render collapsed like Facebook/testimonials. Add
`aria-expanded="false"` on their `<summary>` elements.

### Edit 2 — aria-expanded sync for all admin-group disclosures
Add ONE delegated listener (near the other admin wiring, e.g. inside wireAdminBackend init or
the admin render path — wherever it runs once per backend render, guard against duplicate
listeners with a window flag like window.__adminToggleWired):
```js
// order-20261220-201101: keep aria-expanded in sync on every admin-group disclosure.
if (!window.__adminToggleWired) {
  window.__adminToggleWired = true;
  document.addEventListener("toggle", function (e) {
    var d = e.target;
    if (d && d.classList && d.classList.contains("admin-group")) {
      var s = d.querySelector("summary");
      if (s) s.setAttribute("aria-expanded", d.open ? "true" : "false");
    }
  }, true);
}
```
This covers pre-existing collapsed sections (Facebook etc.) too — they gain aria-expanded on
first toggle without changing their look.

## Acceptance (harness will prove)
- Page Content tab initial load: all four Page Content sections collapsed (details.open false,
  summary aria-expanded false), no long scroll; Dashboard tab unaffected.
- Click a summary -> expands (open true, aria-expanded true); click again -> collapses.
- Booking tab: wrapper stays open, its inner tabs usable.
- No data loss: form input values persist across collapse/expand.
- Session/logout behavior untouched (no auth code changed).
- Mobile 390 + desktop 1366 both pass.

## Out of scope
- backend/*, Edge Function, auth/session logic, other tabs' section styling.