# MyShare 0.2.7 — 2026-12-12

Session and logout fixes for Web, Windows x64 and Android ARM64.

- Bind transfer callbacks, queue ownership, progress, metadata commits and
  deletion confirmation to the originating session. Abort stale download sinks.
  Downloads and previews resume queued uploads only in their own session.
- On explicit logout, record pending cleanup before asynchronous credential
  removal. Verify local device and biometric status. If cleanup cannot be
  confirmed, warn on the login screen and block device login across restarts.
  Sign in with the password, check Devices and log out again to retry.
- A server revocation failure is reported separately from successful local
  locking. Logout cannot undo a remote operation already accepted by MEGA.

92 Web tests and 14 backend tests passed. Regression tests cover delayed upload,
save picker and deletion completion, plus credential deletion failure, simulated
restart and retry. Android hardware and cross-machine upgrade checks remain open.
