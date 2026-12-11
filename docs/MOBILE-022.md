# Mobile compact UI and biometrics — 0.2.2

Release date: 2026-12-11.

## Interface

- Phone layout hides the Web heading/browser description/F5 footnote at login.
- Search comes first; the files heading/description and root-only breadcrumb are hidden.
- Bulk Download and Delete appear side by side, with selected counts.
- Three statistics use one compact strip.
- File selection has its own cell, positioned bottom-left in phone cards, away from actions.
- Single/bulk file deletion uses the app confirmation modal, not WebView origin dialogs.
- Bulk deletion confirms once, performs the existing two-phase MEGA/catalog deletion
  sequentially, preserves pending reconciliation on failure, and continues later files.
  No real user files were deleted for verification.

## Android biometrics

1. Install/update to APK 0.2.2.
2. Sign in using the MiniShare password.
3. Settings → Đăng nhập sinh trắc học → Bật sinh trắc học.
4. Confirm with supported fingerprint/strong face authentication in the Android prompt.
5. On a fresh app start, use the biometric login button or the normal password.

Android 10+ required. Some face implementations are not strong enough for cryptographic
authentication; these are not accepted. No device-PIN fallback bypasses the biometric
key policy; the MiniShare password remains the fallback.

Only an encrypted, revocable device token is stored locally. AES-GCM key material
stays in Android Keystore, requires per-use biometric authentication, and is invalidated
when biometric enrollment changes. This does not store the MiniShare password or
persist a MEGA grant. App backup is disabled. Backend binding is verified before unlock.
Fresh Android startup does not reuse an unchallenged sessionStorage token.

Cancelled enrollment revokes the newly issued device token. Sign-out/disable clears
the local ciphertext/key and attempts remote device revocation; offline revocation
may need to be retried from the device list. Remotely revoked credentials cannot unlock.
Existing Neon schema/vault/catalog and MEGA user data are unchanged.

## Verification

- Web/logic suite: 55 passed, including bulk confirm/cancel/busy/partial-failure behavior,
  biometric enrollment cancellation cleanup and wrong-backend rejection.
- Browser preview uses synthetic file data: at 320/360 px no horizontal overflow,
  search above actions and Download/Delete aligned. Stats at 360 px: 54 px high.
- Native Android compilation/signature and actual hardware enrollment/login remain
  separate gates. No connected Android device was available for biometric acceptance.
- Windows/Desktop keeps the normal credential path. Biometric controls are Android only.
