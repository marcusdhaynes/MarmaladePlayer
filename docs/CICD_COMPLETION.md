# CI/CD completion register — Marmaladeum

Round 7 | 2026-12-03 (America/New_York) | repository: marcusdhaynes/MarmaladePlayer

## Scoring and evidence rules

This register implements both Universal GitHub CI/CD directives. Each category has equal-weight tasks within its prescribed category weight. Only V (verified) earns credit; U = unverified/open, P = implemented or queued with verification incomplete, B = blocked. No task is deleted or marked not applicable without evidence and documented rationale. New requirements can be appended with a documented denominator change. Baseline previous percentage is reconstructed conservatively from evidence available at the end of round 1, since no prior register existed. V+ in the authoring data is recorded as V in this file and represents newly verified this round. Final qualification remains mandatory even where a bounded baseline task passed. Historical checks do not imply current candidate release qualification.

Baseline main/checkpoint SHA: `a9d63ff7780f11efa3c8102abb7e60e3acca6527`. Round 1 repair SHA: `8f403870d14807ce40266fe2487b0115484485ec`. Round 2 candidate: `1f31e672fe36d31289517d3d9cbbd06998faa06b`. Round 3 candidate: `551e70b2807c6a96221cd711ca185f7212f3ea27`. Round 4 candidate: `63bf164be1f8ad0b83e87e76d93ee9c12dc634e3`. Round 5 candidate: `56fe51c8c011a5b6625a1e2ab1521aaaf1206f73`. Round 6 candidate: `e7e58cc2fcde988840483adec4775d9bb24e1dd6`. Round 7 candidate: commit containing this register (resolve via Git history); never substitute the checkpoint branch. Run numbers link to repository Actions. All pending candidates are unqualified; no publication authorized by this register. PR #37 is closed without merge; PR #38 full media verification at Round 4 terminated; Rounds 5–6 staged independently, Round 7 cumulative fast-forward to ci/completion-register after verifying terminal status. Historical staging ref preserved.

Previous verified: **23.70%**. Current verified: **24.95%**. Delta: **+1.25 percentage points**. Total 83; verified 21, unverified 45, pending 17, blocked 0. Same 83 requirements and denominators.

| Category | Weight | Previous verified | Current verified | Completion |
|---|---:|---:|---:|---:|
| Comprehensive Infrastructure Audit | 5% | 2/6 | 2/6 | 33.33% |
| Root-Cause Failure Resolution | 15% | 7/12 | 7/12 | 58.33% |
| Build Speed Optimization | 15% | 1/9 | 1/9 | 11.11% |
| Independent Platform Qualification | 10% | 3/7 | 3/7 | 42.86% |
| Test Reliability and Coverage | 10% | 1/6 | 1/6 | 16.67% |
| Infrastructure Resilience and Recovery | 10% | 0/7 | 0/7 | 0.00% |
| Dependency and Toolchain Stability | 5% | 0/5 | 0/5 | 0.00% |
| Queue and Concurrency Management | 5% | 0/4 | 1/4 | 25.00% |
| Artifact and Release Management | 5% | 1/6 | 1/6 | 16.67% |
| Live Deployment and Cache Verification | 5% | 1/5 | 1/5 | 20.00% |
| Security and Permission Integrity | 5% | 1/5 | 1/5 | 20.00% |
| Application Preservation Verification | 5% | 2/5 | 2/5 | 40.00% |
| Rollback and Regression Prevention | 5% | 1/6 | 1/6 | 16.67% |

## Task register

Each task records priority, independently verifiable acceptance, current status, implementation and verification evidence, relevant revision/run, and remaining blockers. Baseline SHA applies to existing infrastructure; round 1 SHA to round 1 changes; round 2 candidate denotes 1f31e672fe36d31289517d3d9cbbd06998faa06b; round 3 candidate denotes 551e70b2807c6a96221cd711ca185f7212f3ea27; round 4 candidate denotes the commit containing this document. A dash denotes no qualifying evidence, not a waiver.

### Comprehensive Infrastructure Audit (5%)

| ID | Priority | Requirement | Acceptance criteria | Status | Implementation | Verification | Commit | Workflow run | Remaining issue |
|---|---|---|---|---|---|---|---|---|---|
| A-01 | P0 | Inventory workflow files and triggers | Enumerate all workflow files at baseline, inspect trigger/job configuration | V | Round 4 inspected all 25 baseline workflow definitions, including trigger filters, jobs, matrices, permissions and deadlines; inventory appended | All 25 names/configurations read from baseline GitHub tree and files; inventory below | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | — | Full history/DAG audit remains A-03 |
| A-02 | P0 | Inspect recent run history and failure logs | Record representative success, failure and cancellation results and inspect failed jobs at baseline | V | Baseline review | 22 runs; seven failed, one cancelled; failed job logs retrieved | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47043889129](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889129), [47043888975](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043888975), [47043889032](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889032) | Broader historical review remains in A-03 |
| A-03 | P1 | Audit workflow DAG and execution history | Map dependencies, jobs, stalled runs, cancellations and repeated failures across all workflows | U | Recent run sample and audit matrix inspected | Full DAG/history not complete | — | — | Map all jobs |
| A-04 | P0 | Audit build and dependency manifests | Inspect build scripts, lockfiles, compiler/SDKs and packaging configs across every platform | U | Round 6 inspected native desktop npm/Cargo/Tauri manifests, mobile npm/Capacitor manifests, desktop/Android/iOS/extension build configurations; recursive tree checked | No package-lock.json or Cargo.lock tracked in the inspected tree; Tauri npm range and Rust stable toolchain float; mobile direct dependencies pinned but transitive resolution not locked | 56fe51c8c011a5b6625a1e2ab1521aaaf1206f73 | — | Inspect remaining prepare scripts, generated Gradle/Xcode configurations and all toolchain versions; lock reproducibly without app changes |
| A-05 | P0 | Audit deployment and permissions | Inspect Pages, DreamHost, release, artifact, permissions and external dependencies | U | Pages and DreamHost workflows inspected | Full permissions, settings and release audit incomplete | — | — | Repository settings and external host access |
| A-06 | P1 | Audit tests and acceptance coverage | Map every test to current intended behavior and classify failures | U | Failed test logs and targeted source review | Full test inventory not complete | — | — | Map complete test suite |

### Root-Cause Failure Resolution (15%)

