// tests/email-tour-name-proof.mjs — order-20261221-220205
// Emails must show tour DISPLAY names, never raw slugs (evidence: "portraits-in-the-rockies").
// Proves the shared tourDisplayName() used by new_quote_admin, proposal_sent/resend_proposal and
// booking_confirmed_admin: DB tours table first (VI preferred) -> synced map -> Title-Case prettify.
// No emails sent, no network, no secrets. --control must FAIL (exit 1) on a deliberate bad assertion.
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = new URL("../supabase/functions/send-linh-email/index.ts", import.meta.url);
const INDEX_HTML = new URL("../index.html", import.meta.url);
const src = readFileSync(SRC, "utf8");
const CONTROL = process.argv.includes("--control");

let passed = 0, failed = 0;
function check(name, ok, detail = "") {
  if (ok) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.log(`FAIL ${name}${detail ? " — " + detail : ""}`); }
}

// --- extract the helper region (marker-delimited) and import it via Node type stripping ---
const startMark = "// --- TOUR NAME HELPERS (order-20261221-220205)";
const endMark = "// --- END TOUR NAME HELPERS ---";
const si = src.indexOf(startMark), ei = src.indexOf(endMark);
if (si < 0 || ei < 0 || ei <= si) { console.error("harness: helper markers missing in index.ts"); process.exit(2); }
const region = src.slice(si, ei);
const tmp = join(tmpdir(), `tour-name-helpers-${process.pid}.ts`);
writeFileSync(tmp, region + "\nexport { tourDisplayName, prettifySlug, TOUR_NAME_MAP };\n", "utf8");
let mod;
try { mod = await import(pathToFileURL(tmp).href); }
catch (e) { console.error("harness: import failed:", e.message); process.exit(2); }
finally { try { unlinkSync(tmp); } catch { /* best effort */ } }
const { tourDisplayName, prettifySlug, TOUR_NAME_MAP } = mod;

// --- fake admin client: configurable tours-table outcome ---
function fakeAdmin(row, throws) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            if (throws) throw new Error("relation does not exist");
            return { data: row };
          },
        }),
      }),
    }),
  };
}

// A: tours table empty -> synced map name for the evidence slug
check("A: empty table + portraits slug -> map name",
  await tourDisplayName(fakeAdmin(null), "portraits-in-the-rockies") === "Portraits in the Rockies");

// B: DB row with VI name -> VI preferred
check("B: DB name_vi preferred",
  await tourDisplayName(fakeAdmin({ name_vi: "Chân dung ở Rockies", name_en: "Portraits in the Rockies" }), "portraits-in-the-rockies") === "Chân dung ở Rockies");

// C: DB row with EN only -> EN name
check("C: DB name_en used when no VI",
  await tourDisplayName(fakeAdmin({ name_vi: null, name_en: "Portraits in the Rockies" }), "portraits-in-the-rockies") === "Portraits in the Rockies");

// D: table missing (query throws) -> synced map name
check("D: table throw -> map name",
  await tourDisplayName(fakeAdmin(null, true), "toronto-autumn") === "Toronto in Autumn Colour");

// E: unknown slug -> prettified Title Case, small words lowercase
check("E: unknown slug prettified",
  await tourDisplayName(fakeAdmin(null), "custom-tour-2027") === "Custom Tour 2027");

// F: prettify rules — order's exact example + small-word handling
check("F1: prettify portraits-in-the-rockies", prettifySlug("portraits-in-the-rockies") === "Portraits in the Rockies");
check("F2: prettify old-quebec-winter (no 'in' in slug)", prettifySlug("old-quebec-winter") === "Old Quebec Winter");
let f3ok = true;
for (const s of Object.keys(TOUR_NAME_MAP)) {
  const name = await tourDisplayName(fakeAdmin(null), s);
  if (name.includes(s)) { f3ok = false; break; }
}
check("F3: no raw slug ever returned for known tours", f3ok);

// G: empty/null slug -> em dash (unchanged behaviour)
check("G: empty slug -> em dash",
  (await tourDisplayName(fakeAdmin(null), "")) === "—" && (await tourDisplayName(fakeAdmin(null), null)) === "—");

// H: all three call sites use the helper; no raw-slug fallbacks remain in source
check("H1: new_quote_admin uses helper", src.includes("const tourName = await tourDisplayName(admin, q.tour_slug);"));
check("H2: booking_confirmed uses helper", (src.match(/const tourName = await tourDisplayName\(admin, booking\.tour_slug\);/g) || []).length >= 1
  && src.includes('bookingConfirmedAdminEmail({'));
check("H3: proposal uses helper", src.includes("const tourName = await tourDisplayName(admin, booking.tour_slug);")
  && src.includes("proposalEmail({"));
check("H4: no raw-slug fallbacks left", !/\|\| q\.tour_slug/.test(src) && !/\|\| booking\.tour_slug/.test(src)
  && !/tour_slug \|\| "—"/.test(src));

// I: SYNC CHECK — every TOURS slug in index.html must be in the map (keep-in-sync rule)
const html = readFileSync(INDEX_HTML, "utf8");
const pairs = [...html.matchAll(/slug:\s*"([a-z0-9-]+)",\s*name:\s*"([^"]+)"/g)];
const siteSlugs = new Map();
for (const m of pairs) if (!siteSlugs.has(m[1])) siteSlugs.set(m[1], m[2]);
check("I1: map covers every site tour slug", [...siteSlugs.keys()].every((s) => TOUR_NAME_MAP[s] !== undefined),
  "missing: " + [...siteSlugs.keys()].filter((s) => TOUR_NAME_MAP[s] === undefined).join(", "));
check("I2: map values match site names", [...siteSlugs.entries()].every(([s, n]) => TOUR_NAME_MAP[s] === n));

console.log(`\n${passed}/${passed + failed} passed`);
if (CONTROL) check("CONTROL: intentional failure — raw slug must NOT be expected", prettifySlug("portraits-in-the-rockies") === "portraits-in-the-rockies");
process.exit(failed ? 1 : 0);