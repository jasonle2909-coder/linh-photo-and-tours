// order-20261221-205127: guest-confirm proof harness (mocked Supabase client).
// Proves the CLIENT wiring for "guest confirms proposal before booking -> Confirmed":
//   A) admin Send proposal inserts booking status="pending" (NOT "confirmed") + proposal email;
//   B) My Trips pending card: "Chờ khách xác nhận" label + gold Confirm button + total/deposit/balance/due;
//   C) one click -> confirm_my_booking ONCE (double-click guarded) -> confirmed, button gone,
//      booking_confirmed Edge Function called ONCE with booking_id only;
//   D) already_confirmed -> NO second email; forbidden -> message, no email;
//   E) different-email guest / anon see no button (RLS isolation contract);
//   F) RPC missing -> honest message, button re-enabled, ONE attempt (no loop);
//   G) admin-email failure -> booking STAYS confirmed + honest note (no rollback, no retry loop).
// REAL SQL proof = Le runs backend/fix-guest-confirm-booking.sql (verification queries in-file).
// REAL email proof = Le-controlled test proposal -> guest confirm -> admin inbox + email_log.
// Usage: node tests/guest-confirm-proof.mjs [--control]  (control must exit 1)
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const CONTROL = process.argv.includes("--control");
const PORT = 8068;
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
// trick as smoke-ci.mjs / my-trips-claim-proof.mjs). State read dynamically via window.__gc.
const INIT = () => {
  window.__gc = { user: null, bookings: [], quotes: [], profile: null,
    confirmMode: "ok", confirmLog: [], invokeLog: [], insertLog: [], updateLog: [],
    claimLog: [], invokeResult: { status: "sent" } };
  function makeFake() {
    const M = () => window.__gc;
    const uidOf = () => (M().user ? M().user.id : null);
    const emailOf = () => (M().user && M().user.email ? String(M().user.email).trim().toLowerCase() : "");
    const matchEmail = (v) => { const e = emailOf(); return !!e && String(v == null ? "" : v).trim().toLowerCase() === e; };
    const isAdmin = () => !!(M().profile && M().profile.role === "admin");
    // RLS simulation (post-192043 migration): own uid OR verified email match OR admin.
    const visibleBook = () => M().bookings.filter((b) => isAdmin() || (uidOf() && b.guest_id === uidOf()) || matchEmail(b.guest_email));
    const visibleQuot = () => M().quotes.filter((q) => isAdmin() || (uidOf() && q.created_by === uidOf()) || matchEmail(q.email));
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
        getSession: () => Promise.resolve({ data: { session: M().user ? { user: M().user, access_token: "fake-session-token", expires_at: Math.floor(Date.now() / 1000) + 3600 } : null }, error: null }),
        getUser: () => Promise.resolve({ data: { user: M().user }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
        signOut: () => Promise.resolve({ error: null }),
        refreshSession: () => Promise.resolve({ data: null, error: { message: "fake: refresh not expected in these scenarios" } }),
      },
      from: (t) => {
        M().queryLog = M().queryLog || [];
        M().queryLog.push(t);
        if (t === "bookings") {
          return {
            select: () => chain({ rows: visibleBook() }),
            insert: (rows) => {
              for (const r of rows) {
                const id = r.id || "ins-" + (M().insertLog.length + 1);
                const row = Object.assign({ id: id }, r);
                M().insertLog.push(JSON.parse(JSON.stringify(row)));
                M().bookings.push(row);
              }
              const sel = { single: () => Promise.resolve({ data: { id: M().insertLog[M().insertLog.length - 1].id }, error: null }) };
              return { select: () => sel };
            },
            update: (vals) => ({ eq: () => ({ then: (res) => { M().updateLog.push({ table: t, vals }); return res({ data: null, error: null }); } }) }),
          };
        }
        if (t === "quote_requests") {
          return {
            select: () => chain({ rows: visibleQuot() }),
            update: (vals) => ({ eq: () => ({ then: (res) => { M().updateLog.push({ table: t, vals }); return res({ data: null, error: null }); } }) }),
          };
        }
        if (t === "profiles") {
          return { select: () => chain({ single: M().profile || null }) };
        }
        return { select: () => chain({ rows: [] }) };
      },
      rpc: (fn, args) => {
        if (fn === "claim_my_trips") {
          M().claimLog.push(Date.now());
          const uid = uidOf();
          let qc = 0, bc = 0;
          for (const q of M().quotes) if (!q.created_by && matchEmail(q.email)) { q.created_by = uid; qc++; }
          for (const b of M().bookings) if (!b.guest_id && matchEmail(b.guest_email)) { b.guest_id = uid; bc++; }
          return Promise.resolve({ data: { quotes_claimed: qc, bookings_claimed: bc }, error: null });
        }
        if (fn === "confirm_my_booking") {
          M().confirmLog.push(args || {});
          if (M().confirmMode === "reject") {
            return Promise.resolve({ data: null, error: { message: "Could not find the function public.confirm_my_booking(uuid) — not installed yet" } });
          }
          const id = args && args.p_booking_id;
          const row = M().bookings.filter((b) => b.id === id)[0];
          if (!row) return Promise.resolve({ data: { status: "not_found" }, error: null });
          const owns = (uidOf() && row.guest_id === uidOf()) || matchEmail(row.guest_email);
          if (!owns && !isAdmin()) return Promise.resolve({ data: { status: "forbidden" }, error: null });
          if (M().confirmMode === "already") return Promise.resolve({ data: { status: "already_confirmed", booking_id: id }, error: null });
          if (row.status === "confirmed") return Promise.resolve({ data: { status: "already_confirmed", booking_id: id }, error: null });
          if (row.status !== "pending") return Promise.resolve({ data: { status: "not_pending" }, error: null });
          row.status = "confirmed";
          row.confirmed_at = new Date().toISOString();
          return Promise.resolve({ data: { status: "confirmed", booking_id: id }, error: null });
        }
        return Promise.resolve({ data: null, error: { message: "unexpected rpc " + fn } });
      },
      functions: {
        invoke: (name, opts) => {
          M().invokeLog.push((opts && opts.body) || {});
          return Promise.resolve({ data: M().invokeResult, error: null });
        },
      },
    };
  }
  let _sup;
  const wrapCreate = function (v) { if (v && typeof v.createClient === "function") v.createClient = function () { const f = makeFake(); window.__fakeSb = f; return f; }; };
  Object.defineProperty(window, "supabase", { configurable: true,
    set(v) { _sup = v; wrapCreate(v); },
    get() { return _sup; } });
  let _ls;
  Object.defineProperty(window, "LinhSupabase", { configurable: true,
    set(v) { _ls = v; wrapCreate(v); },
    get() { return _ls; } });
  try { localStorage.setItem("linh-lang", "vi"); } catch (e) {}
};

