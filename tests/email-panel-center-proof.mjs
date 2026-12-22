// tests/email-panel-center-proof.mjs — order-20261221-203804
// Proves: the email login panel (header login + Admin gate email step) is compact and
// centered under the header (same pattern as the code panel), the code panel stays
// centered, mobile stacks with no overflow, console is clean. --control injects a
// left-aligned override and MUST exit 1 (deliberate-failure control).
import { chromium } from "playwright";
import http from "http";
import fs from "fs";
import path from "path";

const REPO = path.resolve(import.meta.dirname, "..");
const PORT = 8068;
const SHOTS = "E:\\desktop-harness\\desktop-harness\\vision\\responses";
const CONTROL = process.argv.includes("--control");

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
function serve() {
  return new Promise((res) => {
    const s = http.createServer((req, r) => {
      let p = decodeURIComponent(req.url.split("?")[0]);
      if (p === "/" || p === "") p = "/index.html";
      const f = path.join(REPO, p);
      if (!fs.existsSync(f) || !fs.statSync(f).isFile()) { r.writeHead(404); r.end(); return; }
      r.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream" });
      fs.createReadStream(f).pipe(r);
    });
    s.listen(PORT, "127.0.0.1", () => res(s));
  });
}

// Minimal mocked Supabase: guest (no session), no-op auth/storage for unknown methods.
const INIT = `
(function () {
  function chain(final) {
    return {
      eq: () => chain(final), order: () => chain(final), limit: () => chain(final),
      maybeSingle: () => Promise.resolve({ data: final.single != null ? final.single : null, error: null }),
      single: () => Promise.resolve({ data: final.single != null ? final.single : null, error: null }),
      then: (res) => res({ data: final.rows || [], error: null }),
    };
  }
  function wrap(obj) {
    return new Proxy(obj, { get(t, k) { if (k in t) return t[k]; return function () { return Promise.resolve({ data: null, error: null }); }; } });
  }
  window.LinhSupabase = {
    createClient: function () {
      return wrap({
        auth: {
          getSession: () => Promise.resolve({ data: { session: null }, error: null }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
          signInWithOtp: () => Promise.resolve({ data: {}, error: null }),
          verifyOtp: () => Promise.resolve({ data: { user: null, session: null }, error: null }),
          signOut: () => Promise.resolve({ error: null }),
        },
        from: () => ({ select: () => chain({ rows: [] }) }),
        rpc: () => Promise.resolve({ data: null, error: { message: "rpc not installed" } }),
        channel: () => ({ on() { return this; }, subscribe() { return { unsubscribe() {} }; } }),
      });
    },
  };
})();
`;

let fails = 0;
function check(name, ok, extra) {
  console.log((ok ? "PASS " : "FAIL ") + name + (extra ? "  [" + extra + "]" : ""));
  if (!ok) fails++;
}

// Centering measurement: distance from panel edges to viewport edges.
const MEASURE = `
(function (sel) {
  var el = document.querySelector(sel);
  if (!el) return null;
  var r = el.getBoundingClientRect();
  return { left: Math.round(r.left), right: Math.round(window.innerWidth - r.right), width: Math.round(r.width) };
})
`;

