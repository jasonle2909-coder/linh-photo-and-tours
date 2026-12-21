// order-20261220-220617: REAL Supabase session smoke — Playwright, dedicated test admin ONLY.
// Credentials come from LOCAL env only (never hardcoded, never in reports/chat, never in the repo).
//
// MODES (pick one):
//   A) session seed:  LINH_TEST_STORAGE_B64 = base64 of the sb-mpilqsbdndwowstzxkit-auth-token
//      localStorage JSON (export it from a logged-in test-admin browser's DevTools).
//      Fast, no email needed. Session expires ~1h — re-export when stale.
//   B) OTP code:      LINH_TEST_EMAIL = test admin email (an inbox YOU control — never Linh's,
//      never a real guest's). The harness requests a real 8-digit code (real email sent), then
//      uses LINH_TEST_CODE (env) or prompts on stdin.
//
// FLOW PROVEN: login (seed or code) -> Dashboard renders -> Quotes tab loads -> (optional
// LINH_TEST_PROPOSE=1: click the first "proposal_sent" status button on an existing row) ->
// logout clears the session. Also reports: refresh-token request count (expect 0 on fresh
// login), console errors, network domains (must be linhphoto.ca / mpilqsbdndwowstzxkit.supabase.co
// ONLY), desktop 1366 + mobile 390.
//
// EXIT CODES: 0 = PASS, 1 = FAIL, 2 = SKIP (env missing -> prints exact setup steps).
//
// SETUP (Le, once):
//   1. Supabase Dashboard -> Authentication -> Users -> Add user: a DEDICATED test admin email
//      (e.g. your own test inbox). Set any password; OTP login works without it.
//   2. Supabase Dashboard -> Table editor -> profiles: find the row for that user id, set
//      role = "admin" (the app reads the role from profiles).
//   3. Local env (PowerShell/cmd, NOT committed anywhere):
//        set LINH_TEST_EMAIL=your-test-admin-email
//        set LINH_TEST_STORAGE_B64=<base64 session JSON>   (mode A)
//        set LINH_TEST_CODE=12345678                        (mode B, optional; else stdin)
//   4. From the repo root with Node >=18 + Playwright installed:
//        npm install
//        node tests/real-session-smoke.mjs
//
// This script never creates accounts, never uses Linh/real-guest credentials, and never prints
// token values — only booleans, counts, and sanitized messages.

const SITE = process.env.LINH_SITE || "https://linhphoto.ca";
const STORE_KEY = "sb-mpilqsbdndwowstzxkit-auth-token";
const ALLOWED_HOSTS = new Set(["linhphoto.ca", "mpilqsbdndwowstzxkit.supabase.co", "localhost", "127.0.0.1"]);

const SETUP_TEXT = `
SKIP (exit 2) — test-admin credentials are missing. Exact setup:
  1. Supabase Dashboard -> Authentication -> Users -> Add user: a DEDICATED test admin email
     (an inbox you control — never Linh's, never a real guest's).
  2. Supabase Dashboard -> Table editor -> profiles: set that user's row role = "admin".
  3. Mode A (fast): log in once in a browser, DevTools -> Application -> Local Storage ->
     copy the sb-mpilqsbdndwowstzxkit-auth-token value, base64 it, then:
       set LINH_TEST_STORAGE_B64=<base64>
  3. Mode B (OTP): set LINH_TEST_EMAIL=<test-admin-email> (and optionally LINH_TEST_CODE=12345678).
  4. npm install && node tests/real-session-smoke.mjs
No account was created and no Linh/real-guest credential was used by this script.`;

function readCodeFromStdin() {
  return new Promise((resolve) => {
    process.stdout.write("Enter the 8-digit code sent to the test inbox: ");
    let data = "";
    process.stdin.on("data", (d) => { data += d; });
    process.stdin.on("end", () => resolve(data.trim()));
    setTimeout(() => resolve(data.trim()), 120000);
  });
}

