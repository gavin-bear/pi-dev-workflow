# 1.9.1 resumed follow-up final independent review

Date: 2026-12-11 (Asia/Shanghai). Read-only source/evidence review; no external model requests or credential access. Only this report was written; source was not modified.

## Conclusion

No remaining blocking finding in the reviewed runtime fix, RW changes, and actual-host acceptance evidence. The earlier unbounded runtime-probe SIGTERM issue is closed by using existing runTaskProcess rather than a second lifecycle implementation. WORKFLOW_STOP_UNCONFIRMED is preserved unchanged. This review does not certify external Provider cancellation/model quality, user-project acceptance, long-term optimization, or configured GitHub branch protection.

## Independently verified

- Executed current `node --test tests/script-runtime.test.mjs`: 3/3 pass. Real candidate ignores SIGTERM; it is rejected in about 8.18 seconds within the asserted 12-second window and PID check returns ESRCH. Positive genuine Node, absent Node, relative override, Pi/Bun metadata, old Node, and invalid output cases are covered. Native Node uses its existing executable; compiled Pi selects separately validated Node >=22.19. An explicitly configured local executable remains a trusted local-user boundary, not an OS sandbox or authenticity proof against a malicious binary lying in its output.
- Executed `npm run check:rw`: 29 current / 28 baseline contracts, zero errors, independentReviewRequired=true. Independently compared all eight source/problem/improvement/protected behavior/scope/test columns of all 28 historical rows with Git b0bd00c; byte-equal. RW-05/08/17 only update status/evidence. RW-29 is grounded in the explicit user follow-up and reproduced official binary problem. Four historical RW checker test definitions are retained; count is derived rather than fixed at 28.
- Read complete official macOS single-file final RPC log: full regression passes, including previously timing-out pair-single and subsequent workflow paths. Runtime probe evidence correctly identifies executable Pi with Bun 1.4.4. Script-based evaluation still needs Node >=22.19; in-process native workflow remains native.
- Read 360/360 full-test log (0 failed/cancelled/skipped). This log plus the independently rerun current runtime tests supports the final code review; package-level rerun belongs to release validation.
- Parsed 790 raw actual-host SSE events and eleven-scenario receipt for pinned Pi Web 2ca2638e. Checked task snapshots: guided requirements attempts stay 1; gate development attempts stay 1 across real host process restart, verification increments from 1 to 2 only after explicit retry approval. Budget and model-call comparisons are asserted before retry approval, not after mutation. Real gate PID absence is checked, not merely SIGTERM dispatch.
- Requirements, development, and review cancellation snapshots preserve their phases and have reason=aborted, no acceptance, no unsettled model calls. Actual offline fixture start/abort records correspond to analyst/worker/reviewer requests. The delay fixture is enabled only by PI_OFFLINE=1 plus explicit control file; it receives the real streamOptions.signal and ends its local stream when aborted.
- Stale approval transport returns HTTP 200/success:null and is semantically ignored. The current pending approval, phase, and model records remain unchanged; do not describe this as an HTTP 4xx rejection. Genuine persisted old resume button is rejected with the native task-unavailable response and leaves replacement task current. I visually viewed the expired-resume-card screenshot and the refusal text is visible.
- Official single-file actual PTY TUI receipt reports Escape refusal, requirements phase, source unchanged, direct process reaped, SIGKILL required. Read script: cleanup is now bounded with TERM then KILL and waitpid, instead of the previous indefinite wait. This proves this refusal path only.

## Nonblocking evidence caveat

I visually viewed `web-final/narrow.png`: although the test waited for sidebar-open class removal, the sidebar slide-out animation and backdrop are still present at capture time. This image does not prove an unobstructed 390px full chat layout. If responsive screenshots are claimed as clean, wait for the actual animation/geometry to settle or disable animations before recapturing; otherwise disclose this limitation. It does not invalidate actual narrow-screen approval stop or the recorded state machine results. Q06 full design quality remains unaccepted.

## Reviewed SHA256 snapshot

