# MiniShare 0.2.5 - bulk deletion and recovery hardening

Release date: 2026-12-12. Published as GitHub release `v0.2.5`.

## Changes

- Binary bulk deletion no longer rescans the entire MEGA drive twice per file.
  Acknowledged deletions prune the cached tree; the batch refreshes the catalog once.
- Progress shows the current file/count; an individual failure does not stop the batch.
- Interrupted backend deletions become durable, explicitly retryable tasks.
- Retry revalidates backend deletion intent before touching remote bytes and
  exclusively locks transfers, preventing concurrent upload/download/delete operations.
- Missing cached nodes require a remote rescan before accepting absence. Folder
  deletion always refreshes its children and refuses the managed root.
- An in-flight MEGA refresh cannot reconnect after logout clears its grant.
- Concurrent catalog refresh callers await the same request. Changing folders or
  search clears selection, and failed folder creation offers the correct retry action.

## Verification limits

Web checks: 76 passed, including deletion-intent failure ordering, transfer
exclusion during retry, stale cached absence, logout during tree refresh, and
folder/root deletion guards.

Backend checks: 14 passed. Desktop release unit tests: 6 passed, covering settings,
filename/backend validation and signed-update verification/tamper rejection.

Windows artifact: `release/MiniShareMega.exe`, 14,097,408 bytes, SHA-256
`180294B34F757FCA5CEA98E9DC54D85DA5A74C6A8329CD33A0A2AAB1EC8FA042`.

Android artifact: `release/MiniShareMega.apk`, 17,070,516 bytes, SHA-256
`0ED14EEA0A9F967D4822B0BEB234854A8CDB5D0EA4578F228DB4A7D64719E5B6`.
Package `com.minishare.mega`, versionName 0.2.5, versionCode 2005, ARM64, minimum
API 29. APK v3 signature and 16 KiB ZIP alignment passed with the preserved local
test certificate. A final incremental build confirmed the current sources.

GitHub Actions checks and Pages deployment passed; public `version.json` serves
0.2.5 with release date 2026-12-12.

Publication verified: both uploaded installers matched local SHA-256 values;
`update.json` is Ed25519-signed with the pinned key. Public release assets and
manifest version were rechecked. GitHub Releases and local archives retain
0.2.5 / 0.2.4 / 0.2.3. Real-device acceptance remains pending.

Tests exercise synthetic providers and failure paths, not deletion of the user's
real files. Live bulk deletion, weak-network behavior, Android installation and
cross-machine Windows updates still require acceptance.

No backend schema change or paid deployment is required. User file bytes remain
direct client-to-MEGA traffic. The user's installed executable is not replaced.
