# Telegram presentation checkpoint (#740)

`before.txt` and `after.txt` contain the exact Telegram HTML returned by the
production `humanDigest` renderer before and after this change, using the same
screenshot-shaped input in `tests/fixtures/notifications/telegram-screenshot.ts`.
The before renderer is from base revision `16fcf742`.

The input transcribes the received natural digest: CPU 61% over 8830 ms,
five-minute load 4.4 on 8 CPUs, available 811448418304 bytes of 983349346304,
and the displayed quota and task facts. Claude's RESET count and Kimi's quota
remain unknown. The input's disk observation is 2026-11-16T22:26:13.514Z;
the human output uses Europe/Moscow. No live values were collected for this
checkpoint and no Telegram message was sent.

The exact output was inspected offline at a 390 CSS pixel message width,
with Telegram HTML headings and line breaks. This is a layout checkpoint,
not a screenshot of Telegram. Telegram client font and emoji rendering can differ.
The next existing natural digest after guarded delivery and activation remains
the owner's separate readability acceptance. This work establishes neither
ongoing transport reliability nor causality for #738 diagnostics.