| ID | Priority | Requirement | Acceptance criteria | Status | Implementation | Verification | Commit | Workflow run | Remaining issue |
|---|---|---|---|---|---|---|---|---|---|
| R-01 | P0 | Cross-browser audit hidden controls | Open current accordions; preserve export/import/reset assertions; pass all three engines | V | Round 1 test navigation repair | All three browser jobs passed | 8f403870d14807ce40266fe2487b0115484485ec | [47251132958](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47251132958) | Repeat qualification remains |
| R-02 | P0 | Rapid UI obsolete copy selector | Verify current Host copy control and all tested viewports | V | Round 1 Host selector and label assertions | Rapid UI passes at 1280x850, 390x844, 320x568; separate thumbnail test fails | 8f403870d14807ce40266fe2487b0115484485ec | [47251109188](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47251109188) | Thumbnail failure tracked separately |
| R-03 | P0 | Settings visual layout | Verify actual visible row and accordion non-overlap, navigation and accessibility on all viewports | V | Round 5 added six portable preference fixtures, retaining exact schema equality and all scoped resets; prior geometry and navigation repairs retained | Full Settings Layout run passed; all 13 reset groups verified with other preferences preserved and all four viewport tests passed (1366×900,390×844,320×568,768×540) | 56fe51c8c011a5b6625a1e2ab1521aaaf1206f73 | [47258057007](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47258057007) | Repeat final qualification |
| R-04 | P0 | Browser smoke toolbar and controls | Verify exact current toolbar and all player controls without weakened assertions | P | Round 3 enables real indicator settings; Round 5 replaces stale static server with real checkout asset routing and missing-script diagnostics | Run passed previous control failure but failed runtime syntax error from HTML fallback | Round 5 candidate | [47256558003](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558003) | Full browser smoke suite required |
| R-05 | P0 | Scene and frame navigation | Open Timeline accordion and pass all original scene/frame assertions | V | Round 2 Timeline navigation fix | Full Rapid UX and Subtitle Clock workflow passed; logs confirm previous/next scene cuts, adjacent decoded frames, repeated frame stepping and original subtitle/thumbnail assertions | 1f31e672fe36d31289517d3d9cbbd06998faa06b | [47252680156](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47252680156) | Repeat final qualification |
| R-06 | P0 | WebRTC test server | Serve real JS/modules with correct MIME and retain nonblack video plus no-error assertions | V | Round 2 real static fixture server with correct MIME and missing-script HTTP checks | Both Chromium and Firefox passed real nonblack decoded WebRTC video and runtime error assertions within otherwise failing Browser Smoke workflow | 63bf164be1f8ad0b83e87e76d93ee9c12dc634e3 | [47256558003](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558003) | Repeat at final gate |
| R-07 | P0 | Games and scoreboard | Pass layout, game session and all local file coverage | P | Round 6 separates three browser engines into independent matrix jobs; all original Chromium game tests and ten local-file passes per engine retained; fail-fast false | Prior games run attempted 111 MB of package downloads, 154 new packages and five upgrades; setup exceeded deadline (245 seconds) | Round 6 candidate | [47256558272](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558272) | Qualify all three matrix jobs and compare elapsed/runner usage |
| R-08 | P0 | Guest room connection | Identify click timeout and verify real guest joins | V | Round 3 real Host button selector | Two independent qualifying workflow executions passed invitation, room code, forced relay and guest-only relay | 63bf164be1f8ad0b83e87e76d93ee9c12dc634e3 | [47254084699](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47254084699), [47256558101](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558101) | Repeat final qualification |
| R-09 | P0 | Room leave/rejoin defect | Resolve infrastructure cause if proven; otherwise document application defect without modifying source; pass original test before final gate | V | Round 3 explicit new-host vs old-guest reconnection assertions | Full background sync/guest leave job passed including distinct new host, 12-second stability, leave, stop, logo, inside/outside rejoin windows, host gone, reload, role swap and aged host code | 63bf164be1f8ad0b83e87e76d93ee9c12dc634e3 | [47256558143](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558143) | Repeat final qualification; full media workflow remains incomplete |
| R-10 | P0 | Live subtitle diagnostic installation | Bound installation and verify complete diagnostic | P | Round 4 bounded dependency helper uses existing signed repositories, APT transport retries and timeout | Baseline diagnostic cancelled; new helper not qualified | Round 4 candidate | [47043889032](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889032) | Run live diagnostic |
| R-11 | P1 | Other failures and regressions | Classify and resolve every remaining relevant failed/cancelled workflow with logs | U | Round 6 failure-only diagnostic for 1080p encoder quality retained; Round 7 inspected all final media jobs | Full media now 13/14 passed, no cancelled jobs, 1080p live sender quality assertion remains failed; Games and Browser Smoke await new candidate qualification | e7e58cc2fcde988840483adec4775d9bb24e1dd6 | [47256558143](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558143) | Run cumulative PR candidate; diagnose exact encoder parameter without changing criteria |

| R-12 | P0 | Guest heap memory soak | All original memory-soak thresholds and duration pass repeatedly; investigate cause without changing app source or reducing assertions | P | Original ten-minute soak and heap thresholds unchanged; newest run passed all three original scenarios | Slow-link Chromium guest slope 0.14 MB/min, normal Chromium guest slope 0.63 MB/min (limit 3), peak 85.9 MB (limit 400), late-minus-early 24.9 MB (limit 48); Firefox guest playback/no-crash passed; earlier 6.78 MB/min failure remains intermittent | 63bf164be1f8ad0b83e87e76d93ee9c12dc634e3 | [47256558143](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558143) | Repeated passing runs required by acceptance criterion; do not mark verified yet |

### Build Speed Optimization (15%)