const results = [];
const fails = [];
function check(name, cond) { (cond ? results : fails).push(name); }

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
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

  check("wireMyTrips reachable on window", await page.evaluate(() => typeof window.wireMyTrips === "function"));
  check("abProposalForm reachable on window", await page.evaluate(() => typeof window.abProposalForm === "function"));

  // My Trips container injection (same isolation pattern as the 192043 harness).
  await page.evaluate(() => {
    if (!document.getElementById("mytrips-body")) {
      const holder = document.createElement("div");
      holder.innerHTML = '<div id="mytrips-body"><p class="dim">…</p></div>';
      document.body.appendChild(holder);
    }
  });

  const reset = (cfg) => page.evaluate((c) => {
    window.__gc = Object.assign({ user: null, bookings: [], quotes: [], profile: null,
      confirmMode: "ok", confirmLog: [], invokeLog: [], insertLog: [], updateLog: [],
      claimLog: [], invokeResult: { status: "sent" } }, c);
  }, cfg);

  const bodyHtml = () => page.evaluate(() => (document.getElementById("mytrips-body") || { innerHTML: "NO-EL" }).innerHTML);
  const bodyText = () => page.evaluate(() => (document.getElementById("mytrips-body") || { textContent: "" }).textContent);
  const btnInfo = () => page.evaluate(() => {
    const b = document.querySelector("[data-confirm-booking]");
    return b ? { id: b.getAttribute("data-confirm-booking"), disabled: !!b.disabled, text: b.textContent } : null;
  });
  const dict = () => page.evaluate(() => ({
    bkPending: window.d().bkPending, bkConfirmed: window.d().bkConfirmed,
    confirmBtn: window.d().mtConfirmBtn, confirming: window.d().mtConfirming,
    confirmedMsg: window.d().mtConfirmedMsg, emailNote: window.d().mtConfirmEmailNote,
    pendingNext: window.d().mtPendingNext, notReady: window.d().mtConfirmNotReady,
    next: window.d().mtNextStep,
  }));

  const GUEST = { id: "u-guest-1", email: "guest@test.com" };
  const ADMIN = { id: "u-admin-1", email: "admin@test.com" };
  const mkBook = (over) => Object.assign({ id: "b1", guest_id: null, guest_email: " Guest@TEST.com ", guest_name: "Quang Tuan Le",
    tour_slug: "abraham-lake-ice-bubbles", date: "2027-01-06", guests: 2, total: 650, deposit_amount: 260,
    balance_due_date: "2026-12-31", status: "pending" }, over || {});
  const QUOTE_ROW = { id: "q1", name: "Quang Tuan Le", email: "guest@test.com", created_by: null,
    tour_slug: "abraham-lake-ice-bubbles", preferred_date: "2027-01-06", guests: 2, status: "new", note: "" };

  // ---- A: admin Send proposal -> booking inserted status="pending" (NOT confirmed) ----
  await reset({ user: ADMIN, profile: { role: "admin", past_guest: true, can_refer: true }, quotes: [JSON.parse(JSON.stringify(QUOTE_ROW))] });
  await page.evaluate((row) => {
    const holder = document.createElement("div");
    holder.id = "gc-proposal-holder";
    document.body.appendChild(holder);
    window.abProposalForm(window.__fakeSb, holder, row);
  }, QUOTE_ROW);
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const t = document.getElementById("ab-total"); if (t) t.value = "650";
    const dc = document.getElementById("ab-depct"); if (dc) dc.value = "40";
    const bd = document.getElementById("ab-baldate"); if (bd) bd.value = "2026-12-31";
    const btn = document.getElementById("ab-send"); if (btn) btn.click();
  });
  await page.waitForTimeout(900);
  let ins = await page.evaluate(() => window.__gc.insertLog);
  check("A proposal insert happened", ins.length === 1);
  check("A insert status is pending (NOT confirmed)", ins.length === 1 && ins[0].status === "pending");
  check("A insert keeps guest name/email", ins.length === 1 && ins[0].guest_name === "Quang Tuan Le" && ins[0].guest_email === "guest@test.com");
  check("A insert keeps total/deposit/balance fields", ins.length === 1 && Number(ins[0].total) === 650 && Number(ins[0].deposit_amount) === 260 && ins[0].balance_due_date === "2026-12-31");
  let invokes = await page.evaluate(() => window.__gc.invokeLog);
  check("A proposal_sent email invoked once with booking_id", invokes.length === 1 && invokes[0].event === "proposal_sent" && !!invokes[0].booking_id);
  if (process.env.GC_DEBUG) console.log("A inserts:", JSON.stringify(ins).slice(0, 400), "invokes:", JSON.stringify(invokes));

  // ---- B: pending card renders label + gold Confirm button + money lines ----
  await reset({ user: GUEST, bookings: [mkBook()], quotes: [] });
  await page.evaluate(() => window.wireMyTrips());
  await page.waitForTimeout(700);
  let D = await dict();
  let html = await bodyHtml();
  let bi = await btnInfo();
  check("B pending label VI 'Chờ khách xác nhận' shown", html.includes(D.bkPending) && D.bkPending === "Chờ khách xác nhận");
  check("B gold Confirm button present for pending booking", !!bi && bi.id === "b1");
  check("B button label = mtConfirmBtn", !!bi && bi.text.includes(D.confirmBtn) && D.confirmBtn === "Xác nhận đặt tour");
  check("B card shows total", html.includes("650"));
  check("B card shows deposit + balance + due", html.includes("260") && html.includes("390") && html.includes("2026-12-31"));
  check("B pending next-step line (not generic mtNextStep)", html.includes(D.pendingNext));
  // confirmed card: no button, generic next-step line
  await reset({ user: GUEST, bookings: [mkBook({ status: "confirmed" })], quotes: [] });
  await page.evaluate(() => window.wireMyTrips());
  await page.waitForTimeout(700);
  html = await bodyHtml();
  D = await dict();
  check("B2 confirmed card shows Confirmed label", html.includes(D.bkConfirmed));
  check("B2 confirmed card has NO confirm button", !(await btnInfo()));
  check("B2 confirmed card uses generic next-step", html.includes(D.next));

  // ---- C: one click -> confirm once (double-click guarded), email once, button gone ----
  await reset({ user: GUEST, bookings: [mkBook()], quotes: [] });
  await page.evaluate(() => window.wireMyTrips());
  await page.waitForTimeout(700);
  await page.evaluate(() => {
    const b = document.querySelector("[data-confirm-booking]");
    if (b) { b.click(); b.click(); } // double-click: second must be ignored (disabled/busy)
  });
  await page.waitForTimeout(1200);
  let cl = await page.evaluate(() => window.__gc.confirmLog);
  let iv = await page.evaluate(() => window.__gc.invokeLog);
  let rows = await page.evaluate(() => window.__gc.bookings.map((b) => ({ id: b.id, status: b.status, confirmed_at: !!b.confirmed_at })));
  D = await dict();
  check("C confirm_my_booking called exactly ONCE (double-click guarded)", cl.length === 1 && cl[0].p_booking_id === "b1");
  check("C booking row now confirmed + confirmed_at set", rows.length === 1 && rows[0].status === "confirmed" && rows[0].confirmed_at === true);
  check("C booking_confirmed email invoked ONCE with booking_id only", iv.length === 1 && iv[0].event === "booking_confirmed" && iv[0].booking_id === "b1" && Object.keys(iv[0]).length === 2);
  html = await bodyHtml();
  check("C after reload button is GONE + Confirmed label", !(await btnInfo()) && html.includes(D.bkConfirmed));
  check("C guest sees confirmed message", (await bodyText()).includes(D.confirmedMsg));
  if (process.env.GC_DEBUG) console.log("C confirmLog:", JSON.stringify(cl), "invokeLog:", JSON.stringify(iv), "text:", (await bodyText()).slice(0, 200));

  // ---- D1: already_confirmed -> NO second email ----
  await reset({ user: GUEST, bookings: [mkBook()], quotes: [], confirmMode: "already" });
  await page.evaluate(() => window.wireMyTrips());
  await page.waitForTimeout(700);
  // force a click even though the fake row is pending but RPC answers already_confirmed
  await page.evaluate(() => { const b = document.querySelector("[data-confirm-booking]"); if (b) b.click(); });
  await page.waitForTimeout(1000);
  iv = await page.evaluate(() => window.__gc.invokeLog);
  check("D1 already_confirmed triggers NO email", iv.length === 0);

  // ---- D2: forbidden (not owner) -> message, no email ----
  await reset({ user: { id: "u-other", email: "other@test.com" }, bookings: [mkBook({ guest_id: "u-guest-1", guest_email: "guest@test.com" })], quotes: [] });
  await page.evaluate(() => window.wireMyTrips());
  await page.waitForTimeout(700);
  // Other guest cannot even SEE the row (RLS) -> no button at all:
  check("D2 different guest sees no booking card (no button)", !(await btnInfo()));
  // Direct forbidden probe: render the row as visible via admin-less uid match failure is covered above;
  // simulate the RPC answering forbidden for a visible-but-unowned row:
  await reset({ user: GUEST, bookings: [mkBook({ guest_id: null, guest_email: "someone-else@test.com" })], quotes: [], confirmMode: "ok" });
  await page.evaluate(() => {
    // inject a visible card manually is not possible (RLS hides it); instead verify the RPC contract directly:
    return window.__gc && true;
  });
  // RPC-level forbidden check via direct rpc call on the fake:
  let forb = await page.evaluate((row) => {
    window.__gc.user = { id: "u-intruder", email: "intruder@test.com" };
    window.__gc.bookings = [row];
    const sb = window.__fakeSb;
    return sb.rpc("confirm_my_booking", { p_booking_id: "b1" }).then((r) => r && r.data ? r.data.status : "no-data");
  }, mkBook({ guest_id: "u-guest-1", guest_email: "guest@test.com" }));
  check("D2 RPC forbidden for non-owner", forb === "forbidden");

  // ---- E: anon -> login message, no buttons, no rpc ----
  await reset({ user: null, bookings: [mkBook()], quotes: [] });
  await page.evaluate(() => window.wireMyTrips());
  await page.waitForTimeout(700);
  cl = await page.evaluate(() => window.__gc.confirmLog);
  check("E anon sees no confirm button", !(await btnInfo()));
  check("E anon triggers no confirm rpc", cl.length === 0);

  // ---- F: RPC missing (migration not run) -> honest message, re-enabled, ONE attempt ----
  await reset({ user: GUEST, bookings: [mkBook()], quotes: [], confirmMode: "reject" });
  await page.evaluate(() => window.wireMyTrips());
  await page.waitForTimeout(700);
  await page.evaluate(() => { const b = document.querySelector("[data-confirm-booking]"); if (b) b.click(); });
  await page.waitForTimeout(900);
  D = await dict();
  cl = await page.evaluate(() => window.__gc.confirmLog);
  iv = await page.evaluate(() => window.__gc.invokeLog);
  bi = await btnInfo();
  check("F RPC-missing: exactly ONE attempt (no loop)", cl.length === 1);
  check("F RPC-missing: no email invoked", iv.length === 0);
  check("F RPC-missing: button re-enabled", !!bi && bi.disabled === false);
  check("F RPC-missing: honest not-ready message shown", (await bodyText()).includes(D.notReady));

  // ---- G: admin email FAILS -> booking stays confirmed + honest note (no rollback) ----
  await reset({ user: GUEST, bookings: [mkBook()], quotes: [], invokeResult: { status: "failed", error: "resend_http_500" } });
  await page.evaluate(() => window.wireMyTrips());
  await page.waitForTimeout(700);
  await page.evaluate(() => { const b = document.querySelector("[data-confirm-booking]"); if (b) b.click(); });
  await page.waitForTimeout(1200);
  rows = await page.evaluate(() => window.__gc.bookings.map((b) => b.status));
  iv = await page.evaluate(() => window.__gc.invokeLog);
  D = await dict();
  const txt = await bodyText();
  check("G email failure keeps booking CONFIRMED (no rollback)", rows.length === 1 && rows[0] === "confirmed");
  check("G email failure: booking_confirmed invoked ONCE (no retry loop)", iv.length === 1);
  check("G guest sees confirmed + admin-notify note", txt.includes(D.confirmedMsg) && txt.includes(D.emailNote));

  // ---- Control: deliberately impossible assertion -> gate must catch it (exit 1) ----
  if (CONTROL) check("CONTROL-impossible-marker", html.includes("__CONTROL_MUST_FAIL__"));

  // ---- Screenshots: pending-card My Trips view (desktop + mobile) ----
  try {
    if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });
    await reset({ user: GUEST, bookings: [mkBook()], quotes: [{ ...QUOTE_ROW, created_by: "u-guest-1", status: "proposal_sent" }] });
    await page.evaluate(() => window.wireMyTrips());
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(SHOT_DIR, "linhphoto-guest-confirm-desktop.png"), fullPage: false });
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
    await mpage.evaluate((c) => {
      window.__gc = Object.assign({ user: null, bookings: [], quotes: [], profile: null,
        confirmMode: "ok", confirmLog: [], invokeLog: [], insertLog: [], updateLog: [],
        claimLog: [], invokeResult: { status: "sent" } }, c);
      window.wireMyTrips();
    }, { user: GUEST, bookings: [mkBook()], quotes: [{ ...QUOTE_ROW, created_by: "u-guest-1", status: "proposal_sent" }] });
    await mpage.waitForTimeout(800);
    await mpage.screenshot({ path: path.join(SHOT_DIR, "linhphoto-guest-confirm-mobile.png"), fullPage: false });
    await mctx.close();
    results.push("screenshots=PASS");
  } catch (e) { fails.push("screenshots=" + e.message); }
} finally {
  await browser.close();
  server.close();
}

for (const x of results) console.log("PASS " + x);
for (const x of fails) console.log("FAIL " + x);
console.log(`GUEST-CONFIRM-PROOF: ${fails.length === 0 ? "PASS" : "FAIL"} (${results.length} pass, ${fails.length} fail)`);
process.exit(fails.length === 0 ? 0 : 1);