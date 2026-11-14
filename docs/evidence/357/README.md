# HTML view evidence for #357

The PNGs show read-only live `capacity --project i247 --format json` and
`board --project i247 --format json` observations captured on 2026-11-13 UTC.
The owner report combines those saved snapshots; no delivery receipts were
supplied, which the Summary explicitly reports. No additional observation or
write is performed by rendering the owner report.

Each view is rendered with T3 theme variables in dark and light appearances,
at 1000 CSS pixels wide. Screenshots show the initial Summary tab for multipart
views. Keyboard navigation and the script-free fallback are exercised in tests.
The capacity data may include last-known observations; their freshness remains
visible. The header marks rendering time; provider observation times remain
separately visible with absolute timestamps on hover.
