# MiniShare updates

Bootstrap version: **0.2.1**, release date **2026-12-11**.

## Hosting and retention

- EXE, APK and signed `update.json`: GitHub Releases in `tux1cm/MiniShareMega`.
- Not stored in Neon (catalog/chat/auth) or MEGA (user file bytes).
- Newest stable release and its two immediate predecessors are retained.
- Publication creates a draft, uploads both installers and manifest, verifies all
  uploaded hashes, then publishes. Only after success are older recognized releases
  and their exact version tags deleted. Drafts, prereleases and unrelated releases
  are not deleted. Local `release/versions` uses the same three-version rotation.
- Version 0.2.0 was archived before building the bootstrap update.

## Client behavior

- Settings displays version and release date on Web, Desktop and Android.
- Native clients check at startup; Settings also has a manual check.
- Updates are opt-in, never installed during an active transfer or queued uploads.
- Manifest is Ed25519-signed. Clients pin the public key, accept only newer semantic
  versions, require exact repository/version/platform URLs, then verify installer
  size and SHA-256. Invalid metadata/files do not execute.
- Windows downloads to app cache, starts a helper, waits for readiness and exits.
  The helper waits for process exit, backs up the existing executable, overwrites
  that same executable, verifies hash and relaunches it. Settings/credentials stay
  untouched. An unwritable install directory requires manual update/permissions.
- Android checks package ID, higher versionCode and the existing APK signing
  certificate, then uses a scoped FileProvider and Android's installer. The user
  must grant “install unknown apps” permission once and confirm each installation.
  It cannot silently install APKs or bypass Android security.
- Web needs a refresh after Pages deploy; its service worker does not cache app code.

## Publishing

1. Keep `desktop/Cargo.toml`, `desktop/tauri.conf.json` and `web/public/version.json`
   versions in sync; update the release date. Never replace an existing version.
2. Build the Windows release to the canonical `release/MiniShareMega.exe`.
3. Run `desktop/android-build.ps1 -Release`; verify both outputs.
4. Commit/push the corresponding source.
5. Run `node scripts/release.mjs publish VERSION YYYY-MM-DD`.

Signing material stays outside the repository:

- `%APPDATA%/MiniShareMega-release/update-key.dpapi`: private Ed25519 key protected
  by Windows DPAPI, bound to the local Windows user/machine. The public key alone
  is in `desktop/update-public-key.txt`.
- `%APPDATA%/MiniShareMega-release/android.keystore`: dedicated copy of the existing
  Android signing certificate/key, preserving compatibility with version 0.2.0.
  It is a local testing certificate, not a Play Store production identity.

Do not regenerate these keys for routine updates. Back them up privately; losing
the Android signing key breaks in-place upgrades, and losing the manifest key
requires another manual bootstrap. No keys or credentials go in GitHub Releases,
Neon, MEGA, repository files or logs.

## Verification limits

Signed-manifest/tamper/origin/size/version checks, retention selection, UI busy gate,
queue behavior and a disposable Windows helper replacement/relaunch are tested.
An actual next-version in-place update on a separate Windows machine/Android device
still needs acceptance; a successful build is not proof of device installation.

Verification so far: 64 Web/logic tests passed; final native run passed 6 tests
(settings defaults/URL validation, signature acceptance/tamper rejection and asset
origin/size rejection, and published baseline verification). Public GitHub baseline feed signature verified against the
bundled verification key. Installer build results are recorded separately.

Bootstrap artifacts: Windows EXE 14,064,640 bytes, APK 17,062,324 bytes.
Actual Desktop runtime displayed version/date and successfully checked the public
signed feed. Android versionCode is 2001. APK signature and 16 KiB ZIP alignment
verified; Android device installation and next-version upgrades remain untested.

0.2.3 artifacts: Windows EXE 14,089,216 bytes, SHA-256
`D2936ECF280B5C3E75F57EFC0A260AB24F17AF98C618227D37AB82BBBB3EF75C`;
APK 17,066,420 bytes, SHA-256
`6F98E4E3224668DC1B481237E510A3923D49FD83AE4B189194665633A5B4217D`,
versionCode 2003. APK v3 signature and 16 KiB ZIP alignment verified. The Desktop
launch test was intentionally not repeated while the user's copy was running;
version alignment, embedded redesign assets and native tests were verified instead.

0.2.3 was published on 2026-12-11. GitHub now retains `v0.2.3`, `v0.2.2` and
`v0.2.1`; the signed `update.json` and both asset digests were re-fetched and
verified against the pinned key, and Pages serves `version: 0.2.3`.

0.2.4 artifacts (2026-12-11): Windows EXE 14,089,216 bytes, SHA-256
`A322F5CDCC2FB0F841447AD3BF103035DC62539058319E1222E235E63572AFC1`;
APK 17,070,516 bytes, SHA-256
`AC3E6C3369C0FDAF5C0DD05D32F09AB32002DBC85EF21EF86F4AF91A38AF7992`,
versionCode 2004. The APK v3 signature and 16 KiB ZIP alignment verified. The
backend was redeployed with the same 5 GiB per-file validation.

0.2.4 was published on 2026-12-11. GitHub retains `v0.2.4`, `v0.2.3` and
`v0.2.2`; the signed feed signature, asset digests and Pages `version: 0.2.4`
were re-fetched and verified. See `RELEASE-024.md`.