| ID | Priority | Requirement | Acceptance criteria | Status | Implementation | Verification | Commit | Workflow run | Remaining issue |
|---|---|---|---|---|---|---|---|---|---|
| S-01 | P0 | Representative baseline | Record elapsed baseline for applicable build/deploy/test workflows, distinguish queue time | V | Round 4 raw Actions job and step timestamp baseline; queue and summed runner seconds documented below | Observed baseline web, desktop, Android, iOS, full media and audit; sample candidate rapid and guest runs. Raw API job timestamps, not normalized connector summaries | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47043889147](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889147), [47043889194](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889194), [47043890177](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043890177), [47043889989](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889989), [47043889251](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889251), [47043889237](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889237), [47043888975](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043888975) | Cold/warm cache classification and comparable optimized benchmarks remain S-09 |
| S-02 | P1 | Parallel independent jobs and suites | Demonstrate independent matrix/test jobs without reducing coverage | P | Round 6 independent Games browser matrix, preserving all original tests and fail-fast:false | Prior serial multi-engine dependency installation timed out; new parallel qualification not run | Round 6 candidate | [47256558272](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558272) | Measure all three jobs and total runner usage; qualify coverage |
| S-03 | P1 | Dependency and compiler caches | Verify content-addressed cache keys and cold/warm reproducibility | U | Rust cache present in workflow summary | Hit rates, invalidation and npm/Gradle caches unverified | — | — | Audit caches |
| S-04 | P1 | Build once and reuse artifacts | Reuse verified identical output across compatible targets; avoid duplicate generation/installation | U | Pages and DreamHost independently stage identical web assets | No shared artifact implementation | — | — | Design qualified artifact reuse |
| S-05 | P1 | Changed-file/dependency-aware execution | Prove changes trigger all affected platforms and shared security gates | U | Existing paths in selected workflows | Coverage not proven | — | — | Dependency map and trigger tests |
| S-06 | P1 | Incremental builds and checkout/network economy | Measure safe incremental compilation and avoid unnecessary checkout/download | U | Not implemented | No benchmark | — | — | Audit build scripts |
| S-07 | P1 | Artifact compression and runner selection | Benchmark transfer/compression and runner size without reducing checks | U | Not implemented | No benchmark | — | — | Collect sizes and timings |
| S-08 | P1 | Early deterministic failures | Run relevant syntax/contract checks before expensive work; verify no regression | U | Existing syntax checks in games and audit | Full coverage not verified | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47251132958](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47251132958) | Map ordering across platforms |
| S-09 | P0 | Measured optimized speed and resource use | Compare repeated cold/warm, queue, tests, packaging, deployment and runner consumption under equivalent conditions | U | Baseline elapsed only | No comparable optimized benchmark | — | — | Collect phase timestamps and cache states |

### Independent Platform Qualification (10%)

| ID | Priority | Requirement | Acceptance criteria | Status | Implementation | Verification | Commit | Workflow run | Remaining issue |
|---|---|---|---|---|---|---|---|---|---|
| P-01 | P0 | Desktop build matrix | Windows/macOS/Linux independent matrix jobs all build successfully at baseline | V | Existing desktop matrix | All three jobs successful | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47043890177](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043890177) | Install/runtime/release qualification separate |
| P-02 | P0 | Android build and emulator | APK and independent emulator runs succeed at baseline | V | Existing APK and smoke workflows | APK and two emulator runs successful | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47043889989](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889989), [47044413084](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47044413084), [47044146367](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47044146367) | Physical device qualification separate |
| P-03 | P0 | iOS simulator build | Existing simulator build succeeds at baseline | V | Existing native iOS simulator workflow | Simulator workflow success | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47043889251](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889251) | Signing/device and distribution scope to audit |
| P-04 | P0 | Web platform qualification | Relevant browser, security, release gates and live revision all pass | U | Audit browser matrix passes on candidate | Browser smoke and room suites unresolved | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47251132958](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47251132958), [47251132972](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47251132972) | Complete shared qualification |
| P-05 | P0 | Browser extension qualification | Build/test/verify all supported extension packages and distribution | U | Extension workflow inventoried | No qualified run evidence | — | — | Inspect .mext and extension targets |
| P-06 | P0 | Independent publication gates | Prove unrelated platform failure cannot block qualified release and shared gates cannot be bypassed | U | Separate workflows present | Gate mapping and negative tests absent | — | — | Audit all deployment dependencies |
| P-07 | P0 | Coordinated and native release qualification | Determine supported channels, signing requirements, physical/runtime tests and aggregate gate where required | U | Simulator and desktop build baseline | No end-to-end release qualification | — | — | Inspect distribution requirements |

### Test Reliability and Coverage (10%)

| ID | Priority | Requirement | Acceptance criteria | Status | Implementation | Verification | Commit | Workflow run | Remaining issue |
|---|---|---|---|---|---|---|---|---|---|
| T-01 | P0 | Current intended UI contract | Verify all updated selectors/flows and regression assertions across supported sizes | P | Settings full suite, rapid UX, guest connection and audit pass; browser smoke and games fixes staged | Settings verifies 46 portable settings and all original scoped resets and four viewport layouts | 56fe51c8c011a5b6625a1e2ab1521aaaf1206f73 | [47258057007](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47258057007) | Complete browser and games tests |
| T-02 | P0 | Cross-browser audit coverage | All existing audit browser jobs pass without deleting assertions | V | Round 1 repair; diff reviewed | Chromium, Firefox, WebKit successful | 8f403870d14807ce40266fe2487b0115484485ec | [47251132958](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47251132958) | Repeat in final gate |
| T-03 | P1 | Deterministic fixtures | Audit external dependencies and fixture correctness, verify realistic test fixtures | P | WebRTC real static server qualified; browser-smoke server now uses same correct routing and explicit missing-script reporting | Both WebRTC browser runs passed; other smoke server pending | 63bf164be1f8ad0b83e87e76d93ee9c12dc634e3 | [47256558003](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558003) | Audit remaining external dependencies and fixtures |
| T-04 | P1 | Event-driven waits | Replace unjustified sleeps with bounded event or readiness conditions | U | Round 1 server readiness corrected | Other arbitrary sleeps remain | 8f403870d14807ce40266fe2487b0115484485ec | — | Audit suite |
| T-05 | P1 | Deduplication without coverage loss | Map duplicate assertions, preserve independent platform/security coverage | U | No deletions of meaningful tests in candidate | Full coverage inventory absent | — | — | Compare suites |
| T-06 | P0 | Repeated qualification | Repeat representative mandatory suites and record reliability, failures and rerun policy | U | One audit pass | No repeated candidate qualification | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47251132958](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47251132958) | Wait for full suite, repeat |

### Infrastructure Resilience and Recovery (10%)

