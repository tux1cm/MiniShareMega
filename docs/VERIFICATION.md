# Verification ledger

Updated 2026-12-12. Android/APK resumed by user after Desktop/Web delivery.
Builds and mocks do not constitute live MEGA/Neon acceptance.

## Verified

| Check | Evidence / scope |
|---|---|
| MEGA PoC, local Web | User linked account in internal browser; synthetic 1 MiB uploaded in 2.91s, downloaded in 3.54s; SHA-256 matched |
| Test content integrity | `1786e74921dd6992b7905ca648ece1c1bfa876ad04f93ac2150bdd6a9c76fadb` |
| Rust release tests | Latest rerun: 11 passed (2 crypto + 9 real SQLite/backend tests), including encrypted persistence, concurrency, idempotency, deletion cascade and Windows SQLite URL regression |
| Rust lint | `cargo clippy --all-targets -- -D warnings` passed after origin-guard cleanup |
| Web checks | `npm run check`: 72 passed; includes bulk-delete confirmation/cancel/busy/failure cases, single-refresh batches, concurrent-refresh coalescing, stranded-delete adoption, retry double-click guard, recovery/queue/update tests, biometric cancellation/session-change cleanup and wrong-backend rejection, theme persistence, explicit selection mode, and timezone-independent GMT+7 file timestamps |
| Multi-client journal | Concurrent first-use keys/writes, stale unchanged task preservation, snapshot/serialized saves, operation identity and ciphertext/nonextractable key tests passed with fake IndexedDB; Web Locks exclusivity modeled |
| Dependency audit | Latest npm install reported 0 vulnerabilities; not a cryptographic audit |
| Windows dev build/tests | Previous dev build passed; latest `cargo test --manifest-path desktop/Cargo.toml` passed 2 unit tests (filename/backend URL validation and backward-compatible settings defaults); not GUI/native transfer acceptance |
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
| JS/TS Neon backend | 13 backend tests passed with real PostgreSQL grammar (PGlite), including login, enrollment, Chat, cursor, idempotency and two-phase deletion |
| Existing vault compatibility | Private Windows bridge decrypted the actual MiniShareMega vault and all 5 existing catalog files without schema changes |
| Node API equivalence | Local Node API snapshot, grant and recent Chat matched the Rust API on 8789; Desktop origin and file-proxy 404 checked |
| Neon Functions deploy | `miniapi` deployed to project `MiniShareMega`, branch `production`; public HTTPS health/setup endpoints reachable |
| Cloud API acceptance | Deployed function snapshot/grant matched the database in memory; Pages/Desktop CORS passed, unknown origin rejected, temporary token revoked |
| Pages preparation | Static build, asset allowlist, CSP injection and Pages workflow prepared; repository Pages enabled for GitHub Actions |
| Public Pages UI | `https://tux1cm.github.io/MiniShareMega/` loaded; setup-status CORS worked; temporary verification identity unlocked the UI, showed 5/5 ready files and Neon mode, then was revoked |
| Pages F5 | Reload kept the session and catalog; temporary session was then cleared and its identity revoked |
| Final Desktop build | Canonical `release/MiniShareMega.exe` 0.2.4 (14,089,216 bytes, SHA-256 `A322F5CDCC2FB0F841447AD3BF103035DC62539058319E1222E235E63572AFC1`); 0.2.3 archived before replacement; user's running copy in `F:\Software\MiniShareMega` not stopped/replaced. Launch test intentionally skipped while that copy was running |
| Appearance redesign preview | Synthetic local browser: light/dark file lists and settings at 320/360/820/1150 px with no horizontal overflow; selection/add/cancel, per-file and Add menus, settings tabs and theme select exercised in the DOM; no console errors; no user files or MEGA/Neon data touched |
| Vietnam timestamps | Real `Asia/Ho_Chi_Minh` formatting shown as `HH:mm dd/MM/yyyy`; tests cover date rollover, 24-hour midnight, no summer shift, invalid inputs and identical output under UTC/Los Angeles/Tokyo device zones |
| Android 0.2.3 build | `release/MiniShareMega.apk` 17,066,420 bytes, SHA-256 `6F98E4E3224668DC1B481237E510A3923D49FD83AE4B189194665633A5B4217D`; versionName 0.2.3, versionCode 2003, ARM64, minimum API 29; v3 signature and 16 KiB ZIP alignment verified with the existing test certificate; real-device installation/background transfer not accepted |
| Android 0.2.4 build | `release/MiniShareMega.apk` 17,070,516 bytes, SHA-256 `AC3E6C3369C0FDAF5C0DD05D32F09AB32002DBC85EF21EF86F4AF91A38AF7992`; versionName 0.2.4, versionCode 2004, ARM64, minimum API 29; v3 signature and 16 KiB ZIP alignment verified with the same certificate; real-device installation/background transfer not accepted |
| 5 GB policy | Web/backend/Rust/recovery share a 5 GiB per-file cap; exact boundary accepted and +1 byte rejected; oversized selections show a warning, skip only those files and never enter the journal/queue; 67 Web, 14 backend and 11 Rust tests passed; synthetic preview exercised the real file-picker/toast path |
| Public 0.2.4 publication | GitHub Releases `v0.2.4` public with EXE 14,089,216 bytes, APK 17,070,516 bytes and signed `update.json`; remote asset digests matched local SHA-256, manifest signature verified against the pinned key, retention is exactly `v0.2.4`/`v0.2.3`/`v0.2.2`, and Pages served `version: 0.2.4` with `limits.js` reachable |
| Bulk-delete hang fix | Per-file MEGA drive rescans and per-file catalog refreshes removed: deletion now prunes the cached MEGA tree, the batch refreshes metadata once, shows `Đang xóa i/N`, keeps later files going after a failure, and adopts backend `deleting` files as retryable tasks. Synthetic Web tests pass; live 3–4 file acceptance on the user's account pending |
| Post-0.2.4 audit | Reviewed auth/CORS/rate limits, parameterized SQL, body bounds, CSP/`innerHTML` escaping, update signature/hash/URL pinning, Android installer/signing checks, biometric token storage and deletion receipts. Fixed refresh early-return, retry double-click, wrong folder-retry control, stale selection across folders/search and cancelled-delete adoption. `npm audit --omit=dev`: 0 vulnerabilities; not a full security certification |
| Backend 0.2.4 deploy | Neon Functions `miniapi` applied to project MiniShareMega, branch `production`; `/v1/setup/status` returned `configured:true, mode:neon-postgres` after deployment |
| Public 0.2.3 publication | GitHub Releases `v0.2.3` public with EXE 14,089,216 bytes, APK 17,066,420 bytes and signed `update.json`; remote asset digests matched local SHA-256, manifest signature verified against the pinned key, retention is exactly `v0.2.3`/`v0.2.2`/`v0.2.1`, and Pages `/version.json` served `0.2.3` with `theme.js`/`time.js` reachable |
| Desktop restart | Full process stop/reopen auto-unlocked from Windows Credential Manager against the Functions API; 5/5 ready files and Neon mode shown |
| Desktop settings UI | Resized at 1150/820/700 px without horizontal overflow; backend address/button removed; close-to-tray checkbox persisted, X hid the window, relaunch restored it, disabling the option exited the process; local note saved and reloaded |
| Web settings UI | Deployed Pages showed 5 files, no backend address/button, Desktop-only tray/note cards hidden and no horizontal overflow; temporary identity removed after the check |
| Route M logo | Vector source kept at `design/minishare-logo.svg`; Web uses 512 px PNG plus 16/24/32/48/64/128/256 px ICO, Desktop embeds the same ICO; deployed Pages PNG/ICO hashes matched local, and rendered login plus runtime window/tray icon showed the new mark |
| Windows update helper | Disposable test application: parent exit wait, backup, atomic replacement, hash verification and relaunch passed; production EXE untouched during helper test |
| Desktop updater runtime | Actual 0.2.1 EXE returned version/date `0.2.1` / `2026-12-11`, rendered both in Settings and verified the public baseline feed; rejected older baseline as an update; restarted without remote debugging |

