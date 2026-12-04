## Unreleased

- Support native QR authorization and session binding in compatible AGH builds, including phone verification when requested.
- Discover the authorized bot chat after connection validation while preserving existing credential and route identities.

## 0.1.5

- Document the exact QR settings entry, manual credential saving and session binding in the bilingual plugin detail descriptions and linked guides.

- Fix ORIGIN refusal when opening QR authorization from Harness on another port.
- Permit only a user-activated top-level navigation to the private authorization document; retain same-origin API, credential export, host and frame checks.

## 0.1.4

- Add a plugin-owned WeChat QR authorization entry under Settings, using existing AGH profile services and managed loopback resources.
- Keep credential copying and saving manual; clear temporary authorization on expiry or plugin shutdown.
- Preserve the standalone CLI helper. No Harness channel bridge changes.

# Changelog

## 0.1.3 — 2026-11-09

- Prepare the independent WeChat channel for Git-based AGH marketplace installation.
- Provide English/Chinese package metadata, repository links, keywords and explicit AGH/Extension API requirements.
- Commit the complete portable runtime and local icon with third-party notices.
- Keep generated SDK type mappings out of tracked files; installation requires no local AGH source tree.
- Preserve existing transport, credential, binding and attachment behavior.
