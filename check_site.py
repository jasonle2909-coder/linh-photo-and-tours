"""check_site.py — proposal INSERT session hardening gate (order-20261220-110544 lineage).

PASS = index.html contains the proposal session hardening (ensureAdminSession before the
proposal insert, no signOut in the proposal path) and the prior fixes are intact.

Note 2026-12-20 (pending-clear audit, order-20261220-194833): the 110544 hardening work
landed on main under the marker order-20261220-115301 (commit 667d13a, orders
115301+120044), not under a literal 110544 marker; the gate was re-pointed accordingly.
The functional checks below are unchanged.
Run: python check_site.py  (from the project root)
"""
import os
import re
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
HTML = os.path.join(ROOT, "index.html")


def fail(msg):
    print("FAIL:", msg)
    sys.exit(1)


if not os.path.exists(HTML):
    fail("index.html missing")

html = open(HTML, encoding="utf-8").read()

# 1. The hardening marker must exist (proves the change landed).
#    Original gate expected "order-20261220-110544"; the work shipped as 115301+120044
#    (commit 667d13a) under marker "order-20261220-115301". Accept either.
if "order-20261220-110544" not in html and "order-20261220-115301" not in html:
    fail("proposal session hardening marker missing (110544/115301) — change not implemented")

# 2. Locate the abProposalForm region (up to the next top-level function).
start = html.find("function abProposalForm")
if start == -1:
    fail("could not locate abProposalForm")
nxt = html.find("\n      function ", start + 10)
region = html[start:nxt if nxt != -1 else start + 8000]

# 3. ensureAdminSession must run BEFORE the bookings insert in the send handler.
i_ens = region.find("ensureAdminSession")
i_ins = region.find('sb.from("bookings").insert')
if i_ens == -1:
    fail("abProposalForm send handler does not call ensureAdminSession")
if i_ins == -1:
    fail("could not locate the bookings insert inside abProposalForm")
if i_ens > i_ins:
    fail("ensureAdminSession must run BEFORE sb.from(\"bookings\").insert")

# 4. The proposal path must NOT signOut or kick out (orders 104743 + 110544).
if "signOut(" in region or "kickoutToLogin(" in region:
    fail("proposal path must NOT signOut or kick out")

# 5. Prior fixes intact (no regressions).
for marker in [
    "order-20261220-104743",
    "safeErrText",
    "kickoutToLogin",
    "AB_ACTIVE_TAB",
    "adminSessionError",
]:
    if marker not in html:
        fail("regression: marker %s missing" % marker)

# 6. adminSessionError must remain side-effect-free (no signOut inside it).
m2 = re.search(r"function adminSessionError\(msg\)\s*\{.*?\n      \}", html, re.S)
if not m2:
    fail("could not locate adminSessionError")
if "signOut(" in m2.group(0):
    fail("adminSessionError must not call signOut (kickout regression)")

print("PASS: proposal session hardening present (110544 lineage, marker 115301); "
      "no kickout regressions; prior fixes intact.")
sys.exit(0)