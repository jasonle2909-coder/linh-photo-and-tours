// order-20261220-220617: CI lint — extract inline <script> blocks from index.html
// and run `node --check` on each. No secrets, no network, no site changes.
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";

const htmlPath = path.join(process.cwd(), "index.html");
const html = readFileSync(htmlPath, "utf8");
const re = /<script([^>]*)>([\s\S]*?)<\/script>/gi;
const dir = mkdtempSync(path.join(tmpdir(), "lint-inline-"));
let m, n = 0, fails = 0;
while ((m = re.exec(html)) !== null) {
  const attrs = m[1] || "";
  const body = m[2];
  if (/\bsrc\s*=/i.test(attrs)) continue;
  const t = attrs.match(/type\s*=\s*["']?([^"'\s>]+)/i);
  if (t && !/^(text\/javascript|module|application\/javascript)$/i.test(t[1])) continue;
  if (!body.trim()) continue;
  n++;
  const f = path.join(dir, `block-${n}.js`);
  writeFileSync(f, body);
  try {
    execFileSync(process.execPath, ["--check", f], { stdio: "pipe" });
  } catch (e) {
    fails++;
    console.error(`LINT FAIL inline block ${n}: ${String((e && e.stderr) || e).slice(0, 500)}`);
  }
}
console.log(`lint-inline: ${n} inline script blocks checked, ${fails} failure(s)`);
process.exit(fails ? 1 : 0);
