// supabase/functions/send-linh-email/index.ts
// Linh Photo and Tours — transactional email (proposal + admin new-quote notification).
// Events: proposal_sent | new_quote_admin | resend_proposal | referral_sent | resend_referral | booking_confirmed.
//
// SECRETS — Le sets these in Supabase Dashboard -> Edge Function secrets. NEVER in code/repo/report/chat:
//   RESEND_API_KEY            (Resend "Sending access" key)
//   EMAIL_FROM                e.g. "Linh Photo & Tours <noreply@linhphoto.ca>"
//   NOTIFICATION_EMAIL        (admin notice recipients; comma/semicolon list OK — order-20261221-181827)
//   NOTIFICATION_EMAILS       (optional; list takes precedence over NOTIFICATION_EMAIL when present)
//   REPLY_TO_EMAIL            (optional; reply-to for proposal emails)
//   SUPABASE_SERVICE_ROLE_KEY (used to write email_log / fetch rows bypassing RLS)
// SUPABASE_URL and SUPABASE_ANON_KEY are injected automatically by the runtime.
//
// Security: recipient/subject/body are NEVER taken from the client. Only ids are accepted;
// booking/quote/guest/tour are fetched server-side. Admin role is verified server-side for
// proposal_sent / resend_proposal. Idempotent per event+entity. No API key/JWT/token/magic link is logged.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.120.1";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const EMAIL_FROM = Deno.env.get("EMAIL_FROM") ?? "";
const NOTIFICATION_EMAIL = Deno.env.get("NOTIFICATION_EMAIL") ?? "";
const REPLY_TO_EMAIL = Deno.env.get("REPLY_TO_EMAIL") ?? "";

const SITE = "https://linhphoto.ca";
const ALLOWED_ORIGINS = new Set(["https://linhphoto.ca", "http://localhost:8010"]);

