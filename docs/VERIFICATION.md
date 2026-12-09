# Verification ledger

Updated 2026-12-09. Active scope: **Desktop + Web first**; Android/APK paused.
Builds, SQLite tests and mocks do not constitute live MEGA/Neon acceptance.

## Verified

| Check | Evidence / scope |
|---|---|
| MEGA PoC, local Web | User linked account in internal browser; synthetic 1 MiB uploaded in 2.91s, downloaded in 3.54s; SHA-256 matched |
| Test content integrity | `1786e74921dd6992b7905ca648ece1c1bfa876ad04f93ac2150bdd6a9c76fadb` |
| Rust release tests | Latest rerun: 11 passed (2 crypto + 9 real SQLite/backend tests), including encrypted persistence, concurrency, idempotency, deletion cascade and Windows SQLite URL regression |
| Rust lint | `cargo clippy --all-targets -- -D warnings` passed after origin-guard cleanup |
| Web checks | `npm run check`: 38 passed; includes recovery metadata allowlist/binding/ordering, automatic reconciliation, legacy backfill, unfinished-upload exclusion and real-MEGAJS encrypted attribute serialization |
| Multi-client journal | Concurrent first-use keys/writes, stale unchanged task preservation, snapshot/serialized saves, operation identity and ciphertext/nonextractable key tests passed with fake IndexedDB; Web Locks exclusivity modeled |
| Dependency audit | Latest npm install reported 0 vulnerabilities; not a cryptographic audit |
| Windows dev build/tests | Previous dev build passed; latest `cargo test --manifest-path desktop/Cargo.toml` passed 1 unit test (filename/backend URL validation); not GUI/native transfer acceptance |
| Backend disk startup | Real Windows local SQLite server started on port 8788; `/v1/setup/status` returned `configured:false`, `mode:local-sqlite` |
| Product lock UI | Internal browser: app shell hidden/inert before unlock, setup hint visible; setup page opens |
| Offline lock regression | Actual lock function tested with stalled logout: private content hidden, runtime access cleared before network response |
| Setup diagnosis | Live user retry: SDK login succeeded, chosen handle was absent from the loaded account listing; no setup request reached backend. Exact cause is not established; do not assume user typed the handle incorrectly |
| Folder selection fallback | Added one read-only listing refresh and an explicit chooser if handle is absent. Tests cover drive-only folders, cycles/trash exclusion, no automatic selection and cancellation. Live acceptance pending rebuild/user retry |
| Root-only listing cause | Live SDK stats: 3 nodes, all system roots. Same email verified in setup and MEGA profile. Read-only MEGA webclient API checks found `MiniShare` using `{a:"f",r:1,inc:1,n:[driveRoot]}`; ordinary `{a:"f",c:1}` did not. No grant/credentials extracted |
| Tree adapter fix | Explicit per-directory child fetching (batched), two-pass parent links, reused for setup, provider refresh and relink. Product setup and small uploads subsequently confirmed by user |
| Product Web setup/upload | User completed setup after tree fix and uploaded 5 mixed-format files successfully; no end-to-end download hash acceptance yet |
| New Neon connection | User created separate MiniShareMega project, supplied URL through masked local prompt. Existing binary initialized schema and `/v1/setup/status` reported `neon-postgres`; user completed fresh setup on port 8789. Not a cloud-host or cross-machine test |
| Auto-recovery implementation | Managed node attributes carry recovery metadata; startup/manual refresh restores missing records only. Current local catalog backfills its legacy test files without reupload. Live acceptance pending updated backend |
| Recovery deployment | Backend rebuilt with verified-completion guard confirmed in served assets. Local page opened for one-time legacy metadata backfill; end-to-end Neon restore pending |
| Neon launcher restart | Fixed trailing newline in DPAPI ciphertext read; synthetic Windows DPAPI round-trip regression passed. No credentials printed |

The PoC transfer is **not** an authenticated test of the new product catalog,
Desktop IO, or Neon. Backend release rebuilt after frontend edits and restarted
on port 8788; setup status remains unconfigured. Browser acceptance of the rebuilt
assets and a fresh Desktop executable build remain pending.

## Implemented, not yet accepted live

- Product password/setup/relink flow, device enrollment and Windows Credential Manager.
- Direct client↔MEGA adapter, encrypted retry journal, batch transfers, folders,
  catalog-only rename/move, Chat pagination/attachments and two-phase file deletion.
- Desktop source chunking, download-folder selection, checked `.part` publication,
  tray and single-instance behavior.
- PostgreSQL backend path and static Web packaging with configured HTTPS backend.

## Remaining gates

| Gate | State |
|---|---|
| New product setup and direct transfer | USER CONFIRMED SETUP + SMALL UPLOADS; download acceptance pending |
| F5, lock/logout, device restart and automatic Desktop unlock | NOT ACCEPTED LIVE |
| Chat/copy/attach/delete and multiple tabs through UI | NOT ACCEPTED LIVE |
| Desktop native upload/download/hash, cancel and destination collision | NOT ACCEPTED LIVE |
| 10/100/500/1024 MiB; quota/VPN/session errors | NOT TESTED |
| Crash/cancel at 10/50/99%, transfer/commit races | NOT TESTED LIVE |
| New Neon database and real PostgreSQL transaction tests | CONNECTED + INITIALIZED; full PostgreSQL concurrency suite not run |
| HTTPS Rust host, GitHub Pages CORS, separate-machine sharing | NOT CONFIGURED / NOT TESTED |
| MEGA 2FA and long-lived/revoked grant behavior | NOT ACCEPTED LIVE |
| MEGA developer/API approval under applicable terms | USER ACTION REQUIRED |
| Android build/device/background | PAUSED, NOT ACCEPTED |

## Next acceptance sequence

1. Rebuild embedded backend/Desktop after frontend edits.
2. User enters a new MiniShare password and links MEGA through local setup UI.
   Do not inspect/export credentials or raw grant responses.
3. Exercise synthetic transfers and hash checks in product Web and Desktop.
4. Check journal recovery, F5, device reopen, lock, folders, Chat and delete semantics.
   Destructive tests operate only on explicitly created test content.
5. After authorization, configure a **new** Neon database and HTTPS host, then test
   shared data from separate clients. Do not migrate or alter either old project.

## Known limits

- MEGAJS is unofficial. Rust hosts backend/native IO, not an official Rust MEGA SDK.
- Journal recovery is not byte-level transfer resume.
- Shared MEGA runtime grant has account-wide scope; MiniShare logout cannot revoke
  a grant already copied by an unlocked client.
- Web files above 64 MiB require File System Access support.
- Large-video seek and DOCX previews remain incomplete.
- Android foreground notification does not establish durable background transfer.

Not production-certified.
