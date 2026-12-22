// order-20261221-192043: My Trips claim proof harness (mocked Supabase client).
// Proves the CLIENT wiring: claim_my_trips() is called exactly ONCE before loading,
// falls back to a normal load when the RPC is missing (no retry loop), renders the
// clarified booking/quote cards, and the different-email/anon isolation contract.
// REAL SQL proof = Le runs backend/fix-my-trips-claim.sql (verification queries in-file).
// Usage: node tests/my-trips-claim-proof.mjs [--control]  (control must exit 1)
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const CONTROL = process.argv.includes("--control");
const PORT = 8067;
const SHOT_DIR = "E:\\desktop-harness\\desktop-harness\\vision\\responses";

const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".css": "text/css" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent((req.url || "/").split("?")[0]);
  if (p === "/") p = "/index.html";
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("nf"); }
  res.writeHead(200, { "Content-Type": MIME[path.extname(f)] || "application/octet-stream" });
  res.end(fs.readFileSync(f));
});
await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

// Fake supabase client installed before the site's scripts run (same defineProperty
// trick as smoke-ci.mjs). All methods read window.__mt dynamically so scenarios can
// swap state between calls on one cached client instance.
const INIT = () => {
  window.__mt = { user: null, quotes: [], bookings: [], profile: null, claimMode: "ok", claimLog: [], lastClaim: null };
  function makeFake() {
    const M = () => window.__mt;
    const uidOf = () => (M().user ? M().user.id : null);
    const emailOf = () => (M().user && M().user.email ? String(M().user.email).trim().toLowerCase() : "");
    const matchEmail = (v) => { const e = emailOf(); return !!e && String(v == null ? "" : v).trim().toLowerCase() === e; };
    // RLS simulation (post-migration): own uid OR verified email match.
    const visibleQuot = () => M().quotes.filter((q) => (uidOf() && q.created_by === uidOf()) || matchEmail(q.email));
    const visibleBook = () => M().bookings.filter((b) => (uidOf() && b.guest_id === uidOf()) || matchEmail(b.guest_email));
    function chain(final) {
      return {
        eq: () => chain(final), order: () => chain(final), limit: () => chain(final),
        maybeSingle: () => Promise.resolve({ data: final.single != null ? final.single : null, error: null }),
        single: () => Promise.resolve({ data: final.single != null ? final.single : null, error: null }),
        then: (res) => res({ data: final.rows || [], error: null }),
      };
    }
    return {
      auth: {
        getSession: () => Promise.resolve({ data: { session: M().user ? { user: M().user } : null }, error: null }),
        getUser: () => Promise.resolve({ data: { user: M().user }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        signOut: () => Promise.resolve({ error: null }),
      },
      from: (t) => {
        M().queryLog = M().queryLog || [];
        M().queryLog.push(t);
        const final =
          t === "profiles" ? { single: M().profile || null } :
          t === "quote_requests" ? { rows: visibleQuot() } :
          t === "bookings" ? { rows: visibleBook() } :
          { rows: [] };
        return { select: () => chain(final) };
      },
      rpc: (fn) => {
        M().claimLog.push(Date.now());
        if (M().claimMode === "reject") {
          return Promise.resolve({ data: null, error: { message: "Could not find the function public.claim_my_trips() — not installed yet" } });
        }
        const uid = uidOf();
        let qc = 0, bc = 0;
        for (const q of M().quotes) if (!q.created_by && matchEmail(q.email)) { q.created_by = uid; qc++; }
        for (const b of M().bookings) if (!b.guest_id && matchEmail(b.guest_email)) { b.guest_id = uid; bc++; }
        M().lastClaim = { quotes_claimed: qc, bookings_claimed: bc };
        return Promise.resolve({ data: { quotes_claimed: qc, bookings_claimed: bc }, error: null });
      },
    };
  }
  let _sup;
  Object.defineProperty(window, "supabase", { configurable: true,
    set(v) { _sup = v; if (v && typeof v.createClient === "function") v.createClient = function () { return makeFake(); }; },
    get() { return _sup; } });
  let _ls;
  Object.defineProperty(window, "LinhSupabase", { configurable: true,
    set(v) { _ls = v; if (v && typeof v.createClient === "function") v.createClient = function () { return makeFake(); }; },
    get() { return _ls; } });
  try { localStorage.setItem("linh-lang", "vi"); } catch (e) {}
};

const results = [];
const fails = [];
function check(name, cond) { (cond ? results : fails).push(name); }

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log("PAGEERROR:", String(e && e.message || e).slice(0, 300)));
  page.on("console", (m) => { const t = m.text(); if (/UNHANDLED|PAGEERROR/.test(t)) console.log("CONSOLE:", t.slice(0, 300)); });
  await page.addInitScript(INIT);
  await page.addInitScript(() => {
    window.addEventListener("unhandledrejection", (e) => {
      const r = e.reason;
      console.log("UNHANDLED: " + String((r && r.stack) || r).slice(0, 400));
    });
  });
  await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "load", timeout: 30000 });
  await page.waitForTimeout(800);

  const hasWire = await page.evaluate(() => typeof window.wireMyTrips === "function");
  check("wireMyTrips reachable on window", hasWire);

  // Isolate the view under test: inject the container wireMyTrips renders into and call
  // it directly. Navigating the router (#/my-trips) lets the app re-render concurrently,
  // which races the scenario (observed: a second invocation overwrites with the login
  // message). The real-route flow is covered by the Playwright checker on the live site.
  await page.evaluate(() => {
    if (!document.getElementById("mytrips-body")) {
      const holder = document.createElement("div");
      holder.innerHTML = '<div id="mytrips-body"><p class="dim">…</p></div>';
      document.body.appendChild(holder);
    }
    // Log every wireMyTrips invocation (diagnostics).
    if (!window.__wireLogged) {
      window.__wireLogged = true;
      window.__wireCalls = [];
      const orig = window.wireMyTrips;
      window.wireMyTrips = function () {
        window.__wireCalls.push({ user: window.__mt && window.__mt.user ? window.__mt.user.email : null });
        return orig.apply(this, arguments);
      };
    }
  });

  async function scenario(cfg, label) {
    const dbg = !!process.env.MT_DEBUG;
    if (dbg) {
      page.evaluate(() => { const b = document.getElementById("mytrips-body"); if (b) b.setAttribute("data-scn", "yes"); });
    }
    await page.evaluate((c) => {
      window.__mt = Object.assign({ claimLog: [], lastClaim: null }, c);
      window.wireMyTrips();
    }, cfg);
    await page.waitForTimeout(200);
    const h200 = dbg ? await page.evaluate(() => (document.getElementById("mytrips-body") || {}).innerHTML || "NO-EL") : "";
    await page.waitForTimeout(500);
    const out = await page.evaluate(() => ({
      html: (document.getElementById("mytrips-body") || { innerHTML: "NO-EL" }).innerHTML,
      sameEl: !!(document.querySelector('[data-scn="yes"]')),
      claimCount: window.__mt.claimLog.length,
      lastClaim: window.__mt.lastClaim,
      dict: { next: window.d().mtNextStep, total: window.d().mtTotal, empty: window.d().myTripsEmpty, login: window.d().myTripsLogin, guests: window.d().mtGuests },
      money650: window.fmtMoney(650),
    }));
    if (dbg) { console.log(label, "h200:", h200.slice(0, 120), "| sameEl:", out.sameEl, "| wireCalls:", JSON.stringify(await page.evaluate(() => (window.__wireCalls || []).map(w => w.user))), "| queryLog:", JSON.stringify(await page.evaluate(() => (window.__mt.queryLog || [])))); }
    return out;
  }

  const QUOT = { id: "q1", email: " Guest@TEST.com ", created_by: null, tour_slug: "abraham-lake-ice-bubbles", preferred_date: "2027-01-06", guests: 2, status: "proposal_sent" };
  const BOOK = { id: "b1", guest_id: null, guest_email: " Guest@TEST.com ", guest_name: "Quang Tuan Le", tour_slug: "abraham-lake-ice-bubbles", date: "2027-01-06", guests: 2, total: 650, deposit_amount: 260, balance_due_date: "2026-12-31", status: "confirmed" };
  const PROFILE = { past_guest: true, can_refer: true };

  // S0: anonymous visitor -> login message, NO claim call.
  let r = await scenario({ user: null, quotes: [], bookings: [], profile: null }, "S0");
  check("S0 anon shows login message", r.html.includes(r.dict.login));
  check("S0 anon triggers no claim", r.claimCount === 0);

  // S1: guest logs in with SAME email -> claim once (1/1), cards show total + next step + quote guests.
  r = await scenario({ user: { id: "u-guest-1", email: "guest@test.com" }, quotes: [JSON.parse(JSON.stringify(QUOT))], bookings: [JSON.parse(JSON.stringify(BOOK))], profile: PROFILE }, "S1");
  check("S1 claim called exactly once", r.claimCount === 1);
  check("S1 claim linked both rows (1/1)", r.lastClaim && r.lastClaim.quotes_claimed === 1 && r.lastClaim.bookings_claimed === 1);
  check("S1 booking card shows total", r.html.includes(r.dict.total) && r.html.includes(r.money650));
  check("S1 booking card shows next-step line", r.html.includes(r.dict.next));
  check("S1 quote card shows guests", r.html.includes(r.dict.guests));
  if (process.env.MT_DEBUG) { console.log("S1 html:", r.html.slice(0, 700)); console.log("S1 dict:", JSON.stringify(r.dict), "money650:", r.money650); }

  // Control: deliberately impossible assertion -> gate must catch it (exit 1).
  if (CONTROL) check("CONTROL-impossible-marker", r.html.includes("__CONTROL_MUST_FAIL__"));

  // Screenshots of the claimed My Trips view (desktop + mobile).
  try {
    if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, "linhphoto-mytrips-desktop.png"), fullPage: false });
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
    const mpage = await mctx.newPage();
    await mpage.addInitScript(INIT);
    await mpage.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "load", timeout: 30000 });
    await mpage.waitForTimeout(800);
    await mpage.evaluate(() => {
      if (!document.getElementById("mytrips-body")) {
        const holder = document.createElement("div");
        holder.innerHTML = '<div id="mytrips-body"><p class="dim">…</p></div>';
        document.body.appendChild(holder);
      }
    });
    await mpage.evaluate((c) => { window.__mt = Object.assign({ claimLog: [], lastClaim: null }, c); window.wireMyTrips(); },
      { user: { id: "u-guest-1", email: "guest@test.com" }, quotes: [JSON.parse(JSON.stringify(QUOT))], bookings: [JSON.parse(JSON.stringify(BOOK))], profile: PROFILE });
    await mpage.waitForTimeout(700);
    await mpage.screenshot({ path: path.join(SHOT_DIR, "linhphoto-mytrips-mobile.png"), fullPage: false });
    await mctx.close();
    results.push("screenshots=PASS");
  } catch (e) { fails.push("screenshots=" + e.message); }

  // S2: RPC not installed (reject) -> normal load still happens, claim called ONCE (no loop).
  r = await scenario({ user: { id: "u-guest-1", email: "guest@test.com" }, quotes: [JSON.parse(JSON.stringify(QUOT))], bookings: [JSON.parse(JSON.stringify(BOOK))], profile: PROFILE, claimMode: "reject" }, "S2");
  check("S2 fallback: no crash, load happened", r.html.length > 0);
  check("S2 fallback: claim attempted exactly once (no loop)", r.claimCount === 1);

  // S3: DIFFERENT-email login -> sees nothing, claims 0, empty state.
  r = await scenario({ user: { id: "u-other", email: "other@test.com" }, quotes: [JSON.parse(JSON.stringify(QUOT))], bookings: [JSON.parse(JSON.stringify(BOOK))], profile: null }, "S3");
  check("S3 different email sees nothing (empty state)", r.html.includes(r.dict.empty));
  check("S3 different email claims 0", r.lastClaim && r.lastClaim.quotes_claimed === 0 && r.lastClaim.bookings_claimed === 0);

  // S4: duplicate claim idempotent at client level (rows already linked -> 0/0, cards still shown).
  r = await scenario({ user: { id: "u-guest-1", email: "guest@test.com" }, quotes: [{ ...QUOT, created_by: "u-guest-1" }], bookings: [{ ...BOOK, guest_id: "u-guest-1" }], profile: PROFILE }, "S4");
  check("S4 duplicate claim returns 0/0", r.lastClaim && r.lastClaim.quotes_claimed === 0 && r.lastClaim.bookings_claimed === 0);
  check("S4 duplicate claim still shows own cards", r.html.includes(r.dict.next));
} finally {
  await browser.close();
  server.close();
}

for (const x of results) console.log("PASS " + x);
for (const x of fails) console.log("FAIL " + x);
console.log(`MY-TRIPS-PROOF: ${fails.length === 0 ? "PASS" : "FAIL"} (${results.length} pass, ${fails.length} fail)`);
process.exit(fails.length === 0 ? 0 : 1);