| ID | Priority | Requirement | Acceptance criteria | Status | Implementation | Verification | Commit | Workflow run | Remaining issue |
|---|---|---|---|---|---|---|---|---|---|
| I-01 | P0 | Bounded jobs and timeouts | All jobs and potentially hanging stages have appropriate explicit deadlines | U | Round 1 audit job and subtitle install deadlines | Other workflows not comprehensively reviewed | 8f403870d14807ce40266fe2487b0115484485ec | — | Audit deadline coverage |
| I-02 | P0 | Server readiness and cleanup | Positive and negative readiness paths terminate and report useful diagnostics | P | Round 1 loop, process check and cleanup trap | Positive path passed on all engines; negative path not exercised | 8f403870d14807ce40266fe2487b0115484485ec | [47251132958](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47251132958) | Test failure path |
| I-03 | P1 | Network/registry/apt recovery | Bounded retry with backoff and jitter only for transient failures | P | Round 4 bounded signed installation helper retained; newest full media run had no setup cancellations | All 14 jobs completed setup; previous run 3 cancelled during install; games still failed installation; backoff/jitter and negative recovery qualification incomplete | 63bf164be1f8ad0b83e87e76d93ee9c12dc634e3 | [47256558143](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558143) | Qualify three-engine matrix and transient failure policy |
| I-04 | P1 | API limits and artifact propagation | Bounded API retries, artifact readiness and rate limit handling | U | Pages polls artifact visibility | No rate limit or failure-path qualification | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47043889194](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889194) | Audit retry semantics |
| I-05 | P1 | Runner, emulator and cache recovery | Test bounded recovery for verified transient runner/emulator/cache faults | U | Android emulator success baseline | No fault injection/recovery evidence | — | — | Audit |
| I-06 | P0 | Deployment recovery | Prove bounded retries and preserve known-good publication under transient failure | U | Pages retry steps present | Recovery/atomicity not verified | — | — | Design safe publication |
| I-07 | P0 | Deterministic failure handling | No retry masks deterministic app/security/test failures; incomplete artifacts cannot publish | U | Known failing assertions retained | End-to-end negative gate unverified | — | — | Qualify release failures |

### Dependency and Toolchain Stability (5%)

| ID | Priority | Requirement | Acceptance criteria | Status | Implementation | Verification | Commit | Workflow run | Remaining issue |
|---|---|---|---|---|---|---|---|---|---|
| D-01 | P0 | Manifest/lock consistency | All applicable dependency manifests and locks support reproducible installation | U | Workflow npm install patterns observed | Lockfile audit incomplete | — | — | Audit npm, Rust, Gradle, iOS |
| D-02 | P1 | Runtime/compiler/SDK pinning | Pin compatible supported versions, verify local/CI parity | U | Node 22 and selected browser versions observed | Full toolchain pinning unverified | — | — | Inventory exact versions |
| D-03 | P0 | Immutable action revisions and deprecations | Verify upstream commit SHAs and replace obsolete actions without breaking builds | U | Node 20 action warnings confirmed in baseline logs | No immutable pinning implemented | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47043889862](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889862) | Verify upstream revisions |
| D-04 | P0 | Vulnerability scanning and safe remediation | Audit dependencies and preserve behavior, report unsafely remediable findings | U | No dependency changes | No complete scan evidence | — | — | Run ecosystem scans |
| D-05 | P1 | Dependency minimization | Identify/remove only proven unused build dependencies and verify compatibility | U | No changes | Not audited | — | — | Compare dependency graph |

### Queue and Concurrency Management (5%)

| ID | Priority | Requirement | Acceptance criteria | Status | Implementation | Verification | Commit | Workflow run | Remaining issue |
|---|---|---|---|---|---|---|---|---|---|
| Q-01 | P1 | Development cancellation | Prove superseded development runs cancel safely while current relevant checks remain | U | Audit concurrency cancel enabled | Full trigger/concurrency mapping incomplete | — | — | Measure duplicate runs |
| Q-02 | P0 | Publication non-interruption | Prevent active production publication cancellation and stale overwrite | P | Round 6 shared fail-closed publication guard retained, contract test passed all eight scenarios | Guard test positive and seven negative cases passed, actual deployment non-interruption and cross-run ordering not verified | e7e58cc2fcde988840483adec4775d9bb24e1dd6 | [47259630814](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47259630814) | Safe publication concurrency/recovery rehearsal; no production writes |
| Q-03 | P0 | Release serialization | Prevent overlapping publication, mismatched revision and release metadata corruption | P | Per-target serialization maintained; active deploy cancellation disabled; automatic stale revision guard added | No production execution or cross-target lock verification | Round 5 candidate | — | Cross-target publication consistency and release metadata audit |
| Q-04 | P1 | Commit consolidation and queue measurements | Avoid superseding active runs and measure queue/runner consumption | V | Rounds 5 and 6 staged independent repairs while media remained active; consolidated candidate after terminal result; no active qualification cancelled or superseded in these rounds | GitHub REST raw timing: prior media queue 3s, runner 8087s; newest media queue 3s, runner 5838s. Both terminal before Round 7 PR update; staging branch retained, previous run evidence preserved | e7e58cc2fcde988840483adec4775d9bb24e1dd6 | [47251132962](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47251132962), [47256558143](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558143) | Continue monitoring queue/consumption and avoid duplicate checks at final gate |

### Artifact and Release Management (5%)

| ID | Priority | Requirement | Acceptance criteria | Status | Implementation | Verification | Commit | Workflow run | Remaining issue |
|---|---|---|---|---|---|---|---|---|---|
| F-01 | P0 | Baseline artifact inventory | Confirm native and Pages artifacts exist, nonempty, nonexpired and have digest metadata | V | Existing artifact uploads | Three desktop, Android, iOS simulator and Pages artifacts returned with sizes and SHA-256 metadata | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47043890177](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043890177), [47043889989](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889989), [47043889251](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889251), [47043889194](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889194) | Actual download and hash verification separate |
| F-02 | P0 | Artifact integrity and reproducibility | Download and independently verify exact bytes, contents, version, commit linkage and repeatability | P | Round 7 pins all eight Checkpoint 002 release asset names, sizes, SHA256 values from release metadata and adds independent download/hash/restore job | Release tag independently resolves to checkpoint SHA; total 184839538 bytes, metadata only; downloaded bytes and native signing/runtime not yet qualified | Round 7 candidate | — | Actual download hash and native packaging/reproducibility verification |
| F-03 | P0 | Release publication and availability | Verify intended download/update channel and release metadata including signing | U | Native workflow success | Release availability/metadata not verified | — | — | Audit releases |
| F-04 | P0 | Artifact availability before deploy | Verify artifact identity, visibility and failure handling before publication | U | Pages visibility check executed | Negative cases and exact digest link not qualified | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47043889194](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889194) | Test propagation/failure |
| F-05 | P1 | Naming, retention and race safety | Verify unique artifact naming, retention and collision-free association | U | Existing names observed | Policy audit incomplete | — | — | Review artifact lifecycle |
| F-06 | P0 | Automatic update compatibility | Verify update metadata, package installation and original update mechanisms end to end | U | Baseline web update identity tests exist | End-to-end updates unverified | — | — | Test distribution clients |

