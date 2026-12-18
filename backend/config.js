// ============================================================================
// Linh Photo and Tours — Supabase client config (Backend Part C)
// Publishable key is PUBLIC-SAFE (RLS enforced in the database). Never place a
// service_role key or DB password here. Committed locally; do NOT push until
// the schema is applied and Le approves. This part does NOT change the live
// Book Now behavior — it is a wiring stub for Part D.
//
// The site is a static HTML build. Load supabase-js once in index.html before
// this file, e.g.:
//   <script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
//   <script src="backend/config.js"></script>
// (This tag is documentation only. When actually wiring it in Part D, pin an
//  exact version and add integrity="sha384-..." crossorigin="anonymous" so the
//  CDN load is protected by Subresource Integrity.)
// ============================================================================

const SUPABASE_URL = "https://mpilqsbdndwowstzxkit.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_U6Q_H1Uer2kvGU1Y_4IcXA_W-RwMe1Q";

// Create the Supabase client. Requires window.supabase (CDN script above).
function createClient() {
  if (typeof window === "undefined" || !window.supabase) {
    throw new Error(
      "supabase-js not loaded — include the CDN script before config.js."
    );
  }
  return window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
}

// Browser global (static site) + CommonJS export (future build/test use).
if (typeof window !== "undefined") {
  window.LinhSupabase = { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, createClient };
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, createClient };
}