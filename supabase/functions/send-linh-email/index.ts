// supabase/functions/send-linh-email/index.ts
// Linh Photo and Tours — transactional email (proposal + admin new-quote notification).
// Events: proposal_sent | new_quote_admin | resend_proposal.
//
// SECRETS — Le sets these in Supabase Dashboard -> Edge Function secrets. NEVER in code/repo/report/chat:
//   RESEND_API_KEY            (Resend "Sending access" key)
//   EMAIL_FROM                e.g. "Linh Photo & Tours <noreply@linhphoto.ca>"
//   NOTIFICATION_EMAIL        (required for new_quote_admin; recipient is a secret, never stored in public settings)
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

// ---------- email templates (VI primary; EN supported via lang) ----------
type Lang = "vi" | "en";
function proposalEmail(d: {
  guestName: string; tourName: string; date: string; guests: string;
  total: unknown; depositAmount: unknown; depositPercent: unknown;
  balanceAmount: unknown; balanceDueDate: string; note: string; lang: Lang;
}): { subject: string; html: string; text: string } {
  const vi = d.lang !== "en";
  const L = vi
    ? { subj: "Báo giá tour của bạn — Linh Photo & Tours", greet: "Xin chào", tour: "Tour", date: "Ngày", guests: "Số khách", total: "Tổng giá", dep: "Đặt cọc", bal: "Còn lại", due: "Hạn trả phần còn lại", note: "Ghi chú", trips: "Xem đơn của bạn", next: "Đây là báo giá để bạn xác nhận. Nếu đạt, vui lòng hoàn tất đặt cọc theo hướng dẫn Linh gửi riêng. Website này không nhận thanh toán online." }
    : { subj: "Your tour quotation — Linh Photo & Tours", greet: "Hello", tour: "Tour", date: "Date", guests: "Guests", total: "Total", dep: "Deposit", bal: "Balance", due: "Balance due date", note: "Note", trips: "View your trips", next: "This is a quotation for you to confirm. If it works for you, please complete the deposit as Linh advises separately. This website does not take online payment." };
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
    // Notification recipient comes ONLY from the NOTIFICATION_EMAIL Edge secret (set by Le in the
    // Supabase dashboard). Never from public settings — a personal notification email must not be
    // readable by the public.
    const recipient = NOTIFICATION_EMAIL;
    if (!recipient || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient)) {
      await writeLog(admin, { event_type: "new_quote_admin", quote_request_id: qid, recipient: recipient || null, status: "failed", error: "notification_email_not_configured" });
      return json({ status: "not_configured", reason: "notification_email_missing" }, origin, 200);
    }
    const tourName = (await (async () => {
      const { data: t } = q.tour_slug ? await admin.from("tours").select("name_vi,name_en").eq("slug", q.tour_slug).maybeSingle() : { data: null };
      return t ? (t.name_vi || t.name_en || q.tour_slug) : (q.tour_slug || "—");
    })());
    const mail = adminNotificationEmail({ name: q.name, email: q.email, tourName, preferredDate: q.preferred_date, guests: q.guests, lang: "vi" });
    const res = await sendResend({ from: EMAIL_FROM, to: [recipient], reply_to: REPLY_TO_EMAIL || undefined, subject: mail.subject, html: mail.html, text: mail.text });
    const logErr = await writeLog(admin, { event_type: "new_quote_admin", quote_request_id: qid, recipient, subject: mail.subject, status: res.ok ? "sent" : "failed", sent_at: res.ok ? new Date().toISOString() : null, provider_message_id: res.messageId || null, error: res.ok ? null : String(res.error || "") }); // order-20261220-194833: set sent_at when status='sent'
    return json({ status: res.ok ? "sent" : "failed", error: res.error || null, log_error: logErr }, origin, res.ok ? 200 : 200);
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
  if (!prof || prof.role !== "admin") return json({ error: "forbidden_admin_only" }, origin, 403);

  if (event !== "proposal_sent" && event !== "resend_proposal") return json({ error: "unknown_event" }, origin, 400);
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
  let tourName = "—";
  if (booking.tour_slug) {
    const { data: t } = await admin.from("tours").select("name_vi,name_en").eq("slug", booking.tour_slug).maybeSingle();
    tourName = (t && (t.name_vi || t.name_en)) || booking.tour_slug;
  }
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