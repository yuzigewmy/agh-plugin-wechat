# Provenance

AGH personal-WeChat channel adapter, independently implemented against the public AGH Extension API 5.8.0 and channel bridge. Apache-2.0, 2026-11-06. The standalone Feishu plugin's AGH registration/package layout was reused; no vendor-specific Feishu transport is included.

This fork is maintained at https://github.com/yuzigewmy/agh-plugin-wechat. The original plugin and its Apache-2.0 attribution are available at https://github.com/lzc970718/agh-plugin-wechat. The 0.1.6 release targets AGH's native bot conversation binding on Extension API ^5.26.0.

Primary protocol references: Tencent/openclaw-weixin revision `874637a0dbc24050f72d1385add4fc6170a2d726`, accessed 2026-11-06:

- https://github.com/Tencent/openclaw-weixin
- https://github.com/Tencent/openclaw-weixin/blob/874637a0dbc24050f72d1385add4fc6170a2d726/docs/protocol_zh_CN.md
- https://github.com/Tencent/openclaw-weixin/blob/874637a0dbc24050f72d1385add4fc6170a2d726/src/api/types.ts
- https://github.com/Tencent/openclaw-weixin/blob/874637a0dbc24050f72d1385add4fc6170a2d726/src/api/api.ts
- https://github.com/Tencent/openclaw-weixin/blob/874637a0dbc24050f72d1385add4fc6170a2d726/src/auth/login-qr.ts

The protocol includes QR login, regional API redirect, HTTP headers, getupdates cursor, uint64 message IDs, sendmessage client_id/context_token, and AES-128-ECB/PKCS#7 CDN media decryption. This plugin implements those wire operations itself. It does not import or bundle OpenClaw, Tencent's OpenClaw plugin, a private AGH Host, or the retired built-in Assistant runtime. Reference client behavior does not establish a service SLA or real-account acceptance.

The earlier AGH-Code Assistant WeChat source was inspected for integration context, without shipping its assistant runtime, pairing store or private imports.

The QR login helper bundles qrcode 1.5.4 (MIT) and its necessary transitive modules. Build-time NOTICE is generated from actual esbuild inputs and retains upstream license texts. Version pins and integrity hashes are in package-lock.json. The local WeChat PNG is embedded into the channel manifest at build time. WeChat marks and service identity remain owned by their respective owners.

## WeChat icon (0.1.2, 2026-11-09)

User-provided PNG downloaded unchanged to `assets/wechat.png`: https://bizaladdin-image.baidu.com/0/pic/510450353_-1538226322_-1691104139.png . Packaged locally and embedded as a data URI, with no runtime remote image request. Brand rights remain with their respective owner.
