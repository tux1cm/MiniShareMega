# Neon Functions rewrite — verification

## Completed

- Same `/v1` contract for Web and Rust Desktop: login, logout, enrollment/devices,
  MEGA grant/relink, snapshot/delta, folders/rename/move, Chat pagination and deletion.
- Existing `ms_mega_*` schema retained; no destructive migration or vault reset.
- AES-256-GCM `v1.<base64 nonce>.<base64 ciphertext+tag>`, context AAD,
  token SHA-256 and PBKDF2-HMAC-SHA256/600000 remain compatible with Rust data.
- 13 backend tests passed against PostgreSQL/PGlite plus crypto fixtures.
- 44 Web tests and 2 Desktop unit tests passed after the final Desktop routing and
  settings patches; 11 Rust release tests also passed.
- Windows private bridge verified against the actual MiniShareMega Neon database:
  configured vault and all 5 existing files decrypted; no schema changes.
- Local Node HTTP on 8790 compared to the Rust API on 8789:
  snapshot, runtime grant and recent Chat matched in memory; Desktop origin accepted;
  file proxy 404; temporary verification credential revoked afterward.
- Neon Functions deployed to project `MiniShareMega` (Singapore, free plan),
  branch `production`, function `miniapi`.
- Cloud verification against the deployed HTTPS function:
  database snapshot and grant equivalent, GitHub Pages origin CORS accepted,
  Desktop origin accepted, unknown origin rejected, file proxy absent and temporary
  token revoked. No secret was printed or committed.
- Production npm dependencies: audit reported 0 vulnerabilities at check time.
- GitHub Pages workflow builds the static UI against the function URL. The endpoint
  is public routing information, not a credential.

## UI acceptance completed

- Public Pages UI loaded, called setup status through exact-origin CORS, unlocked with
  a temporary verification identity, showed all 5 ready files and Neon mode.
- F5 retained the session and catalog. The temporary session was cleared and its
  identity revoked; no token was printed or committed.
- Final canonical Desktop rebuilt, migrated a loopback device credential only after
  the same token proved the shared catalog, and auto-unlocked after a full restart.
- Desktop settings reflowed at 1150/820/700 px; backend address controls removed,
  close-to-tray and local note persisted, and the X/tray behavior was exercised.
- “Route M” branding replaced the old mark in Web and Desktop; the rebuilt EXE
  embedded the new multi-size icon and still unlocked the existing 5-file catalog.
- GitHub Actions `Backend and Web checks` and `Deploy Web to GitHub Pages` passed.

## Remaining acceptance

- Existing-password login and upload/download/hash through the public Pages UI.
- Cross-device and separate-machine UI test using the same catalog and Chat.
- Real multi-instance login-limit and transaction race tests on deployed Functions.
- Large-file, weak-network and MEGA quota/revocation acceptance.
- Desktop GUI upload/download/hash, lock/logout and destination-collision acceptance.

Android/APK resumed on 2026-12-10; see `ANDROID.md` and `UPDATES.md`. Do not use either old Neon/Google project, do not migrate
data and do not expose the master key, database URL or MEGA session in source, logs,
chat, repository files or browser bundles.