The deployed Functions API is now the public Web/Desktop metadata backend. The
remaining acceptance work is the browser/Desktop GUI flow and real cross-device
transfer, not local backend equivalence.

## Implemented, not yet accepted live

### MyShare 0.2.6 preparation (2026-12-12)

- Product display branding changed to MyShare; legacy app ID, credential/cache
  namespaces and update asset names remain for in-place upgrade compatibility.
- Android incoming/outgoing file sharing and Android/Windows explicit no-prompt
  opening implemented. 88 Web and 14 backend tests passed.
- Android Kotlin compilation and merged SEND/SEND_MULTIPLE manifest checks passed.
  No Android device is attached; real share/Keystore/chooser acceptance is pending.
- Local 0.2.6 EXE/APK built: MyShare product/launcher labels verified, Android
  versionCode 2006 and legacy package ID preserved. APK v3 certificate/16 KiB
  alignment passed, and signed manifest generated. Published as MyShare 0.2.6;
  public asset digests and manifest signature verified, Pages serves 0.2.6, and
  GitHub/local retention is 0.2.6 / 0.2.5 / 0.2.4.
- See `RELEASE-026.md` for constraints and build/publication state.

### 0.2.5 pre-publication checks (2026-12-12)

- Latest Web checks: 76 passed; backend: 14 passed.
- Follow-up audit fixed retry deletion before backend intent, concurrent transfers
  during retry, stale cached absence, logout during MEGA refresh, and cached folder
  contents/root deletion guards. These are regression-tested logic fixes, not a
  penetration-test certification.