### Live Deployment and Cache Verification (5%)

| ID | Priority | Requirement | Acceptance criteria | Status | Implementation | Verification | Commit | Workflow run | Remaining issue |
|---|---|---|---|---|---|---|---|---|---|
| L-01 | P0 | Baseline production revision and hashes | Historical actual deployed baseline identity and all stamped asset hashes verified for both domains | V | Existing release stamping and verification steps | Logs confirm exact baseline SHA and 37 live asset hashes at both sites | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47043889147](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889147), [47043889194](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889194) | Current candidate publication separate |
| L-02 | P0 | Current live version and assets | Independently verify actual current deployed revision and all required asset bytes after qualified publication | P | Round 7 read-only live comparisons use independently downloaded and verified Checkpoint 002 web snapshot; checks both domains | Prior live checks historical only; new workflow pending | Round 7 candidate | — | Verify both current live endpoints; repeat after qualified publication |
| L-03 | P0 | Pages configuration and routing | Confirm source/output, domain, base paths, permissions and routing | U | Existing deployments succeeded | Settings and routing coverage incomplete | — | — | Inspect Pages configuration |
| L-04 | P0 | Cache and service worker correctness | Verify cache invalidation and offline/local data without destructive resets | U | Offline shell contract tests present | Full live stale-cache test absent | — | — | Test update path |
| L-05 | P0 | Live functionality and data preservation | Verify live essential features, links, active operations and user preferences/data unchanged | U | Domain health baseline success | Full independent verification absent | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | [47102141127](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47102141127) | Live smoke without production mutation |

### Security and Permission Integrity (5%)

| ID | Priority | Requirement | Acceptance criteria | Status | Implementation | Verification | Commit | Workflow run | Remaining issue |
|---|---|---|---|---|---|---|---|---|---|
| X-01 | P0 | Least privilege and credentials | Audit all workflow permissions, secret scope, checkout persistence and repository rules | P | DreamHost explicit contents:read permission and main-only publication gate added; existing SSH key handling unchanged | No trusted host key available; host verification remains disabled in baseline; candidate not deployed | Round 5 candidate | — | Obtain trusted host key and qualify all permissions and credentials |
| X-02 | P0 | Supply-chain and vulnerability protections | Verify scanners, immutable actions and dependency remediation without suppression | U | No security checks removed | Full scan/pinning unverified | — | — | Audit and run scanners |
| X-03 | P0 | Signing and artifact privacy | Confirm signing, sensitive file exclusions and scoped publication | U | No changes to signing | Artifact privacy/signing unverified | — | — | Audit package contents and web staging |
| X-04 | P0 | Branch protections and release safeguards | Verify no weakening and qualify relevant protection settings | U | No protection changes made | Actual branch settings not fully inspected | — | — | Read rules and permissions |
| X-05 | P0 | No unauthorized costs or secrets | Infrastructure-only candidate adds no paid service or credential and no secret-bearing diff | V | Round 1 diff verified; round 2 planned tests/docs only | No service/billing/secret changes in reviewed round 1 diff | Round 2 candidate | — | Recheck every subsequent diff |

### Application Preservation Verification (5%)

| ID | Priority | Requirement | Acceptance criteria | Status | Implementation | Verification | Commit | Workflow run | Remaining issue |
|---|---|---|---|---|---|---|---|---|---|
| C-01 | P0 | Infrastructure-only diff | Verify exact baseline-to-candidate paths are exclusively tests/workflows/docs | V | Round 6 cumulative comparison 23 paths; Round 7 adds CI-only fixture, verification script and workflow plus register | Round 6 full comparison; Round 7 candidate comparison required before ref update | e7e58cc2fcde988840483adec4775d9bb24e1dd6 | — | Recheck full final diff |
| C-02 | P0 | Checkpoint and production ref unchanged | Verify main and checkpoint remain at baseline until qualification | V | Round 1 refs verified again in round 2 | main and checkpoint/002 resolve to baseline | Round 2 candidate | — | Recheck each round |
| C-03 | P0 | Application behavior and appearance | All required runtime and visual tests pass without modifications | U | No application source changes | Several runtime suites fail | — | — | Full qualification |
| C-04 | P0 | Data, security, integrations and architecture | Verify no changes to source/config/data and live integrity | U | Candidate scope limited to infrastructure | No external state verification | — | — | Final diff plus live verification |
| C-05 | P0 | Pre-commit and final verification | Syntax, dependencies, build, tests, artifacts, cache/security and complete diff reviewed; record limits | U | GitHub diff review completed for round 1 | No local full execution; candidate tests pending | 8f403870d14807ce40266fe2487b0115484485ec | — | Qualify via CI |

### Rollback and Regression Prevention (5%)

| ID | Priority | Requirement | Acceptance criteria | Status | Implementation | Verification | Commit | Workflow run | Remaining issue |
|---|---|---|---|---|---|---|---|---|---|
| B-01 | P0 | Preserve Checkpoint 002 | Verify exact immutable baseline SHA remains reachable via checkpoint branch | V | Checkpoint branch created prior to directive | Ref verified at exact baseline SHA | a9d63ff7780f11efa3c8102abb7e60e3acca6527 | — | Maintain indefinitely |
| B-02 | P0 | Inventory all known-good releases and checkpoints | Record all branches/tags, backups, integrity and restore references | U | Round 7 inspected branch inventory (42 returned), checkpoint/002 and historical checkpoint branch, baseline backup release tag and first 30 release records | checkpoint/2026-11-26-pre-major-update at bc19300196c6c9ab7ef6f291d59d6a08a0e40b81; baseline release tag resolves to exact checkpoint SHA; release assets have digest metadata. Connector denied tag-list endpoint and complete release pagination not finished | e7e58cc2fcde988840483adec4775d9bb24e1dd6 | — | Enumerate all tags/releases and verify recoverability of known-good releases; no claim of full inventory |
| B-03 | P0 | Verified rollback artifact and procedure | Verify restoration and exact publication in safe non-production rehearsal | P | Round 7 added independent download verification, safe archive extraction, Git bundle verification/clone/checkout/fsck and stamped web asset check; live HTTPS comparisons read-only | Pinned metadata and tag identity verified; actual restore job not run | Round 7 candidate | — | Complete nonproduction restore and publication rehearsal; do not restore live without separate qualification |
| B-04 | P0 | Atomic safe publication | Demonstrate failed deployment cannot damage functioning production; safe ordering and recovery | P | Round 6 adds nonproduction publication-guard contract tests covering stale, invalid, missing and API-error inputs; Round 5 serialization retained | No atomic directory swap implemented or tested; no production writes | Round 6 candidate | — | Prove atomic staging and rollback under actual transfer failure |
| B-05 | P1 | Permanent regression prevention | Add/verify relevant regression tests, diagnostics, config/cache/permission checks for resolved failures | P | Round 6 read-only guard contract workflow passed eight scenarios; 1080p failure-only diagnostics retained; Round 7 backup verification workflow added | Guard tests passed; broader permanent regression coverage, cache/permissions and rollback qualification incomplete | e7e58cc2fcde988840483adec4775d9bb24e1dd6 | [47259630814](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47259630814) | Complete remaining protection and regression tests |
| B-06 | P0 | Final comprehensive acceptance | Every applicable criterion verified, repeated runs, live and download qualification, no unapproved cost and exact infra diff | U | Register created this round | Final gate not met | — | — | No completion declaration until all verified |