function cors(origin: string): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(origin) ? origin : "null",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
function json(body: unknown, origin: string, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(origin), "Content-Type": "application/json" },
  });
}
function esc(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string
  ));
}
function fmtCAD(n: unknown): string {
  const v = Number(n);
  if (n == null || n === "" || isNaN(v)) return "—";
  return "$" + v.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// --- TOUR NAME HELPERS (order-20261221-220205) — harness extracts between these markers ---
// Emails must show the tour DISPLAY name, never the raw slug (evidence: "portraits-in-the-rockies").
// Source of truth = public.tours (name_vi/name_en), queried server-side first; VI name preferred.
// TOUR_NAME_MAP mirrors the site TOURS data in index.html — KEEP IN SYNC when tours are added or
// renamed there. Only used when the tours table has no usable row for the slug.
const TOUR_NAME_MAP: Record<string, string> = {
  "moraine-lake-sunrise": "Moraine Lake at Sunrise",
  "abraham-lake-ice-bubbles": "Abraham Lake Ice Bubbles",
  "golden-larches": "Golden Larches of the High Valleys",
  "portraits-in-the-rockies": "Portraits in the Rockies",
  "vancouver-coast": "Vancouver Between Ocean and Mountains",
  "toronto-autumn": "Toronto in Autumn Colour",
  "old-montreal": "Old Montreal, Slowly",
  "old-quebec-winter": "Old Quebec in Winter",
};
const SMALL_WORDS = new Set(["in", "the", "of", "and", "a", "an", "at", "by", "for", "to", "on"]);
function prettifySlug(slug: string): string {
  return String(slug).split(/[-_]+/).filter(Boolean).map((w, i) => {
    const lw = w.toLowerCase();
    if (i > 0 && SMALL_WORDS.has(lw)) return lw;
    return lw.charAt(0).toUpperCase() + lw.slice(1);
  }).join(" ");
}
async function tourDisplayName(admin: any, slug: unknown): Promise<string> {
  const s = String(slug == null ? "" : slug).trim();
  if (!s) return "—";
  try {
    const { data: t } = await admin.from("tours").select("name_vi,name_en").eq("slug", s).maybeSingle();
    if (t && (t.name_vi || t.name_en)) return String(t.name_vi || t.name_en);
  } catch { /* tours table may not exist — fall through to map/prettify */ }
  const mapped = TOUR_NAME_MAP[s];
  if (mapped) return mapped;
  return prettifySlug(s);
}
// --- END TOUR NAME HELPERS ---

// ---------- email templates (VI primary; EN supported via lang) ----------
type Lang = "vi" | "en";
function proposalEmail(d: {
  guestName: string; tourName: string; date: string; guests: string;
  total: unknown; depositAmount: unknown; depositPercent: unknown;
  balanceAmount: unknown; balanceDueDate: string; note: string; lang: Lang;
}): { subject: string; html: string; text: string } {
  const vi = d.lang !== "en";
  const L = vi
    ? { subj: "Báo giá tour của bạn — Linh Photo & Tours", greet: "Xin chào", tour: "Tour", date: "Ngày", guests: "Số khách", total: "Tổng giá", dep: "Đặt cọc", bal: "Còn lại", due: "Hạn trả phần còn lại", note: "Ghi chú", trips: "Xem đơn của bạn", next: "Đây là báo giá để bạn xác nhận. Vui lòng xem lại báo giá, đăng nhập và mở My Trips, rồi bấm \"Xác nhận đặt tour\" nếu bạn đồng ý. Nếu đạt, vui lòng hoàn tất đặt cọc theo hướng dẫn Linh gửi riêng. Website này không nhận thanh toán online." } // order-20261221-205127: confirm instruction added
    : { subj: "Your tour quotation — Linh Photo & Tours", greet: "Hello", tour: "Tour", date: "Date", guests: "Guests", total: "Total", dep: "Deposit", bal: "Balance", due: "Balance due date", note: "Note", trips: "View your trips", next: "This is a quotation for you to confirm. Please review the quote, log in, open My Trips and click \"Confirm booking\" if you agree. If it works for you, please complete the deposit as Linh advises separately. This website does not take online payment." }; // order-20261221-205127: confirm instruction added
  const rows = [
    [L.tour, d.tourName], [L.date, d.date || "—"], [L.guests, d.guests || "—"],
    [L.total, fmtCAD(d.total)], [L.dep, `${fmtCAD(d.depositAmount)}${d.depositPercent != null ? " (" + d.depositPercent + "%)" : ""}`],
    [L.bal, fmtCAD(d.balanceAmount)], [L.due, d.balanceDueDate || "—"],
  ].filter((r) => r[1] && r[1] !== "—");
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#121613;">
  <h2 style="color:#121613;">${esc(L.greet)} ${esc(d.guestName)}!</h2>
  <table style="border-collapse:collapse;width:100%;">${rows.map((r) =>
    `<tr><td style="padding:4px 8px;color:#5b6560;">${esc(r[0])}</td><td style="padding:4px 8px;font-weight:600;">${esc(r[1])}</td></tr>`).join("")}</table>
  ${d.note ? `<p style="color:#5b6560;"><strong>${esc(L.note)}:</strong> ${esc(d.note)}</p>` : ""}
  <p>${esc(L.next)}</p>
  <p><a href="${SITE}/#/my-trips" style="display:inline-block;background:#121613;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;">${esc(L.trips)}</a></p>
  <p style="color:#5b6560;font-size:12px;">Linh Photo &amp; Tours · ${SITE}</p></div>`;
  const text = [`${L.greet} ${d.guestName}`, ...rows.map((r) => `${r[0]}: ${r[1]}`), d.note ? `${L.note}: ${d.note}` : "", L.next, `${L.trips}: ${SITE}/#/my-trips`].filter(Boolean).join("\n");
  return { subject: L.subj, html, text };
}
function adminNotificationEmail(q: { name: string; email: string; tourName: string; preferredDate: string; guests: string; lang: Lang }): { subject: string; html: string; text: string } {
  const vi = q.lang !== "en";
  const L = vi
    ? { subj: "Yêu cầu báo giá mới — Linh Photo & Tours", head: "Yêu cầu báo giá mới", name: "Khách", email: "Email", tour: "Tour", date: "Ngày mong muốn", guests: "Số khách", action: "Mở Admin → Quote requests để tạo báo giá." }
    : { subj: "New quote request — Linh Photo & Tours", head: "New quote request", name: "Guest", email: "Email", tour: "Tour", date: "Preferred date", guests: "Guests", action: "Open Admin → Quote requests to make a proposal." };
  const rows = [[L.name, q.name || "—"], [L.email, q.email || "—"], [L.tour, q.tourName || "—"], [L.date, q.preferredDate || "—"], [L.guests, q.guests || "—"]];
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#121613;">
  <h2>${esc(L.head)}</h2>
  <table style="border-collapse:collapse;">${rows.map((r) => `<tr><td style="padding:4px 8px;color:#5b6560;">${esc(r[0])}</td><td style="padding:4px 8px;font-weight:600;">${esc(r[1])}</td></tr>`).join("")}</table>
  <p><a href="${SITE}/#/admin" style="display:inline-block;background:#121613;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;">Admin</a></p></div>`;
  const text = [L.head, ...rows.map((r) => `${r[0]}: ${r[1]}`), L.action].join("\n");
  return { subject: L.subj, html, text };
}

// order-20261221-181629: nominee referral email — VI first, EN second, one email.
function referralNomineeEmail(d: { nomineeName: string; referrerName: string }): { subject: string; html: string; text: string } {
  const subject = "Giới thiệu · Referral — Linh Photo & Tours";
  const ref = d.referrerName && d.referrerName !== "—" ? d.referrerName : "một khách hàng của Linh";
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#121613;">
  <h2>Xin chào ${esc(d.nomineeName)}!</h2>
  <p><strong>${esc(ref)}</strong> đã giới thiệu bạn đến <strong>Linh Photo &amp; Tours</strong>. Bạn có thể xem các tour và gửi yêu cầu báo giá trên website.</p>
  <p><a href="${SITE}" style="display:inline-block;background:#121613;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;">linhphoto.ca</a></p>
  <hr style="border:none;border-top:1px solid #e3e7e4;margin:14px 0;">
  <p><strong>Hello ${esc(d.nomineeName)}!</strong> <strong>${esc(ref)}</strong> referred you to <strong>Linh Photo &amp; Tours</strong>. You can view tours and request a quotation on the website.</p>
  <p><a href="${SITE}" style="display:inline-block;background:#121613;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;">linhphoto.ca</a></p>
  <p style="color:#5b6560;font-size:12px;">Linh Photo &amp; Tours · ${SITE}</p></div>`;
  const text = `Xin chào ${d.nomineeName}!\n${ref} đã giới thiệu bạn đến Linh Photo & Tours. Xem tour và gửi yêu cầu báo giá: ${SITE}\n\n---\n\nHello ${d.nomineeName}!\n${ref} referred you to Linh Photo & Tours. View tours and request a quotation: ${SITE}`;
  return { subject, html, text };
}

// order-20261221-181629: admin notice for a new referral (nominee name/email + referrer + Admin link).
function referralAdminEmail(d: { nomineeName: string; nomineeEmail: string; referrerName: string }): { subject: string; html: string; text: string } {
  const subject = "Giới thiệu mới · New referral — Linh Photo & Tours";
  const rows = [["Người được giới thiệu", d.nomineeName], ["Email", d.nomineeEmail], ["Người giới thiệu", d.referrerName]];
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#121613;">
  <h2>Giới thiệu mới / New referral</h2>
  <table style="border-collapse:collapse;">${rows.map((r) => `<tr><td style="padding:4px 8px;color:#5b6560;">${esc(r[0])}</td><td style="padding:4px 8px;font-weight:600;">${esc(r[1] || "—")}</td></tr>`).join("")}</table>
  <p><a href="${SITE}/#/admin" style="display:inline-block;background:#121613;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;">Admin → Referrals</a></p></div>`;
  const text = ["Giới thiệu mới / New referral", ...rows.map((r) => `${r[0]}: ${r[1] || "—"}`), "Mở Admin → Referrals / Open Admin → Referrals"].join("\n");
  return { subject, html, text };
}

// order-20261221-205127: admin notice that a guest confirmed a booking — VI first, EN second, one email.
function bookingConfirmedAdminEmail(d: { guestName: string; guestEmail: string; tourName: string; date: string; guests: string; total: unknown; depositAmount: unknown; balanceAmount: unknown; balanceDueDate: string }): { subject: string; html: string; text: string } {
  const subject = "Khách đã xác nhận đặt tour · Booking confirmed — Linh Photo & Tours";
  const rows = [
    ["Khách / Guest", d.guestName], ["Email", d.guestEmail], ["Tour", d.tourName],
    ["Ngày / Date", d.date], ["Số khách / Guests", d.guests],
    ["Tổng giá / Total", fmtCAD(d.total)], ["Đặt cọc / Deposit", fmtCAD(d.depositAmount)],
    ["Còn lại / Balance", fmtCAD(d.balanceAmount)], ["Hạn trả phần còn lại / Balance due date", d.balanceDueDate],
  ];
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#121613;">
  <h2>Khách đã xác nhận đặt tour / Booking confirmed</h2>
  <table style="border-collapse:collapse;">${rows.map((r) => `<tr><td style="padding:4px 8px;color:#5b6560;">${esc(r[0])}</td><td style="padding:4px 8px;font-weight:600;">${esc(r[1] || "—")}</td></tr>`).join("")}</table>
  <p><a href="${SITE}/#/admin" style="display:inline-block;background:#121613;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;">Admin → Bookings</a></p></div>`;
  const text = ["Khách đã xác nhận đặt tour / Booking confirmed", ...rows.map((r) => `${r[0]}: ${r[1] || "—"}`), "Mở Admin → Bookings / Open Admin → Bookings"].join("\n");
  return { subject, html, text };
}

// ---------- Resend ----------
async function sendResend(payload: Record<string, unknown>): Promise<{ ok: boolean; messageId?: string; error?: string }> {
  if (!RESEND_API_KEY) return { ok: false, error: "missing_resend_key" };
  if (!EMAIL_FROM) return { ok: false, error: "missing_email_from" };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) return { ok: false, error: `resend_http_${r.status}` };
    return { ok: true, messageId: data?.id };
  } catch (e) {
    return { ok: false, error: "resend_network_or_timeout" };
  } finally { clearTimeout(t); }
}

