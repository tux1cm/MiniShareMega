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

## Build result (2026-12-11)

- Artifact: `release/MiniShareMega.apk`, 17,066,420 bytes; compact UI + biometric login.
- SHA-256: `B969FE62B76CCF05C1C738FDA845EF0DCCB63228EB40C6B3BB19F89586A9AB3F`.
- Package `com.minishare.mega`, version 0.2.2 (versionCode 2002), ARM64, minimum API 29.
- APK signature and 16 KiB ZIP alignment verification passed. Optimized release build,
  not debuggable; signed with a local testing certificate. Real-device acceptance pending.
- Shared frontend tests: 56 passed, including adding files during an active upload,
  cancelling queued files without cancelling the active one, and continuation after
  an individual failure. These are mocked logic tests, not Android device acceptance.
- Windows EXE also updated to 0.2.2. Versions 0.2.0/0.2.1 archived under `release/versions`.
- See `MOBILE-022.md` for Android biometric enrollment and its real-device acceptance limits.