## Baseline performance (wall time, includes queue; seconds)

| Workflow | Baseline run | Elapsed seconds | Candidate evidence |
|---|---:|---:|---|
| DreamHost | 47043889147 | 202 | Not deployed |
| Pages | 47043889194 | 315 | Not deployed |
| Desktop matrix | 47043890177 | 518 | Not requalified |
| Android APK | 47043889989 | 258 | Not requalified |
| iOS simulator | 47043889251 | 260 | Not requalified |
| Permanent backup | 47043889177 | 281 | Not requalified |
| Host/guest media | 47043889237 | 2149 | 47251132962 in progress at observation |
| Cross-browser audit | 47043888975 | 496 | 47251132958: 173 seconds, successful vs baseline failed |

The audit wall time decreased 65.12% on these observed runs; differing failure outcomes, queue and cache conditions make it **not** a qualified speed improvement. Queue time, cold/warm builds, test/packaging/deploy phases, commit-to-publication and aggregate runner consumption require detailed step timestamps and comparable repeat runs. No benchmark fabricated.

## Round 2 changes and remaining gates

- Cross-browser audit verified; rapid UI subtest verified, while its thumbnail suite remains failing.
- Baseline artifact digest metadata and historical live revision/37 asset hashes recorded for both hosts.
- Candidate changes: test WebRTC fixture server serves actual checkout and records missing scripts; timeline test opens current accordion; visual geometry excludes collapsed rows and includes visible summaries. Existing assertions retained. Candidate not qualified. PR #37 remains active, no production merge.
- Remaining critical: guest leave/rejoin assertion, guest connection timeout, browser smoke hidden buffer control, settings category jump, scene/frame and games qualification, dependency and deployment security audit (existing DreamHost host-key checking disabled), shared release gates, artifact reuse, comparable performance benchmarks.
- No application source, production data, checkpoint or main branch change authorized. No new paid service. Local full browser tests unavailable via connector; use GitHub Actions for runtime verification. Next priority: finish active PR verification, diagnose genuine app defects without altering source, then qualify candidate and harden production publication before merge.

## Round 3 — evidence and changes

- [47252680156](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47252680156) passed fully at 1f31e672fe36d31289517d3d9cbbd06998faa06b; 154 seconds elapsed, versus failed round 1 [47251109188](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47251109188) at 103 seconds. Different execution coverage and queue/cache conditions preclude a speed comparison. The test now reaches and passes all scene/frame assertions; R-05 verified.
- [47252680101](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47252680101) failed at visual row overlap. Inspection shows the current Player Displays grid has two columns; a single vertical ordering assertion is not a valid collision test. The replacement checks all independent visible rectangle pairs on both axes and reports labels and measured intersections. Legacy hidden dropdown routing remains tested via existing public layout API. No application changes.
- [47251132939](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47251132939) cancelled during browser installation; [47251132962](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47251132962) still in progress at observation, with one cancelled encoder install and repeated Host-in-Settings assertion failure. Explicit current Host action creates a new room, so the updated test distinguishes its intended new host connection from old guest reconnection; no reconnect/leave assertion removed for other exit paths. Candidate remains pending, not credited.
- Guest connection baseline fails at removed rapidCreateRoom selector; updated to real Host action; existing guest workflow includes validation branch only in addition to main, with existing paths preserved. Browser indicators enabled via current Settings UI before original real clicks. Existing browser smoke PR qualification must run against the new candidate before merge.
- Main and checkpoint/002 independently resolved to a9d63ff7780f11efa3c8102abb7e60e3acca6527. No current production release, security configuration or data change. Local end-to-end execution unavailable. Full timing breakdown, cost/runner usage, artifact download, production ordering and SSH host-key hardening remain open. Next: verify settings and guest runs, then consolidate qualification PR when existing host/guest run terminates.

## Round 4 — workflow inventory (baseline a9d63ff7780f11efa3c8102abb7e60e3acca6527)

All 25 baseline definitions inspected; path-filtered entries retain their exact filters in the linked source. D = workflow_dispatch, P = push, PR = pull_request, M = main, * = any configured branch, — = no explicit deadline.

