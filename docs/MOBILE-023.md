# Appearance redesign — 0.2.3

User approved light/dark themes and an explicit multi-select mode, and clarified:
take visual inspiration only, do not copy the reference app. Enabled Android
biometrics should prompt automatically at fresh startup.

User approved the rendered design and requested the build. Version 0.2.3, release
date 2026-12-11. Desktop and Android release builds were produced and tested;
signed publication remains the final gate.

## Design

- MiniShare Route M logo, file workflow and Chat remain its own identity.
- Shared semantic light/dark colors; default follows the system with saved local
  System/Light/Dark overrides. No authentication material in theme preferences.
- Clean file list, an Add popover, one per-file menu, no permanent dashboard stats.
- Small display-order numbers before each row, explicit per-file sizes, and a
  compact MEGA used/total line below search. Numbers follow the currently displayed
  sort/filter, not permanent file identifiers.
- Explicit selection mode: checkboxes and bulk controls appear only in that mode.
  Leaving it clears selection. Mobile checkbox remains separate at bottom-left.
- Settings groups: Security, Storage, Application. Quota and queue/recovery moved
  into Storage. Existing native settings, notes, updates and biometrics retained.
- Android startup attaches the biometric cleanup handler before the automatic
  challenge, attempts it once per startup, and does not unlock twice after success.
  Cancel/error leaves password sign-in and manual biometric retry available.

## Preview evidence

- 64 Web/logic tests passed, including theme persistence/system changes, selection
  opt-in/exit, unique markup IDs and automatic biometric prompt exactly once.
- File and chat timestamps explicitly use Vietnam time (`Asia/Ho_Chi_Minh`), shown as
  `HH:mm dd/MM/yyyy`; tests cover date rollover, 24-hour midnight, no summer shift,
  invalid inputs and identical results with UTC/Los Angeles/Tokyo device zones.
- Synthetic local browser preview: light/dark file lists and settings at
  320/360/820/1150 px, no horizontal document overflow.
- Actual DOM interactions tested: selection/add/cancel, per-file menu, Add menu,
  settings tabs and theme select. Browser console had no errors.
- Preview data is synthetic; no user files were deleted or sent to MEGA/Neon.
- Desktop 0.2.3 build: 14,089,216 bytes, SHA-256 `D2936ECF280B5C3E75F57EFC0A260AB24F17AF98C618227D37AB82BBBB3EF75C`;
  native 6/6 tests passed and the embedded assets contain the new shell/time strings.
- Android 0.2.3 build: 17,066,420 bytes, SHA-256 `6F98E4E3224668DC1B481237E510A3923D49FD83AE4B189194665633A5B4217D`;
  versionCode 2003, v3 signature and 16 KiB alignment verified.
- Published 2026-12-11; GitHub Releases keeps 0.2.3/0.2.2/0.2.1, signed feed and
  remote digests re-verified, Pages serves version 0.2.3.
- Android hardware biometrics and packaged app acceptance still require a real device;
  no claim that the currently installed APK has changed.
