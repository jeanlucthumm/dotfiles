---
name: ios
description: Build, run, see, tap through, test and ship iOS apps from `server`, using the Mac Mini. Use for any Swift or iPhone app work, simulators, TestFlight. Not for web apps.
allowed-tools: Bash(ios:*)
---

`ios help` has the commands. The loop: edit here, `ios run`, drive it, `ios logs`, fix, repeat; `ios test`; `ios down` when finished.

- "Tapped" means sent, not landed. Use `--settle` and read the diff. If it was refused, or nothing changed (`+0 -0`), look again with `ios snapshot -i` and retry once. Then look with `ios shot` and Read the file.
- A SwiftUI `Toggle` in a list shows up twice, the row and the switch inside it. Press the inner one.
- Check each thing you built by using it, not only by the build passing. Give controls an `accessibilityIdentifier` when labels are ambiguous.
- `print` and `Logger(subsystem: <bundle id>, ...)` both reach `ios logs`; so does the reason for a crash, though not always the line.
- Show Jean-Luc a shot or a video rather than describing the screen.
- `ios ship` uploads to Apple. Only when he asked to ship this build. A new app first needs him to press "New App" in App Store Connect.
