# WeChat channel plugin

## Connect a conversation

Open an AGH conversation and choose **Channels → WeChat** beside the composer. Scan the displayed QR code with personal WeChat, confirm on your phone and enter the verification code if requested. AGH saves the credential and binds the authorized bot chat to this conversation.

Send a message to the WeChat bot contact to start chatting. WeChat provides the reply context in that first inbound message.

## Authorize from the local helper

After installing, trusting and enabling the plugin, open **Settings → Extensions → WeChat QR authorization**. Click **Open QR authorization** to open the plugin's private loopback page in a separate browser tab. No terminal command is needed.

Scan with personal WeChat, confirm on your phone, and enter the verification code if requested. Copy the credential and manually create it under **Settings → Permissions → Credentials**. Select that saved credential in the session's WeChat channel connection dialog, then select a chat target and bind. Clear the temporary authorization after copying. The existing local QR page currently uses Chinese labels.

The loopback listener stops when you disable, uninstall or replace the plugin. The helper keeps temporary authorization in memory until it expires. Open it on the computer running Harness and use one authorization tab at a time.

---

# AGH WeChat channel

English | [简体中文](README.zh-CN.md)

![WeChat](assets/wechat.png)

`@agnes/channel-wechat` **0.1.5**. Personal WeChat iLink channel with a local QR login helper. Not WeCom.

## Requirements

This plugin build requires AGH with native QR session binding, the unified channel bridge and Extension API ^5.8.0. The Node.js runtime requirement is >=24.10.

## Install

Once listed, install through **Plugins → Market** and review its permissions. You can also inspect and install this release directly:

```sh
agh plugins add git:https://github.com/lzc970718/agh-plugin-wechat.git#main
```

Tags resolve to immutable Git commits. Release commits include the complete `dist/` runtime, local icon and third-party notices; consumers do not need npm install or a sibling AGH checkout. A `.tgz` archive can also be installed from **Plugins → Add plugin**. Inspect the requested network, credential, storage and managed-service capabilities before trusting and enabling it.

## Use an existing credential

Open an AGH conversation, choose **Channels → WeChat** beside the composer and use the saved-credential connection option. Select the credential, save the connection and complete native approval. Select the authorized bot chat and confirm the binding. You can manage connections from **Plugins → Channels**. Only new messages after binding synchronize.

The standalone helper is available via `node dist/login.mjs` from this repository or an extracted archive. Open the printed loopback URL, scan, copy the entire JSON into one AGH credential and stop the helper. QR availability depends on the account and platform.

The host owns authorization, credentials, session routing, lifecycle, bindings and delivery receipts. AGH-originated user text is forwarded with a source marker by the bot, not impersonated as a platform user. Native approvals stay in AGH. See the [Chinese guide](README.zh-CN.md) for platform setup, attachment limits, recovery and supported features.

## Development

The committed runtime is usable without development dependencies. For a source build use Node.js 24.20.0 and `npm ci --ignore-scripts`, then `npm run build`. To typecheck and test, first build the matching [AGH source](https://github.com/AgnesAI-Labs/agnes-harness) with its documented toolchain, set `AGH_SOURCE` to that checkout, and run:

```sh
npm run prepareSdk
npm run typecheck
npm test
npm run build
```

`prepareSdk` generates ignored local SDK links and `tsconfig.local.json`. Never commit local type mappings, credentials, account exports or machine configuration. Review the rebuilt `dist/` and `NOTICE` before committing a release. Keep package, provider and channel manifest versions aligned, then create a matching `vX.Y.Z` tag.

## Validation and license

See [VALIDATION.md](VALIDATION.md) for executed checks and untested environments, [CHANGELOG.md](CHANGELOG.md) for release changes, and [PROVENANCE.md](PROVENANCE.md) for source and icon attribution. Windows has been exercised locally; macOS/Linux and platform-account coverage are described in the validation record, not implied by pure JavaScript packaging.

Apache-2.0. Bundled dependency licenses are retained in [NOTICE](NOTICE). Platform trademarks belong to their respective owners; this independent adapter is not an endorsement by WeChat.