(async () => {
  const srv = await serve();
  const browser = await chromium.launch();
  const errs = [];
  const attach = (page) => {
    page.on("pageerror", (e) => errs.push("PAGEERROR:" + String((e && e.message) || e).slice(0, 150)));
    page.on("console", (m) => { if (m.type() === "error") errs.push(m.text().slice(0, 150)); });
    page.on("requestfailed", (rq) => {
      const u = rq.url();
      // Benign: browser-cancelled font requests during DOM transitions (order-193743 precedent).
      if (/fonts\.(googleapis|gstatic)\.com/.test(u) && rq.failure() && rq.failure().errorText === "net::ERR_ABORTED") return;
      errs.push("REQFAIL:" + u.slice(0, 120));
    });
  };

  // ---------- Desktop ----------
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  attach(page);
  await page.addInitScript(INIT);
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "load", timeout: 30000 });
  await page.waitForSelector("#auth-login", { timeout: 10000 });
  await page.click("#auth-login"); // real user path: header Log in -> showLogin()
  await page.waitForSelector("#login-panel .email-panel #auth-email", { timeout: 5000 });
  await page.waitForTimeout(300);

  if (CONTROL) {
    // Deliberate failure: pin the panel left (recreate the original leftmost bug). The normal
    // D1 centering check must FAIL -> exit 1. If D1 still passes, the control is invalid.
    await page.addStyleTag({ content: ".email-panel { max-width: 400px !important; margin: .9rem 0 !important; } .email-row { justify-content: flex-start !important; }" });
    await page.waitForTimeout(200);
  }

  const mEmail = await page.evaluate(`(${MEASURE})("#login-panel .email-panel")`);
  const wEmail = await page.evaluate(`document.getElementById("auth-email").offsetWidth`);
  check("D1 header email panel centered", !!mEmail && Math.abs(mEmail.left - mEmail.right) <= 24 && mEmail.width <= 420, JSON.stringify(mEmail));
  check("D1 email input 260-320px desktop", wEmail >= 260 && wEmail <= 320, "w=" + wEmail);
  await page.screenshot({ path: path.join(SHOTS, "linhphoto-email-panel-desktop.png"), fullPage: false });

  // Code panel still centered: render the OTP form exactly as post-send does.
  await page.evaluate(`window.renderOtpForm(document.getElementById("login-panel"), "guest@test.com", "auth")`);
  await page.waitForSelector("#login-panel .otp-panel #auth-code", { timeout: 5000 });
  const mCode = await page.evaluate(`(${MEASURE})("#login-panel .otp-panel")`);
  const wCode = await page.evaluate(`document.getElementById("auth-code").offsetWidth`);
  check("D2 code panel still centered", !!mCode && Math.abs(mCode.left - mCode.right) <= 24 && mCode.width <= 360, JSON.stringify(mCode));
  check("D2 code input 220px", wCode >= 218 && wCode <= 222, "w=" + wCode);
  await page.screenshot({ path: path.join(SHOTS, "linhphoto-code-panel-desktop.png"), fullPage: false });
  await ctx.close();

  // Admin gate email step (guest -> gate shows email row).
  const ctx2 = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page2 = await ctx2.newPage();
  attach(page2);
  await page2.addInitScript(INIT);
  await page2.goto(`http://127.0.0.1:${PORT}/#/admin`, { waitUntil: "load", timeout: 30000 });
  await page2.waitForSelector("#gate-email", { timeout: 10000 });
  await page2.waitForTimeout(300);
  const mGate = await page2.evaluate(`(${MEASURE})("#admin-gate .email-panel")`);
  const wGate = await page2.evaluate(`document.getElementById("gate-email").offsetWidth`);
  check("D3 admin gate email panel centered", !!mGate && Math.abs(mGate.left - mGate.right) <= 24 && mGate.width <= 420, JSON.stringify(mGate));
  check("D3 gate email input 260-320px", wGate >= 260 && wGate <= 320, "w=" + wGate);
  await ctx2.close();

  // ---------- Mobile ----------
  const ctx3 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page3 = await ctx3.newPage();
  attach(page3);
  await page3.addInitScript(INIT);
  await page3.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "load", timeout: 30000 });
  await page3.waitForSelector("#auth-login", { timeout: 10000 });
  await page3.click("#auth-login");
  await page3.waitForSelector("#login-panel .email-panel #auth-email", { timeout: 5000 });
  await page3.waitForTimeout(300);
  const mob = await page3.evaluate(`(function () {
    var el = document.querySelector("#login-panel .email-panel");
    var r = el.getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      panelW: Math.round(r.width), vw: window.innerWidth,
      inputW: document.getElementById("auth-email").offsetWidth,
      left: Math.round(r.left), right: Math.round(window.innerWidth - r.right),
    };
  })()`);
  check("M1 mobile no horizontal overflow", mob.overflow <= 2, "overflow=" + mob.overflow);
  check("M2 mobile panel fits + input <=240px", mob.panelW <= mob.vw - 4 && mob.inputW <= 240, JSON.stringify(mob));
  check("M2 mobile panel centered", Math.abs(mob.left - mob.right) <= 24, JSON.stringify(mob));
  await page3.screenshot({ path: path.join(SHOTS, "linhphoto-email-panel-mobile.png"), fullPage: false });
  await ctx3.close();

  // ---------- Console ----------
  check("Console clean (no errors/failed requests)", errs.length === 0, errs.slice(0, 3).join(" | "));

  await browser.close();
  srv.close();
  console.log("MY-PANEL-PROOF: " + (fails === 0 ? "ALL PASS" : fails + " FAIL") + " | screenshots: linhphoto-email-panel-desktop.png, linhphoto-code-panel-desktop.png, linhphoto-email-panel-mobile.png");
  process.exit(fails === 0 ? 0 : 1);
})().catch((e) => { console.error("HARNESS ERROR:", e); srv && srv.close(); process.exit(2); });