91b137b6776e70d7f481412d6f4b574b735787b076da7a225e0f6c7f9b298fca  extensions/task-process.mjs
db530594742d5b83f30a43a139b8de613a7b037c2688d8acc189393c437ccfe9  extensions/index.ts
468d55b6f8d6c6d90a973642aa479d5bb077e4519d2b8b79cb2b9b7697719c74  tests/script-runtime.test.mjs
dc6cc0e253514f64a73e7e6627a42aee2ca41febfbb9e86f1a4d3f36244c1ca7  scripts/test-pi-web.mjs
c0baf22fbdb7c32fb9143bb179566b80b3de99df1449ddfe0ab8646af5a7f387  scripts/test-pi-tui.py
93e7ab9c42e93fb80cfe97be25efdf4b4df3cbca6e1e416a07a6682ef09774ef  scripts/fixtures/provider.ts
8415bffd457f47ef4d0ca4f82d73b6048d398bd3647910db08390848429c976c  REAL-WORLD-REGRESSIONS.md
918e844601b372d402ceb12b9375223ea51194d471662e32108f741ceabc4bee  config/rw-tests.json
f0cdedad83e2ad329e37019ddbadbefdf61cf16a2ed96f038ac65e296d80b905  tests/rw-maintenance.test.mjs
adcfd58f6f4f7d2db43c1045c43496de39b161aa34f317b73062535f449ed144  AGENTS.md
a50b4dd14004a5b9304d5c3de0bb86ff063d94b40be20399c78adf3d3fa87bf5  evidence/1.9.1/followup/web-final/receipt.json
b253da0525a809a456752f4e8b9499512ed20d02ab633b2b1bfbcc2e4273c9aa  evidence/1.9.1/followup/web-final/model-cancellation.jsonl
764ec2a8ce0288905b139431b4258950082c7fa36666982e9025bcafc471e834  evidence/1.9.1/followup/tui-singlefile/receipt.json
917f99f8cc693131916b5d68e24c23d487b0860b04b38db55338b6f473627f27  evidence/1.9.1/followup/logs/singlefile-rpc-final.log
4bdfab2337bd6da42d22aa92eb2b57631ec05c722e4738a815adea9d534a8643  evidence/1.9.1/followup/logs/final-test.log


## Final screenshot/evidence packaging addendum

The nonblocking narrow screenshot caveat above is now closed. Reviewed final test-pi-web.mjs: it waits for actual sidebar right edge <=1px and backdrop computed opacity=0 before capturing. Independently visually opened the replaced web-final/narrow.png: full 390px chat, accepted result, input and controls are unobstructed; no sidebar/backdrop remains. The prior raw screenshot/receipt directory was retained separately as web-final-before-layout-wait. This proves the captured layout state only, not full Q06 visual/design quality.

Re-read the actual rerun eleven-scenario receipt and pi-web-release.log: all eleven scenarios pass. Re-compared all 28 historical protection/test columns with b0bd00c after heading/status/evidence-path updates: still identical. Current matrix has 29 contracts and all declared evidence files exist. Updated source-package builder includes matrix-declared evidence paths (plus final test log) so archive-offline check:rw can resolve those paths without Git. Inspected builder only; did not execute a new package build. Its evidence input is trusted reviewed repository content, not an arbitrary-input sandbox. Final package extraction, checksums and complete package tests remain the release owner's validation step.

No new blocking finding. These byte hashes supersede the corresponding entries in the prior snapshot:

c9e3d17a9026bb6aad215351bfb989175617015f02bafb086212a04d3d8d6e98  scripts/test-pi-web.mjs
37fd3075e11d3f8f2e2d0395fcb93a0f54704b7d7bb69da2c256c0c6aa5f6349  scripts/package-release.py
07b5ea4b23c3fb485025aba790c5dcbc759806a534f91c429294d17a67ee146b  REAL-WORLD-REGRESSIONS.md
f6b2ea05f4751aeefd32925a743f09bc0685211e5e26c80a4af2e24438f7b6ff  evidence/1.9.1/followup/web-final/narrow.png
5cd03087ff2ff99ebb51ebbeef3386a5d6f00a0039e2ddb67a7e4150fdc7dd4c  evidence/1.9.1/followup/web-final/receipt.json
74773817418a66f9eb5998bdba7a7ebdfd126058c35510512092e3fe7585a3f0  evidence/1.9.1/followup/web-final/host-events.sse
c0a5951016dd422c7af7fee28834cf99a0dfe165301e82a93284e171a29f14e1  evidence/1.9.1/followup/web-final/trace.zip
7430aa4c8ca0939db286035b017988f4dbfc7981eafadd759deea2ec3ef61614  evidence/1.9.1/followup/logs/pi-web-release.log
