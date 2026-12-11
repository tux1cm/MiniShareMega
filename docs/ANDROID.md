# Android build and acceptance

Build with `powershell -ExecutionPolicy Bypass -File desktop/android-build.ps1`.
Add `-Release` for the optimized ARM64 APK, signed with the existing local Android
testing key and copied to `release/MiniShareMega.apk` after signature verification.
The script prepares Route M launcher icons and requires Android 10/API 29 for scoped
MediaStore downloads. The testing key is not a production distribution certificate.

Android uses the bundled interface and shared HTTPS metadata API; file bytes go
directly between the device and MEGA. No database, vault key, password or MEGA
session should be copied into the APK.

## Upload queue

- Multi-selection adds every nonempty selected file to one sequential queue.
- Adding another batch must not cancel the current upload.
- Cancel a waiting file without touching the current upload.
- Cancel the current upload without stopping later queued files.
- Failed/uncertain transfers remain available for reconciliation, not automatic
  duplicate uploads. Cancelled waiting files are excluded from retry.
- Queue sources are not durable across app termination; this is not byte resume.

## Device checks still required

- Login with the existing MiniShare password and load the shared catalog.
- Select three files, add another while uploading, cancel a waiting file, and
  verify the remaining files and downloaded hashes.
- Cancel the current upload and confirm the next one starts.
- Exercise network loss, quota errors, app backgrounding and screen-off behavior.
  A foreground notification alone does not guarantee durable background transfer.

No connected Android device was available during initial build preparation.

## Build result 0.2.4 (2026-12-11)

- Artifact: `release/MiniShareMega.apk`, 17,070,516 bytes; 5 GB per-file limit,
  light/dark redesign, per-file order/size/Vietnam time, selection mode and automatic
  biometric login.
- SHA-256: `AC3E6C3369C0FDAF5C0DD05D32F09AB32002DBC85EF21EF86F4AF91A38AF7992`.
- Package `com.minishare.mega`, version 0.2.4 (versionCode 2004), ARM64, minimum API 29.
- APK v3 signature and 16 KiB ZIP alignment verification passed with the existing
  local test certificate. Optimized release build, not debuggable. Real-device
  acceptance pending.
- Shared frontend checks: 67 passed; backend 14; Rust 11. See `RELEASE-024.md`.
- Windows EXE also updated to 0.2.4. Previous artifacts remain under `release/versions`.

## Build result 0.2.3 (2026-12-11)

- Artifact: `release/MiniShareMega.apk`, 17,066,420 bytes; light/dark redesign,
  per-file order/size/Vietnam time, explicit selection mode and automatic biometric login.
- SHA-256: `6F98E4E3224668DC1B481237E510A3923D49FD83AE4B189194665633A5B4217D`.
- Package `com.minishare.mega`, version 0.2.3 (versionCode 2003), ARM64, minimum API 29.
- APK v3 signature and 16 KiB ZIP alignment verification passed (certificate SHA-256
  `b6e9b6e86c8d083c27165be91cbda55dda676acf0e5206b46ac53b4b6d94600c`,
  same local test certificate as 0.2.2). Optimized release build, not debuggable.
  Real-device acceptance pending.
- Shared frontend checks: 64 passed, including timezone-independent GMT+7 formatting,
  adding files during an active upload, cancelling queued files without cancelling the
  active one, and continuation after an individual failure. These are mocked logic
  tests, not Android device acceptance.
- Windows EXE also updated to 0.2.3. Versions 0.2.0/0.2.1 archived under `release/versions`;
  0.2.2 is retained until the new signed publication succeeds.
- See `MOBILE-022.md` for biometric enrollment limits and `MOBILE-023.md` for the
  appearance redesign and automatic startup prompt.