| Workflow | Triggers | Job IDs / matrix | Job deadline minutes |
|---|---|---|---|
| android-apk.yml | P(M, paths), D | android-apk | 40 |
| android-smoke.yml | workflow_run(Android APK completed) | smoke | 30 |
| audit-verification.yml | P(M), PR(M), D | contracts; browser (chromium/firefox/webkit) | — |
| browser-smoke.yml | P(M), PR(M), D | chromium | 15 |
| deploy-dreamhost.yml | P(M), D(rollback_ref) | build-and-deploy | — |
| desktop-native.yml | P(M, paths), D | desktop (Windows/macOS/Linux) | 65 |
| domain-health.yml | P(M, paths), schedule 17,47, D | public-domain | 8 |
| full-room-media.yml | P(M), PR(M), D | full-media-flow (live/720/1080/multi/network); playback-continuity; long-playback; realistic-room; guest-join-audio; background-tab-sync; large-file-memory; host-room-stability; resume-position; far-host-quality | 12/12/20/25/12/15/20/40/8/35 |
| games-layout.yml | P(M, paths), PR(M), D | visual-regression | 8 |
| guest-room-connect.yml | P(M, paths), PR(paths), D | host-and-guest | 8 |
| ios-native.yml | P(M, paths), D | ios | 55 |
| keyboard-shortcuts.yml | P(*, paths), D | shortcuts | 10 |
| live-room-discovery.yml | P(M, paths), D | verify-live-signaling | 8 |
| live-subtitle-diagnostic.yml | P(M), D | check | 10 |
| media-library-extensions.yml | P(M, paths), D | package; safari-project (needs package) | 12/— |
| mkv-audio-compat.yml | P(M, paths), PR(M, paths), D | mkv-audio | 12 |
| pages.yml | P(M), D | deploy | — |
| permanent-version-backup.yml | P(M), D | snapshot | 20 |
| rapid-ui.yml | P(*, paths), D | rapid-ui | 15 |
| repair-icons.yml | P(M, paths), D | repair | — |
| settings-layout.yml | P(*, paths), D | visual-layout | 12 |
| subdl-browser.yml | P(*, paths), D | chromium | 12 |
| subdl-service-health.yml | P(*, paths), D | probe | 5 |
| subtitle-search-regression.yml | P(*, paths), D | test | — |
| verify-fullbleed-icon.yml | PR(M, paths), D | icon-check | — |

