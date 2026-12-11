# MiniShare 0.2.4 — 5 GB per-file limit

Release date: 2026-12-11.

## Behavior

- A file larger than 5 GiB (`5 * 1024**3 = 5,368,709,120` bytes, shown as
  "5.0 GB" by MiniShare) is rejected as soon as it is selected, dropped or chosen
  for a Chat attachment.
- The app shows: `Tệp vượt giới hạn 5 GB: <name>. Không thêm vào hàng đợi.`
  It is not added to the journal or queue, and no MEGA transfer/quota is used.
- Exactly 5 GiB is accepted; 5 GiB + 1 byte is rejected.
- A mixed selection keeps the valid files and skips only the oversized ones.
  Retrying an older task is subject to the same check.
- The Add menu shows `Tối đa 5 GB mỗi tệp`.
- Limit is shared by the Web client, Neon backend metadata validation, recovery
  metadata and the legacy Rust model; a test fails if those values drift.

## Verification

- Web/logic: 67 passed, including immediate blocking, mixed selections, the exact
  boundary and a source-sync test across Web/backend/Rust.
- Backend: 14 passed, including the 5 GiB boundary and rejection above it.
- Rust: 11 passed (2 unit + 9 SQLite/backend).
- Preview: oversized file produced the error toast, queue/journal stayed empty and
  no horizontal overflow at the preview viewport.
- Backend deployed to Neon Functions `miniapi`, branch `production`, on 2026-12-11;
  `/v1/setup/status` returned `configured:true, mode:neon-postgres`.

## Artifacts

- Desktop: `release/MiniShareMega.exe`, 14,089,216 bytes, SHA-256
  `A322F5CDCC2FB0F841447AD3BF103035DC62539058319E1222E235E63572AFC1`.
- Android: `release/MiniShareMega.apk`, 17,070,516 bytes, SHA-256
  `AC3E6C3369C0FDAF5C0DD05D32F09AB32002DBC85EF21EF86F4AF91A38AF7992`;
  versionName 0.2.4, versionCode 2004, ARM64, minimum API 29.
- APK v3 signature and 16 KiB ZIP alignment verified with the existing local test
  certificate. Real-device installation and in-place update acceptance still pending.

## Publication

Published 2026-12-11 as GitHub release `v0.2.4`. Remote asset digests matched the
local SHA-256 values, the signed feed verified against the pinned public key, Pages
served version 0.2.4, and retention is `v0.2.4`/`v0.2.3`/`v0.2.2`. The 0.2.4
Desktop launch test was skipped while the user's copy was open in the previous
session; install/update acceptance on real devices remains pending.
