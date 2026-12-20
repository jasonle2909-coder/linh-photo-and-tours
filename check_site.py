"""check_site.py — order-20261220-110544: proposal INSERT session hardening gate.

PASS = index.html contains the 110544 change (ensureAdminSession before the proposal
insert, no signOut in the proposal path) and the prior fixes are intact.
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

# 1. The 110544 marker must exist (proves the change landed).
if "order-20261220-110544" not in html:
    fail("marker order-20261220-110544 missing — proposal session hardening not implemented")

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

print("PASS: order-20261220-110544 proposal session hardening present; no kickout "
      "regressions; prior fixes intact.")
sys.exit(0)