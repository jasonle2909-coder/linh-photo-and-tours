SOURCE ACQUISITION — findings and blocker (Part 2, 2026-12-17)

Target source (from order): the approved public copy
https://muse.ai/s/linh-photo-and-tours-live-site-xcv6x0xt4qvxkio/a_UhSDc_p_ZqkBq5Qo25pCJaw4CrRPAoT0SZRan-_fw

WHAT WAS TRIED
1. curl (browser UA) of the muse.ai share URL -> 200, ~49 KB, but it is the Meta AI "muse.ai"
   Next.js app shell only. No site sections (About/Testimonial/Book = 0 hits), no images,
   no base64. Only the iframe URL + a preview image are embedded.
2. Browser render of the share URL -> page shows only wrapper text
   ("Linh Photo and Tours Live Site / Content is user generated and unverified / Sign up").
   The real site is loaded in a CROSS-ORIGIN iframe:
   https://xcv6x0xt4qvxkio.cf.metaaiusercontent.com/index.html?hatch_share=...&share_key=...
   Same-origin policy blocks reading that iframe's DOM from the parent.
3. Opening the iframe URL standalone -> HTTP 302 redirect back to the muse.ai share page.
   The site assets are only served inside the muse.ai context.
4. Inspected the large inline RSC/flight script (31 KB) -> contains only the iframe URL and
   preview image, not the site content.
5. Searched the machine for Rachel's 29 MB single-file export (filenames *linh*,
   *photo-and-tours*; large .html) -> NOT present on C:\Users\Paul or E:\.

6. curl the OOIF URL with Referer: https://muse.ai/ -> HTTP 302 to
   https://xcv6x0xt4qvxkio.cf.metaaiusercontent.com/__hatch/read-session?hatch_read=<token>
   &hatch_return=/index.html  — a Meta "hatch read-session" ACCESS gate. The site is only
   served after completing that session handshake (browser context/cookies), so plain
   fetching cannot retrieve it. CDP Target.getTargets confirms the iframe is an out-of-process
   iframe target; the harness cannot evaluate inside it without a per-target session.

CONCLUSION
The approved public copy cannot be scraped into index.html + assets from this machine:
the site is behind a cross-origin, account-gated Meta AI iframe. The rebuild in Part 2
(index.html + separate assets, VI-first/EN, admin editor + background behaviour) cannot
start without a usable source.

WHAT UNBLOCKS PART 2 (any one of):
- Rachel drops her single-file export (29 MB, images-inlined) onto this machine
  (e.g. E:\hermes-inbox\ or the project folder), so it can be split into index.html + assets.
- A direct/ungated URL to the site's HTML + image assets (not the muse.ai wrapper).
- Muse/Linh account access to export or publish the site source.

RAW FETCHES KEPT HERE FOR REFERENCE
_source/muse_raw.html      — muse.ai share shell (browser UA)
_source/site_index.html    — iframe URL result (redirected back to share shell)
_source/flight_script.txt  — inline RSC payload from the wrapper page