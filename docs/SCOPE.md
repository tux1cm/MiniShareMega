# Active scope

2026-12-10 — User resumed Android/APK work after Desktop/Web delivery.
Build an ARM64 APK with the Route M branding and sequential multi-file upload queue.
Adding files must not interrupt an active upload; cancellation is per file and
an individual failure must not block later files. Real-device/background acceptance
remains separate from a successful build. Preserve all existing cloud data.

2026-12-09 — User decision:

1. Finish and validate Desktop + Web first.
2. Android/APK work is paused until Desktop/Web have the required features.
3. Existing Android scaffolding is retained, but no APK build is part of this phase.
4. No old Neon/Google file/chat data migration; no modifications to either old project.
5. No claim of multi-device cloud readiness until a new Neon database and Rust HTTPS host
   are configured and tested. Local SQLite is a development mode only.
6. Desktop updates must overwrite `release/MiniShareMega.exe`; do not publish
   `-next`, `-optimized`, or other alternate executable names. Stop the previous
   instance before testing an update: single-instance activation otherwise shows
   the old process even when a newly named executable was launched.
7. Final backend choice: JS/TS on Neon Functions, not Rust hosting. Desktop stays
   Rust/Tauri. Preserve the existing MiniShareMega Neon schema, vault key and data.
   Keep old Rust backend code for compatibility/rollback; do not alter either old
   Neon/Google project or create paid hosting/Workers.
