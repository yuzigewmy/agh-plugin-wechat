## 0.1.6 release verification

- On macOS with Node v24.20.0, the typecheck, all 44 synthetic plugin tests, the standalone build, and syntax checks for both generated JavaScript entry points passed.
- The packed artifact loaded and registered against a matching AGH Extension API 5.26.0 checkout. The archive contains the built transport, local helper and its Web assets, documentation, icon, and license notices.
- The release uses the previously checked native QR and message-poll adapter code. The 0.1.6 verification used synthetic service responses and package loading.

## Native QR session binding

- Node v24.20.0. `npm run typecheck`, `npm test` and `npm run build` passed. The 41 plugin tests exercised QR states, phone verification, timeout, cancellation, compatible credential identity and private chat discovery before the first inbound message.
- The native QR provider tests use synthetic iLink responses. The real-account QR and outbound message checks remain pending.

## 0.1.5 authorization navigation verification

- Node v24.20.0 via the AGH toolchain entry. Typecheck and all 36 plugin tests passed.
- The added navigation case failed with HTTP 403 before the fix and passed afterwards. Tests retain rejection of foreign API requests, incorrect Host/path, embedded documents and requests without user activation.
- Real Chrome: click a noreferrer/blank link from another loopback port, display the authorization page, complete synthetic QR confirmation, manually export the synthetic credential and clear it.
- Isolated Harness: pack/install/enable the plugin, open its actual settings entry without an active session, resolve the profile login page, and verify desktop, 390px and English UI with no browser errors. The test home was disposed; no live user home was used.
- Real WeChat account authorization remains for the user to verify. No claim of macOS/Linux execution.

# Validation boundaries

Implementation target: AGH Extension API 5.8.0, personal WeChat iLink (not WeCom), Windows development environment, Node v24.20.0, pnpm 10.34.5.

## Automated synthetic checks

The test suite uses synthetic accounts and bounded mocked Tencent responses. It covers lossless uint64 IDs, documented HTTP authentication, API/CDN origin refusal, redirects, response budgets, AES media keys and original PNG bytes, transcript-only voice, sender/recipient/group/echo refusal, session payloads without context/token leakage, confirmed-owner sends, Unicode chunking and stable delivery IDs, partial attachment failures, stale callbacks and instance isolation, cancellation, poll cursor advancement, authorization expiration in either response field, and the local QR/verification/region-redirect flow.

The local login server tests check no-store, source/nonce checks, rejected cross-origin operations, no credential in status responses, explicit local credential export and disposal. A JavaScript syntax check is applied to the actual served page script. These checks do not use a real user's WeChat account or request real QR authorization.

## Real account checks still required

1. Scan and confirm an actual eligible personal-WeChat account, including verification-code and regional redirect where applicable; save the returned JSON into the AGH credential store.
2. Connect from an existing session, send to the correct iLink bot and explicitly bind its confirmed target. Verify inbound and outbound text and the source marker on AGH user messages.
3. Send image/file/voice/video samples, verify original bytes in AGH and actual model support separately; test partial and oversized attachments.
4. Disconnect/reconnect, replace the full account credential, revoke authorization, reboot and sleep/wake. Confirm old requests cannot deliver to a new instance and that missing/expired reply context produces a failure instead of success.
5. Exercise platform rate limits and uncertain send results. Stable client_id is not a permanent exactly-once guarantee. Do not run multiple independent consumers on the same bot token.

macOS/Linux and real Tencent account permissions, QR availability, session expiration, message retention and media/CDN compatibility have not been physically verified in this Windows run. API calls are limited to Tencent's documented domain family; CDN full URLs outside the explicit novac2c.cdn.weixin.qq.com/c2c/ allowlist are refused rather than weakening it silently.

## Executed acceptance (2026-11-06)

- Unit tests: 33 passed in 3 files, using `mise exec -- node tools/toolchain/run.mjs exec npm --prefix ../agh-plugin-wechat test`.
- Typecheck: `... exec npm --prefix ../agh-plugin-wechat run typecheck` passed. Build produced the independent adapter and standalone QR CLI.
- Actual tgz installation into an isolated AGH home passed. Native channel catalog confirmed `wechat`, `longpoll`, the `account` credential and Chinese/English names. Headless Chrome confirmed all three installed channel entries, WeChat config with session-derived identity, and the overview. The user's normal AGH home was not installed into or restarted.
- The actual bundled login CLI passed a browser smoke with synthetic Tencent responses: generated PNG QR, phone verification-code state, explicit credential copy, no page JavaScript errors, and no token in stdout/stderr. No real QR authorization was requested in this smoke.
- The built provider's image/video/document payloads passed native Core admission and original-byte storage/readback: 3 persisted originals, zero pending receipts and no dangling attachment:// URI.
- Static checking completed without errors (style suggestions remain). Real-account and non-Windows acceptance remain pending as listed above.

## 0.1.1 receive regression (2026-11-09)

Two regressions reproduced against 0.1.0 before the fix: omitted success ret in getupdates and empty optional to_user_id. Existing tests now exercise both explicit/omitted success codes through the real gateway and adapter, target event emission and reply send. Explicit nonzero errors, expired credentials, foreign sender and explicit foreign recipient refusals remain covered. No live user token or message content was read or logged.

## Marketplace release 0.1.3 (2026-11-09)

- Executed on Node v24.20.0 with the AGH repository toolchain entry.
- prepareSdk, typecheck, tests and the independent runtime build passed.
- Unit tests: 34 passed. Legacy 5.7 error-message assertions in DingTalk/Feishu were aligned with the existing 5.8 implementation requirement.
- Release files are explicitly staged; generated SDK paths, node_modules, backup directories, local logs and prior archives are excluded.
- This release changes distribution metadata, portable development configuration, documentation and version stamps; it does not add platform capabilities or establish new live-account/macOS/Linux acceptance.