async function runFlow(name, viewport, mode) {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const out = { name, viewport: viewport.width, consoleErrors: [], badHosts: [], refreshReqCount: 0, steps: [], fail: [] };
  page.on("console", (m) => { if (m.type() === "error") out.consoleErrors.push(m.text().slice(0, 120)); });
  page.on("request", (u) => {
    try {
      const url = new URL(u.url());
      if (!ALLOWED_HOSTS.has(url.hostname)) out.badHosts.push(url.hostname);
      if (url.pathname.includes("/token") && url.search.includes("grant_type=refresh_token")) out.refreshReqCount++;
    } catch (e) {}
  });

  // Seed mode: inject the stored session BEFORE page scripts run.
  if (mode.seedB64) {
    await page.addInitScript((b64, key) => {
      try { localStorage.setItem(key, atob(b64)); } catch (e) {}
    }, mode.seedB64, STORE_KEY);
  }

  await page.goto(SITE + "/#/admin", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);

  if (mode.seedB64) {
    out.steps.push("seeded session -> waiting for Dashboard");
    try { await page.waitForSelector("[data-abtab]", { timeout: 15000 }); out.dashboard = true; } catch (e) { out.dashboard = false; }
  } else {
    out.steps.push("OTP gate flow");
    try {
      await page.waitForSelector("#gate-email", { timeout: 10000 });
      await page.fill("#gate-email", mode.email);
      await page.click("#gate-send");
      out.steps.push("requested 8-digit code (real email sent)");
      await page.waitForSelector("#gate-code", { timeout: 10000 });
      out.codeMaxlength = await page.getAttribute("#gate-code", "maxlength");
      const code = mode.code || (await readCodeFromStdin());
      if (!/^\d{8}$/.test(code)) { out.fail.push("code is not 8 digits"); }
      await page.fill("#gate-code", code);
      await page.click("#gate-verify");
      try { await page.waitForSelector("[data-abtab]", { timeout: 20000 }); out.dashboard = true; } catch (e) { out.dashboard = false; }
    } catch (e) { out.fail.push("gate flow: " + String((e && e.message) || e).slice(0, 100)); }
  }
  if (!out.dashboard) out.fail.push("Dashboard did not render");

  // Quotes tab.
  if (out.dashboard) {
    try {
      await page.click('[data-abtab="quotes"]');
      await page.waitForTimeout(2500);
      const body = (await page.locator("#ab-body").innerText().catch(() => "")) || "";
      out.quotesLoaded = !/Không tải được|Error loading/i.test(body);
      out.quotesRows = (await page.locator("#ab-body tr").count());
      out.steps.push(`quotes tab loaded (rows=${out.quotesRows})`);
      if (!out.quotesLoaded) out.fail.push("quotes tab failed to load");
      // Optional proposal action (mutates real data — only when explicitly enabled).
      if (process.env.LINH_TEST_PROPOSE === "1" && out.quotesRows > 0) {
        const btn = page.locator('[data-abact="qstatus"][data-status="proposal_sent"]').first();
        if (await btn.count() > 0) {
          await btn.click();
          await page.waitForTimeout(2500);
          const msg = (await page.locator("body").innerText().catch(() => "")) || "";
          out.proposalClicked = /Đã cập nhật trạng thái|Quote status updated/i.test(msg);
          out.steps.push("proposal_sent clicked: " + out.proposalClicked);
          if (!out.proposalClicked) out.fail.push("proposal_sent action did not confirm");
        } else { out.steps.push("no proposal_sent button on existing rows (skipped)"); }
      }
    } catch (e) { out.fail.push("quotes: " + String((e && e.message) || e).slice(0, 100)); }
  }

  // Logout (clears session + storage).
  try {
    await page.click("#auth-logout", { timeout: 5000 });
    await page.waitForTimeout(2500);
    const sessLeft = await page.evaluate((k) => { try { return localStorage.getItem(k) !== null; } catch (e) { return null; } }, STORE_KEY);
    out.sessionCleared = sessLeft === false;
    out.steps.push("logout -> session cleared: " + out.sessionCleared);
    if (!out.sessionCleared) out.fail.push("session not cleared after logout");
  } catch (e) { out.fail.push("logout button: " + String((e && e.message) || e).slice(0, 100)); }

  out.consoleErrors = out.consoleErrors.slice(0, 5);
  out.badHosts = [...new Set(out.badHosts)];
  await browser.close();
  return out;
}

(async () => {
  const seedB64 = process.env.LINH_TEST_STORAGE_B64 || "";
  const email = process.env.LINH_TEST_EMAIL || "";
  const code = process.env.LINH_TEST_CODE || "";
  if (!seedB64 && !email) { console.log(SETUP_TEXT); process.exit(2); }

  const { chromium } = await import("playwright");
  const results = [];
  // Desktop pass.
  results.push(await runFlow("desktop-1366", { width: 1366, height: 768 }, { seedB64, email, code }));
  // Mobile pass: seed mode only (avoid sending a second real email); otherwise gate renders.
  if (seedB64) {
    results.push(await runFlow("mobile-390", { width: 390, height: 844 }, { seedB64, email: "", code: "" }));
  } else {
    const browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(SITE + "/#/admin", { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2500);
    const gate = await page.locator("#gate-email").count();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    await browser.close();
    results.push({ name: "mobile-390-gate", gateRenders: gate > 0, horizontalOverflow: overflow, steps: [], fail: overflow ? ["horizontal overflow on 390px"] : [], consoleErrors: [], badHosts: [] });
  }

  console.log(JSON.stringify(results, null, 2));
  const allPass = results.every((r) => r.fail.length === 0 && r.badHosts.length === 0 && r.consoleErrors.length === 0
    && (r.dashboard !== false) && (r.quotesLoaded !== false) && (r.sessionCleared !== false));
  console.log("GATE-REAL: " + (allPass ? "PASS" : "FAIL") + " (refresh-token requests seen: " + results.reduce((a, r) => a + (r.refreshReqCount || 0), 0) + ")");
  process.exit(allPass ? 0 : 1);
})().catch((e) => { console.error("REAL-SMOKE-CRASH:", e); process.exit(1); });