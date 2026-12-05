# Marmaladeum release qualification register

Twelve required suites are automatically triggered on every main push and PR targeting main. Web deployment depends on the exact main commit passing all twelve; explicit DreamHost rollback to an existing snapshot is separate. No skipped, cancelled, or stale workflow counts as passing. Native packaging and physical device qualification remain separate.

## Baseline evidence

Commit 2cf0e3b9b6d6d5c01f75cc56c246430de2f7014a: 3 of 7 PR workflows succeeded. Host and guest matrix: 12 of 14 jobs succeeded. HEVC H.264 fallback played and sought successfully on both local and native sources. WebM fallback failed in the WASM heap. Audit verification and guest connection passed. Settings-layout failed on overlapping collapsed content; browser smoke and Games tests missed hidden controls. Multi-guest throughput and phone FPS were unqualified.

## Required verification (new revision)

- [ ] audit-verification.yml — successful completed exact-commit run required
- [ ] browser-smoke.yml — successful completed exact-commit run required
- [ ] games-layout.yml — successful completed exact-commit run required
- [ ] guest-room-connect.yml — successful completed exact-commit run required
- [ ] mkv-audio-compat.yml — successful completed exact-commit run required
- [ ] settings-layout.yml — successful completed exact-commit run required
- [ ] rapid-ui.yml — successful completed exact-commit run required
- [ ] full-room-media.yml — successful completed exact-commit run required
- [ ] keyboard-shortcuts.yml — successful completed exact-commit run required
- [ ] subdl-browser.yml — successful completed exact-commit run required
- [ ] subtitle-search-regression.yml — successful completed exact-commit run required
- [ ] verify-fullbleed-icon.yml — successful completed exact-commit run required

- [ ] Verify both live web deployments and matching asset hashes.
- [ ] Verify native Windows/macOS/Linux, Android and iOS packaging and device playback.
- [ ] Verify actual HEVC WebM fallback, HDR behavior, high-resolution performance and FFmpeg distribution obligations.

The gate prints the actual passing count. Do not remove a test, lower its quality threshold, or publish an unqualified revision.
