# MyShare 0.2.6

Release date: 2026-12-12. Published as GitHub release `v0.2.6`.

## Branding and compatibility

The displayed product name is now **MyShare** on Web, Windows window/tray,
Android launcher, biometric dialogs, transfer notifications and update UI.
Android downloads now go to `Downloads/MyShare`; existing downloads are not moved.

The Android ID `com.minishare.mega`, repository/Pages address, database schema,
credential services, cache keys and legacy update filenames
`MiniShareMega.exe` / `MiniShareMega.apk` are preserved. Changing those identifiers
would break in-place upgrades or strand existing settings/sessions. Historical
release ledgers keep the product names and artifact hashes they originally verified.

## Android sharing

- Receives `ACTION_SEND` and `ACTION_SEND_MULTIPLE` on cold or warm starts.
- Queues incoming content URIs natively until the app is unlocked; asks for
  confirmation before adding files to the existing sequential upload queue.
- Accepts only `content:` streams from external providers, rejects private
  self-provider authorities, caps batches at 96 and files at 5 GiB.
- Unknown/zero sizes and inaccessible cloud-provider streams show a warning;
  save those files locally and share again. Plain text/URL sharing is not imported.
- Reads at most 1 MiB per native call. Sources are streamed, not copied wholesale
  into JS memory; changing source content fails the existing upload hash checks.
- Incoming URI permission is not guaranteed after process termination. Re-select
  failed sources when necessary; this is not byte-level upload resume.
- File menu → **Chia sẻ sang ứng dụng khác** downloads from MEGA, verifies SHA-256,
  then opens Android's share chooser. A checksum failure/cancel never opens it.
- Outgoing files use UUID-scoped private cache directories and a separate,
  non-exported FileProvider. Only temporary read grants are issued, never write
  grants. Enough disk space is required for the full file.
- Shared cache files are retained for recipients; files older than 24 hours are
  revoked/deleted on the next app/plugin startup or outgoing-share preparation.
  Failed/cancelled in-progress shares are removed immediately.

## Optional no-prompt opening (Android / Windows)

Settings → Security → **Tự mở trên thiết bị này** explicitly warns that anyone
holding the device can read/download/delete files. Enabling requires an existing
authenticated session and confirmation; it does not remove backend authentication.

- No app/MEGA password is stored.
- Android encrypts a revocable device token using a non-exportable Android
  Keystore AES-GCM key without biometric gating.
- Windows uses the existing Credential Manager service.
- Disabling or signing out clears the local credential, attempts server-side
  revocation and locks the UI. If offline, revoke the device later from Devices.
- Biometric enrollment and no-prompt enrollment are mutually exclusive.
- Existing Windows remembered-device behavior is preserved; new password logins
  no longer silently enroll a new remembered device.
- Web remains password/session-gated; no persistent no-prompt Web mode was added.

## Checks

Latest automated checks: 88 Web tests, 14 backend tests and 6 Desktop native
release tests passed. Static Web packaging and Android plugin Kotlin/merged
manifest checks passed (API 29 compatibility deprecation warnings only).

## Local artifacts

- Windows: `release/MiniShareMega.exe`, 14,109,696 bytes, SHA-256
  `62F555A94031AAA186F74BC90DDD48A02BAC62EA898C53993ED381D799029BD2`.
  Product name/description MyShare; file/product version 0.2.6.
- Android: `release/MiniShareMega.apk`, 17,103,340 bytes, SHA-256
  `6156E4411F87AB6601E053A774376DD74130444E09288CC57D8090C577812D13`.
  Application label MyShare, versionName 0.2.6, versionCode 2006, ARM64, minimum
  API 29. Existing APK v3 certificate and 16 KiB ZIP alignment verified.
- Merged manifest contains SEND/SEND_MULTIPLE on the existing main activity and
  the non-exported share FileProvider; application backup remains disabled.
- Local Ed25519 manifest `release/update.json` generated with the existing key,
  matched to these artifact sizes/hashes.

## Publication

Published as **MyShare 0.2.6**. Uploaded installers were verified byte-for-byte by
SHA-256 before publication; public release asset digests match local artifacts.
The public update manifest was fetched again and its Ed25519 signature verified
against the pinned key. GitHub Releases and local archives retain exactly
0.2.6 / 0.2.5 / 0.2.4.

GitHub Actions backend/Web checks and Pages deployment passed for the release
source. Public Pages serves version 0.2.6, release date 2026-12-12.

Web tests cover unlock/confirmation/session gates, native read/write chunk bounds,
share cancellation/hash failure, credential opt-in/cancel/revocation, backend
binding, session changes during enrollment and preservation of the Android ID.
Actual Android shares, device Keystore behavior and chooser receiver compatibility
still require real-device acceptance; builds/mocks are not that acceptance.
