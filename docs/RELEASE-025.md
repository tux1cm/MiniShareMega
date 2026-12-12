# MiniShare 0.2.5 - bulk deletion and recovery hardening

Release date: 2026-12-12. Publication pending artifact verification.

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

Tests exercise synthetic providers and failure paths, not deletion of the user's
real files. Live bulk deletion, weak-network behavior, Android installation and
cross-machine Windows updates still require acceptance.

No backend schema change or paid deployment is required. User file bytes remain
direct client-to-MEGA traffic. The user's installed executable is not replaced.