- Desktop native tests: 6 passed. EXE/APK 0.2.5 built and published; uploaded
  SHA-256 values matched local artifacts, signed manifest verified, Android v3
  signature and 16 KiB alignment passed, and Pages serves 0.2.5. GitHub/local
  retention is 0.2.5 / 0.2.4 / 0.2.3; see `RELEASE-025.md`.

- Product password/setup/relink flow, device enrollment and Windows Credential Manager.
- Direct client↔MEGA adapter, encrypted retry journal, batch transfers, folders,
  catalog-only rename/move, Chat pagination/attachments and two-phase file deletion.
- Desktop source chunking, download-folder selection, checked `.part` publication,
  tray and single-instance behavior.
- JS/TS Neon Functions backend, Neon PostgreSQL path and static Pages packaging.
- Desktop default routing to the shared Functions API, with a guarded one-time
  migration only when an old loopback device token proves the same catalog.

## Remaining gates

| Gate | State |
|---|---|
| New product setup and direct transfer | USER CONFIRMED SETUP + SMALL UPLOADS; download acceptance pending |
| F5, Desktop restart and automatic unlock | PASSED SAME-MACHINE; lock/logout session acceptance pending |
| Chat/copy/attach/delete and multiple tabs through UI | API TESTED; BROWSER UI ACCEPTANCE PENDING |
| Desktop native upload/download/hash, cancel and destination collision | NOT ACCEPTED LIVE |
| 10/100/500/1024 MiB; quota/VPN/session errors | NOT TESTED |
| Crash/cancel at 10/50/99%, transfer/commit races | NOT TESTED LIVE |
| New Neon database and real PostgreSQL transaction tests | PGlite SUITE PASSED; REAL MULTI-INSTANCE RACE PENDING |
| GitHub Pages CORS and public Functions API | DEPLOYED + API ACCEPTED; PUBLIC UI TRANSFER PENDING |
| Separate-machine catalog/Chat sharing | NOT TESTED |
| MEGA 2FA and long-lived/revoked grant behavior | NOT ACCEPTED LIVE |
| MEGA developer/API approval under applicable terms | USER ACTION REQUIRED |
| Android build/device/background | OPTIMIZED 0.2.4 ARM64 APK BUILT (17,070,516 bytes), SAME TEST CERTIFICATE + SIGNATURE/ZIP ALIGNMENT VERIFIED; BIOMETRIC/DEVICE/BACKGROUND NOT ACCEPTED; see `ANDROID.md` and `RELEASE-024.md` |

## Next acceptance sequence

1. Build the final Desktop executable and confirm it defaults to the Functions API.
2. Open the public Pages UI, unlock with the existing password and confirm the 5-file catalog.
3. Exercise upload/download/hash, F5, Chat and one deletion flow on explicitly created test content.
4. Reopen Desktop, confirm device auto-unlock and the same catalog.
5. Repeat from a second machine without copying local credentials.
6. Do not migrate or alter either old Neon/Google project.

## Known limits

- MEGAJS is unofficial. Rust hosts backend/native IO, not an official Rust MEGA SDK.
- Journal recovery is not byte-level transfer resume.
- Uploads are capped at 5 GiB per file; larger files are blocked immediately client-side.
- Shared MEGA runtime grant has account-wide scope; MiniShare logout cannot revoke
  a grant already copied by an unlocked client.
- Web files above 64 MiB require File System Access support.
- Large-video seek and DOCX previews remain incomplete.
- Android foreground notification does not establish durable background transfer.
- Android biometrics fall back to the MiniShare password after a Keystore key is
  invalidated by a new biometric enrollment; re-enable biometrics after signing in.
- Bulk delete still performs one MEGA API call per file, so very large batches can be
  slowed or throttled by MEGA even though the local tree is no longer rescanned.

Not production-certified.