// ---------- email_log (service client; bypasses RLS) ----------
async function alreadySent(admin: any, eventType: string, entityId: string | null): Promise<boolean> {
  if (!entityId) return false;
  let q = admin.from("email_log").select("id").eq("event_type", eventType);
  if (eventType === "new_quote_admin") q = q.eq("quote_request_id", entityId);
  else q = q.eq("booking_id", entityId);
  const { data, error } = await q.limit(1);
  if (error) return false; // table may not exist yet; do not block send, log below
  return (data || []).length > 0;
}
async function writeLog(admin: any, row: Record<string, unknown>): Promise<string | null> {
  const { error } = await admin.from("email_log").insert(row);
  return error ? String(error.message) : null;
}

// order-20261221-181827: admin notification recipients. NOTIFICATION_EMAILS (list) takes precedence
// over NOTIFICATION_EMAIL; both accept comma/semicolon-separated lists. Trim, validate, dedupe.
// Applies to ALL admin notices (new quote, referral admin, future). Guest/nominee emails are never
// copied into this list; REPLY_TO_EMAIL stays single unless it already safely supports lists.
function adminRecipients(): string[] {
  const primary = (Deno.env.get("NOTIFICATION_EMAILS") ?? "").trim();
  const raw = primary || (Deno.env.get("NOTIFICATION_EMAIL") ?? "");
  const parts = raw.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  const valid = parts.filter((s) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
  return Array.from(new Set(valid.map((s) => s.toLowerCase())));
}

// order-20261221-181629: referral idempotency. Requires backend/fix-email-log-referral.sql
// (email_log.referral_id). If the migration is pending the check degrades to "not sent" —
// the send proceeds and the log error is surfaced — it never blocks a legitimate referral email.
async function alreadySentReferral(admin: any, eventType: string, referralId: string): Promise<boolean> {
  const { data, error } = await admin.from("email_log").select("id").eq("event_type", eventType).eq("referral_id", referralId).limit(1);
  if (error) return false;
  return (data || []).length > 0;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") ?? "";
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, origin, 405);
  if (!ALLOWED_ORIGINS.has(origin)) return json({ error: "origin_not_allowed" }, origin, 403);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: "bad_json" }, origin, 400); }
  const event = String(body.event ?? "");

  // ---- new_quote_admin: guest-triggered (Book Now), sends to configured admin/notification email only. ----
  if (event === "new_quote_admin") {
    const qid = body.quote_request_id ? String(body.quote_request_id) : null;
    if (!qid) return json({ error: "missing_quote_request_id" }, origin, 400);
    if (!SERVICE_KEY) return json({ status: "not_configured", reason: "service_key_missing" }, origin, 200);
    const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: q, error: qErr } = await admin.from("quote_requests").select("*").eq("id", qid).maybeSingle();
    if (qErr || !q) return json({ error: "quote_not_found" }, origin, 404);
    // abuse guard: only notify once per quote
    if (await alreadySent(admin, "new_quote_admin", qid)) return json({ status: "already_sent" }, origin, 200);
    // order-20261221-181827: notification recipients come ONLY from Edge secrets
    // (NOTIFICATION_EMAILS list preferred, else NOTIFICATION_EMAIL list) — never from public
    // settings, never client-controlled. Comma/semicolon lists supported; trimmed/validated/deduped.
    const recipients = adminRecipients();
    if (!recipients.length) {
      await writeLog(admin, { event_type: "new_quote_admin", quote_request_id: qid, recipient: null, status: "failed", error: "notification_email_not_configured" });
      return json({ status: "not_configured", reason: "notification_email_missing" }, origin, 200);
    }
    // order-20261221-220205: display name, never the raw slug (table -> synced map -> prettify).
    const tourName = await tourDisplayName(admin, q.tour_slug);
    const mail = adminNotificationEmail({ name: q.name, email: q.email, tourName, preferredDate: q.preferred_date, guests: q.guests, lang: "vi" });
    const res = await sendResend({ from: EMAIL_FROM, to: recipients, reply_to: REPLY_TO_EMAIL || undefined, subject: mail.subject, html: mail.html, text: mail.text });
    const logErr = await writeLog(admin, { event_type: "new_quote_admin", quote_request_id: qid, recipient: recipients.join(", "), recipient_count: recipients.length, subject: mail.subject, status: res.ok ? "sent" : "failed", sent_at: res.ok ? new Date().toISOString() : null, provider_message_id: res.messageId || null, error: res.ok ? null : String(res.error || "") }); // order-20261220-194833: set sent_at when status='sent'; order-20261221-181827: recipient list + count
    return json({ status: res.ok ? "sent" : "failed", error: res.error || null, admin_notified: res.ok ? recipients.length : 0, log_error: logErr }, origin, 200);
  }

  // ---- proposal_sent / resend_proposal: admin-only. ----
  const authHeader = req.headers.get("authorization") ?? "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "");
  if (!jwt) return json({ error: "unauthenticated" }, origin, 401);
  const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: authHeader } } });
  const { data: ud, error: ue } = await userClient.auth.getUser(jwt);
  if (ue || !ud?.user) return json({ error: "unauthenticated" }, origin, 401);
  const userId = ud.user.id;
  if (!SERVICE_KEY) return json({ error: "service_key_not_configured" }, origin, 500);
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: prof } = await admin.from("profiles").select("role").eq("id", userId).maybeSingle();
  // ---- referral_sent / resend_referral: order-20261221-181629. Authenticated JWT required.
  // The referrer may submit their OWN referral; admin role only for the explicit resend. The
  // recipient is read server-side from the referral row (nominee_email) — never client-controlled
  // (anti-spam-relay: no arbitrary recipient is accepted from the request body).
  if (event === "referral_sent" || event === "resend_referral") {
    const referralId = body.referral_id ? String(body.referral_id) : null;
    if (!referralId) return json({ error: "missing_referral_id" }, origin, 400);
    const { data: row } = await admin.from("referrals").select("*").eq("id", referralId).maybeSingle();
    if (!row) return json({ error: "referral_not_found" }, origin, 404);
    const isAdmin = !!prof && prof.role === "admin";
    if (event === "referral_sent") {
      if (row.referrer_id !== userId) return json({ error: "forbidden_wrong_referrer" }, origin, 403);
      if (await alreadySentReferral(admin, "referral_nominee", referralId)) return json({ status: "already_sent" }, origin, 200);
    } else if (!isAdmin) {
      return json({ error: "forbidden_admin_only" }, origin, 403);
    }
    const nomineeEmail = String(row.nominee_email || "");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(nomineeEmail)) {
      await writeLog(admin, { event_type: "referral_nominee", referral_id: referralId, recipient: null, status: "failed", error: "nominee_email_missing" });
      return json({ status: "failed", error: "nominee_email_missing" }, origin, 200);
    }
    let referrerName = "—";
    if (row.referrer_id) {
      const { data: rp } = await admin.from("profiles").select("full_name").eq("id", row.referrer_id).maybeSingle();
      if (rp && rp.full_name) referrerName = String(rp.full_name);
    }
    const mail = referralNomineeEmail({ nomineeName: row.nominee_name || "there", referrerName });
    const res = await sendResend({ from: EMAIL_FROM, to: [nomineeEmail], reply_to: REPLY_TO_EMAIL || undefined, subject: mail.subject, html: mail.html, text: mail.text });
    // status=contacted ONLY after the nominee email actually sent; failure keeps submitted (retry path).
    if (res.ok) await admin.from("referrals").update({ status: "contacted" }).eq("id", referralId);
    const logErr = await writeLog(admin, { event_type: "referral_nominee", referral_id: referralId, recipient: nomineeEmail, subject: mail.subject, status: res.ok ? "sent" : "failed", sent_at: res.ok ? new Date().toISOString() : null, provider_message_id: res.messageId || null, error: res.ok ? null : String(res.error || "") });
    // Admin notice (best-effort, only after a successful nominee send) — recipients from secrets only.
    let adminNotified = 0;
    let adminLogErr: string | null = null;
    const recipients = adminRecipients();
    if (res.ok && recipients.length) {
      const amail = referralAdminEmail({ nomineeName: row.nominee_name || "—", nomineeEmail, referrerName });
      const ares = await sendResend({ from: EMAIL_FROM, to: recipients, reply_to: REPLY_TO_EMAIL || undefined, subject: amail.subject, html: amail.html, text: amail.text });
      adminNotified = ares.ok ? recipients.length : 0;
      adminLogErr = await writeLog(admin, { event_type: "referral_admin", referral_id: referralId, recipient: recipients.join(", "), recipient_count: recipients.length, subject: amail.subject, status: ares.ok ? "sent" : "failed", sent_at: ares.ok ? new Date().toISOString() : null, provider_message_id: ares.messageId || null, error: ares.ok ? null : String(ares.error || "") });
    }
    return json({ status: res.ok ? "sent" : "failed", error: res.error || null, admin_notified: adminNotified, log_error: logErr, admin_log_error: adminLogErr }, origin, 200);
  }

  // ---- booking_confirmed: order-20261221-205127. The guest confirmed in My Trips via the
  // confirm_my_booking RPC (that RPC already set status='confirmed' — the booking row is NOT
  // modified here). This event ONLY sends the admin notice: recipients come from secrets only,
  // the guest is NEVER emailed, and at most ONE notice per booking, ever.
  if (event === "booking_confirmed") {
    const bookingId = body.booking_id ? String(body.booking_id) : null;
    if (!bookingId) return json({ error: "missing_booking_id" }, origin, 400);
    const { data: booking } = await admin.from("bookings").select("*").eq("id", bookingId).maybeSingle();
    if (!booking) return json({ error: "booking_not_found" }, origin, 404);
    const callerEmail = String(ud.user.email ?? "").trim().toLowerCase();
    const bookingEmail = booking.guest_email ? String(booking.guest_email).trim().toLowerCase() : "";
    const allowed = (!!prof && prof.role === "admin")
      || (!!booking.guest_id && booking.guest_id === userId)
      || (!!bookingEmail && !!callerEmail && bookingEmail === callerEmail);
    if (!allowed) return json({ error: "forbidden_not_owner" }, origin, 403);
    // Idempotency: one admin notice per booking, ever (requires backend/fix-guest-confirm-booking.sql).
    if (await alreadySent(admin, "booking_confirmed_admin", bookingId)) return json({ status: "already_sent" }, origin, 200);
    const recipients = adminRecipients();
    if (!recipients.length) {
      await writeLog(admin, { event_type: "booking_confirmed_admin", booking_id: bookingId, recipient: null, status: "failed", error: "notification_email_not_configured" });
      return json({ status: "not_configured", reason: "notification_email_missing" }, origin, 200);
    }
    // order-20261221-220205: display name, never the raw slug (table -> synced map -> prettify).
    const tourName = await tourDisplayName(admin, booking.tour_slug);
    const balance = booking.total != null ? Number(booking.total) - Number(booking.deposit_amount || 0) : null;
    const mail = bookingConfirmedAdminEmail({
      guestName: booking.guest_name || "—", guestEmail: booking.guest_email || "—", tourName,
      date: booking.date || "—", guests: booking.guests != null ? String(booking.guests) : "—",
      total: booking.total, depositAmount: booking.deposit_amount, balanceAmount: balance,
      balanceDueDate: booking.balance_due_date || "—",
    });
    // Send ONLY to the configured admin recipients — never to the guest.
    const res = await sendResend({ from: EMAIL_FROM, to: recipients, reply_to: REPLY_TO_EMAIL || undefined, subject: mail.subject, html: mail.html, text: mail.text });
    const logErr = await writeLog(admin, { event_type: "booking_confirmed_admin", booking_id: bookingId, recipient: recipients.join(", "), recipient_count: recipients.length, subject: mail.subject, status: res.ok ? "sent" : "failed", sent_at: res.ok ? new Date().toISOString() : null, provider_message_id: res.messageId || null, error: res.ok ? null : String(res.error || "") }); // order-20261221-205127
    return json({ status: res.ok ? "sent" : "failed", error: res.error || null, admin_notified: res.ok ? recipients.length : 0, log_error: logErr }, origin, 200);
  }

  if (event !== "proposal_sent" && event !== "resend_proposal") return json({ error: "unknown_event" }, origin, 400);
  if (!prof || prof.role !== "admin") return json({ error: "forbidden_admin_only" }, origin, 403);
  const bookingId = body.booking_id ? String(body.booking_id) : null;
  const quoteId = body.quote_request_id ? String(body.quote_request_id) : null;
  if (!bookingId && !quoteId) return json({ error: "missing_booking_or_quote_id" }, origin, 400);

  const { data: booking } = bookingId
    ? await admin.from("bookings").select("*").eq("id", bookingId).maybeSingle()
    : { data: null };
  if (!booking) return json({ error: "booking_not_found" }, origin, 404);
  const qRef = booking.quote_request_id || quoteId;
  const { data: quote } = qRef ? await admin.from("quote_requests").select("*").eq("id", qRef).maybeSingle() : { data: null };
  const guestEmail = booking.guest_email || quote?.email || null;
  if (!guestEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(guestEmail)) {
    return json({ error: "guest_email_missing", status: "failed" }, origin, 200);
  }
  const targetBooking = bookingId || booking.id;
  // idempotency (skip when explicit admin resend)
  if (event === "proposal_sent" && await alreadySent(admin, "proposal_sent", targetBooking)) {
    return json({ status: "already_sent" }, origin, 200);
  }
  // order-20261221-220205: display name, never the raw slug (table -> synced map -> prettify).
  const tourName = await tourDisplayName(admin, booking.tour_slug);
  const balance = booking.total != null ? Number(booking.total) - Number(booking.deposit_amount || 0) : null;
  const mail = proposalEmail({
    guestName: booking.guest_name || quote?.name || "there", tourName, date: booking.date || "", guests: String(booking.guests ?? ""),
    total: booking.total, depositAmount: booking.deposit_amount, depositPercent: booking.deposit_percent,
    balanceAmount: balance, balanceDueDate: booking.balance_due_date || "", note: quote?.note || "", lang: "vi",
  });
  const res = await sendResend({ from: EMAIL_FROM, to: [guestEmail], reply_to: REPLY_TO_EMAIL || undefined, subject: mail.subject, html: mail.html, text: mail.text });
  const logErr = await writeLog(admin, {
    event_type: event, booking_id: targetBooking, quote_request_id: qRef || null, recipient: guestEmail,
    subject: mail.subject, status: res.ok ? "sent" : "failed", sent_at: res.ok ? new Date().toISOString() : null, provider_message_id: res.messageId || null, error: res.ok ? null : String(res.error || ""), // order-20261220-194833: set sent_at when status='sent'
  });
  return json({ status: res.ok ? "sent" : "failed", error: res.error || null, log_error: logErr }, origin, 200);
});