Source: [baseline workflow directory](https://github.com/marcusdhaynes/MarmaladePlayer/tree/a9d63ff7780f11efa3c8102abb7e60e3acca6527/.github/workflows). A-01 verified; A-03, I-01, security audit and gate qualification remain open.

## Round 4 — measured queue and runner baseline

Queue = earliest job started_at minus run created_at; runner consumption = sum of each job completed_at minus started_at. These are second-resolution GitHub REST timestamps, not billing minutes. Workflow elapsed includes waiting, execution and finalization. Matrix consumption is additive, not wall time. 

| Run | Workflow | Queue s | Runner s | Elapsed s | Outcome |
|---|---|---:|---:|---:|---|
| [47043889147](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889147) | DreamHost | 185 | 16 | 202 | Pass |
| [47043889194](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889194) | Pages | 263 | 51 | 315 | Pass |
| [47043890177](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043890177) | Desktop matrix | 74 | 687 | 518 | Pass |
| [47043889989](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889989) | Android | 144 | 113 | 258 | Pass |
| [47043889251](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889251) | iOS simulator | 133 | 127 | 260 | Pass |
| [47043889237](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043889237) | Full media | 590 | 5614 | 2149 | Fail |
| [47043888975](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47043888975) | Audit | 57 | 275 | 496 | Fail |
| [47251132958](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47251132958) | Candidate audit | 4 | 227 | 173 | Pass |
| [47252680156](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47252680156) | Candidate rapid UI | 39 | 115 | 154 | Pass |
| [47254084699](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47254084699) | Candidate guest connection | 3 | 42 | 45 | Pass |

Phase samples: desktop Package native app steps 190/150/128 s (matrix, compilation+packaging combined), Android Build Installable APK 75 s, iOS install+prepare 8 s; Pages upload 3 s and deployment 7 s, DreamHost rsync 3 s; Rapid UI test 10 s, PiP 1 s, thumbnail timing 11 s; candidate guest browser install 24 s. Zero-second measurements in API are below timestamp precision, not zero actual work. No cold/warm cache classification or comparable optimized publication run; no speed credit claimed beyond representative baseline S-01.

## Round 4 — repairs and evidence

- Guest connection passed all four real cases; R-08 verified. Latest settings failed with closed Quality row geometry overlapping Player Displays summary; explicit closed-details ancestor exclusion added without changing actual overlap assertions.
- Prior full media completed with 9 successful jobs, 3 cancelled setup jobs and 2 failed jobs. Azure mirror network stalls repeated in log; CI-only common helper now bounds Playwright and package operations, sets APT transport retries/timeouts without bypassing signature verification, and skips redundant package download only for installed packages with executable checks. Applied to full-room, games, browser smoke, live subtitle diagnostic; actual runner verification pending.
- R-12 appended for memory-soak assertion (6.78 MB/min guest heap trend). Far-host 1080p test itself passed; neither slope threshold nor duration changed. R-09 still pending new Host-role test. All previous 82 IDs and acceptance criteria retained.
- Main/checkpoint verified at baseline before work. No application source, data, production deployment, secrets or paid services modified; complete candidate diff checked before ref update. No current live requalification. Next: consolidate draft PR and verify corrected browser and media workflows, investigate memory soak, then deployment ordering and security hardening.

## Round 5 — qualification evidence and independent publication hardening

- [47256558016](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558016) passed all audit jobs again; [47256558101](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558101) passed all four real guest connection modes again. No duplicate completion credit.
- [47256558003](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558003) passed real nonblack decoded WebRTC video on both Chromium and Firefox, including no-runtime-error assertions (R-06 verified). Whole workflow failed in separate browser-smoke test due to HTML response parsed as JS; its fixture server now serves the actual checkout with correct MIME and reports local script HTTP failures. No assertions removed.
- [47256558143](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558143) background sync and full guest-leave/role-swap job passed (R-09 verified). 720p and long-playback jobs previously cancelled during setup now passed. Nine jobs passed, one failed (1080p sender quality wait at tests/full-room-media.mjs:938), four in progress at observation. Memory-soak requirement remains unverified. No memory, quality or timing thresholds reduced.
- [47256537957](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256537957) passed all 13 category navigation checks and initial geometry; failed exact settings schema guard. Added six explicit missing fixtures: resume-playback=false, guest-rejoin-minutes=15 and show-player-status/rotate/fps/buffer=true. Exact schema comparison and all scoped reset checks remain. Expected total 46, awaiting full run.
- [47256558272](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558272) failed bounded dependency setup at exit 124. This is a fail-fast deadline, not successful recovery; no credit for I-03 or R-07.
- Both production workflows now use cancel-in-progress:false, main-only execution and bounded latest-main SHA guard before automatic publication. Pages repeats the guard before each deployment retry. DreamHost retains deliberate rollback from main workflow dispatch. Added explicit contents:read and 20-minute job deadline. These are unqualified candidates, not deployed; per-target concurrency does not guarantee FIFO, guard is not atomic cross-target protection, and SSH host verification and atomic rsync remain open. No credentials or production state modified.
- New candidate staged on ci/round-005-staging while full media remains active on PR #38. Next round: retrieve register from staging branch, inspect active results, then fast-forward ci/completion-register to staging candidate after media terminates, preserving all commits; no production merge.
- Latest observed elapsed times: candidate audit 136s vs prior successful 173s (21.39% less); Guest Connection 403s vs prior successful 45s (queue/setup conditions not controlled); Browser Smoke 64s failed vs 89s failed earlier. None establish controlled build speed improvements. Current cold/warm benchmarks and commit-to-publication measurements remain incomplete.

## Round 6 — settings qualification, independent Games matrix, and publication contracts

- [47258057007](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47258057007) passed complete Settings Layout at Round 5 SHA 56fe51c8c011a5b6625a1e2ab1521aaaf1206f73; all four viewport tests, all thirteen scoped resets and round-trip exact 46-key schema pass. R-03 verified. 
- [47256558143](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558143) observed 12 of 14 jobs passed, one 1080p encoder assertion failed, one far-host/memory-soak job active. Large-file memory, realistic room and host room stability now successful; no new credit for R-12 until original memory-soak threshold and repeated runs pass. Added failure-only diagnostic of actual track dimensions, track frame rate, encoder bitrate/framerate and connection state; original 30-second deadline and thresholds unchanged.
- Games log [47256558272](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558272) requested 111 MB of archives (154 new packages, 5 upgrades); installation lasted 245 seconds before deadline exit 124. Candidate matrix separates Chromium/Firefox/WebKit with fail-fast:false and per-job 12-minute deadline, preserving all five Chromium game checks and ten browser-local-file iterations per engine. No measured optimization credit until comparable successful execution and runner usage are measured.
- Added CI-only reusable publication guard for automatic DreamHost and all Pages attempts, fail-closed on non-main, malformed SHA/repo, stale or unavailable API response. Added isolated mocked tests and path-triggered read-only guard workflow, no production credentials or mutations. Actual production serialization/atomicity not yet qualified; DreamHost trusted host key remains unresolved.
- Partial native dependency audit: tree lists desktop/package.json, desktop/src-tauri/Cargo.toml, desktop/src-tauri/tauri.conf.json, mobile/package.json, mobile/capacitor.config.json; no tracked npm or Cargo lockfiles in recursive tree. Tauri CLI ^2.0.0, Rust dependency major 2, stable compiler; Capacitor direct pins 8.6.0/8.0.0, Node 22, Java 21. Existing npm install not npm ci; Rust cache present, no complete lock or cold/warm proof. No dependencies changed. A-04/D-01 remain open.
- Settings timing [47258057007](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47258057007): queue 3s, runner 54s, elapsed 57s; npm 2s, browser dependency setup 24s, complete settings test 21s. Prior failed settings [47256537957](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256537957): queue 3s, runner 41s, elapsed 45s; browser 26s, test 5s until failure. No comparable speed improvement. Games setup 245s, runner 254s, elapsed 257s. 
- Continue on staging branch while PR #38 media run active, no redundant full workflow or cancellation. Next: after terminal media result, fast-forward PR branch to cumulative staged candidate and qualify Games/browser and guard; prioritize memory soak and secure atomic release rehearsal. Main/checkpoint unchanged; no production deployment or app source changes.

## Round 7 — consolidation, memory-soak evidence and independent restore qualification

- [47256558143](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47256558143) finished with 13 successful jobs and one failure (1080p original live encoder quality assertion). Zero cancellation. Far-host 1080p and all three original memory-soak scenarios passed. Slow-link Chromium guest: early 12.6 MB, late 13.3 MB, peak 16 MB, slope 0.14 MB/min; normal Chromium guest: early 31.5 MB, late 56.4 MB, peak 85.9 MB, slope 0.63 MB/min. Original limits growth <48 MB, slope <3 MB/min, peak <400 MB. Firefox guest moved 571.0 seconds in 601.7 seconds without crash; heap not available by original design. Prior 6.78 MB/min failure requires repeated qualification; R-12 pending.
- [47259630814](https://github.com/marcusdhaynes/MarmaladePlayer/actions/runs/47259630814) passed actual Bash syntax and Node publication guard contract (one test containing eight scenarios). Queue 2s, runner 6s, elapsed 8s. No credit for full production serialization, security or atomic recovery; guard is one verified component.
- Consolidation after the preceding full-media run ended. Round 5 and Round 6 staged commits retained, no cancellation requested. Q-04 verified based on safe consolidation and recorded queue/runner metrics. PR #38 remains draft; main and checkpoint untouched.
- Checkpoint release [marmalade-backup-a9d63ff7780f](https://github.com/marcusdhaynes/MarmaladePlayer/releases/tag/marmalade-backup-a9d63ff7780f) resolves to a9d63ff7780f11efa3c8102abb7e60e3acca6527. API lists eight nonempty assets with SHA256 digests: Android APK, Git history bundle, iOS simulator ZIP, Linux AppImage, macOS DMG, web tarball, Windows EXE and SHA256SUMS. Total 184839538 bytes. These are metadata, not independent byte verification. The release workflow historically uses --clobber, so the pinned local manifest detects unexpected replacement; server-side immutability is not asserted.
- Added .github/fixtures/checkpoint-002-release.json, .github/scripts/verify-checkpoint-assets.py and read-only PR workflow .github/workflows/ci-checkpoint-qualification.yml. It downloads the eight assets, verifies exact names/sizes/digests, safely extracts the web tarball, verifies and clones the Git bundle, checks out exact SHA, checks clean status and fsck, verifies local web build identity and hashes, then compares both live domains. No production deployment. Verification pending. Native installers not executed, signing and automatic updates remain open.
- Observed same full-media elapsed 1520s in both runs (queue 3s in both), runner sum 8087s → 5838s (27.81% lower), combined browser/encoder-install steps 4040s → 744s (81.58% lower). Earlier run cancelled three jobs, newer run finished all 14 with one failed assertion; differing workloads/cache/network prevent controlled speed claims. Cold/warm and commit-to-publication measurements remain open.
- Branch inventory and first 30 releases inspected. Historical checkpoint branch confirmed; connector refused Pages configuration and tag enumeration endpoints, so full rollback inventory and Pages settings remain unverified. No credentials or data altered, no paid service added. New workflow incurs normal runner/network use; billing not independently available.

**INCOMPLETE — 24.95%**
