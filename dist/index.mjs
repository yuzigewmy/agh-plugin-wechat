import {createRequire as __createRequire} from 'node:module';const require=__createRequire(import.meta.url);

// src/adapter.ts
import { createHash as createHash2, randomUUID } from "node:crypto";
import { sessionKeyFor } from "@agnes/plugin-runtime/channel-contract";

// src/events.ts
import { createHash } from "node:crypto";

// src/media.ts
import { createDecipheriv } from "node:crypto";

// src/wire.ts
import { randomBytes } from "node:crypto";
var VERSION = "0.1.3";
var CDN = "https://novac2c.cdn.weixin.qq.com/c2c/";
var WechatError = class extends Error {
  constructor(code) {
    super(`WeChat ${code}`);
    this.code = code;
    this.name = "WechatError";
  }
  code;
};
function object(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new WechatError("FORMAT");
  return value;
}
function text(value, max = 8192) {
  if (typeof value !== "string" || !value.trim() || value.length > max || [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127))
    throw new WechatError("FORMAT");
  return value;
}
function apiOrigin(value) {
  const url = new URL(text(value, 2048));
  if (url.protocol !== "https:" || !url.hostname.endsWith(".weixin.qq.com") || url.port || url.username || url.password || url.search || url.hash || url.pathname !== "/")
    throw new WechatError("ORIGIN");
  return url.origin;
}
function account(input) {
  const data = object(input);
  if (Object.keys(data).some((key) => !["botToken", "botId", "userId", "baseUrl"].includes(key)))
    throw new WechatError("CREDENTIAL");
  return {
    botToken: text(data.botToken),
    botId: text(data.botId, 256),
    userId: text(data.userId, 256),
    baseUrl: apiOrigin(data.baseUrl)
  };
}
function credential(value) {
  try {
    return account(JSON.parse(text(value, 32768)));
  } catch {
    throw new WechatError("CREDENTIAL");
  }
}
function parseJson(raw) {
  return object(
    JSON.parse(raw, (key, value, context) => {
      if (["message_id", "msg_id", "svr_id", "seq"].includes(key) && typeof value === "number" && !Number.isSafeInteger(value)) {
        if (!context?.source || !/^\d+$/.test(context.source)) throw new WechatError("MESSAGE_ID");
        return context.source;
      }
      return value;
    })
  );
}
async function bytes(response, max) {
  if (!response.body) throw new WechatError("EMPTY_RESPONSE");
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  try {
    const length = response.headers.get("content-length");
    if (length && (!/^\d+$/.test(length) || Number(length) > max)) throw new WechatError("LIMIT");
    for (; ; ) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > max) throw new WechatError("LIMIT");
      chunks.push(part.value);
    }
    return Buffer.concat(chunks);
  } finally {
    await reader.cancel().catch(() => {
    });
    reader.releaseLock();
  }
}
var Api = class {
  constructor(fetcher = globalThis.fetch) {
    this.fetcher = fetcher;
  }
  fetcher;
  async request(base, path, signal, body, token, timeoutMs = 2e4) {
    signal.throwIfAborted();
    if (!/^ilink\/bot\/[a-z_/?=0-9%&.-]+$/i.test(path)) throw new WechatError("PATH");
    const headers = { "iLink-App-Id": "bot", "iLink-App-ClientVersion": "258" };
    if (body !== void 0)
      Object.assign(headers, {
        "Content-Type": "application/json",
        AuthorizationType: "ilink_bot_token",
        "X-WECHAT-UIN": Buffer.from(String(randomBytes(4).readUInt32BE())).toString("base64"),
        ...token ? { Authorization: `Bearer ${text(token)}` } : {}
      });
    let response;
    try {
      response = await this.fetcher(`${apiOrigin(base)}/${path}`, {
        method: body === void 0 ? "GET" : "POST",
        headers,
        redirect: "manual",
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
        ...body === void 0 ? {} : { body: JSON.stringify(body) }
      });
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel();
        throw new WechatError("REDIRECT");
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new WechatError(`HTTP_${response.status}`);
      }
      const result = parseJson((await bytes(response, 1024 * 1024)).toString("utf8"));
      if (result.ret === -14 || result.errcode === -14) throw new WechatError("AUTH_EXPIRED");
      for (const key of ["ret", "errcode"])
        if (result[key] !== void 0 && result[key] !== 0) throw new WechatError("API");
      signal.throwIfAborted();
      return result;
    } catch (error) {
      if (signal.aborted) throw new WechatError("CANCELLED");
      if (error instanceof WechatError) throw error;
      if (error instanceof Error && error.name === "TimeoutError") throw new WechatError("TIMEOUT");
      throw new WechatError("NETWORK_OR_FORMAT");
    }
  }
};
var baseInfo = { channel_version: VERSION, bot_agent: `AgnesHarness/${VERSION}` };

// src/media.ts
var MAX_BYTES = 20 * 1024 * 1024;
var MAX_ATTACHMENTS = 16;
function mediaUrl(part) {
  const media = object(part.media);
  const url = media.full_url === void 0 ? new URL("download", CDN) : new URL(text(media.full_url, 16384));
  if (url.protocol !== "https:" || url.hostname !== "novac2c.cdn.weixin.qq.com" || url.port || url.username || url.password || url.hash || !url.pathname.startsWith("/c2c/"))
    throw new WechatError("MEDIA_ORIGIN");
  if (media.full_url === void 0)
    url.searchParams.set("encrypted_query_param", text(media.encrypt_query_param, 8192));
  return url.href;
}
function mediaKey(part) {
  if (part.aeskey !== void 0) {
    if (typeof part.aeskey !== "string" || !/^[a-f\d]{32}$/i.test(part.aeskey))
      throw new WechatError("MEDIA_KEY");
    return Buffer.from(part.aeskey, "hex");
  }
  const raw = object(part.media).aes_key;
  if (raw === void 0) return void 0;
  const value = text(raw, 128);
  if (!/^[a-z\d+/]+={0,2}$/i.test(value)) throw new WechatError("MEDIA_KEY");
  const decoded = Buffer.from(value, "base64");
  const key = /^[a-f\d]{32}$/i.test(decoded.toString()) ? Buffer.from(decoded.toString(), "hex") : decoded;
  if (key.length !== 16) throw new WechatError("MEDIA_KEY");
  return key;
}
function imageMime(bytes2) {
  if (bytes2.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes2[i] === n))
    return "image/png";
  if (bytes2[0] === 255 && bytes2[1] === 216 && bytes2[2] === 255) return "image/jpeg";
  if (Buffer.from(bytes2.subarray(0, 6)).toString().match(/^GIF8[79]a$/))
    return "image/gif";
  if (Buffer.from(bytes2.subarray(0, 4)).toString() === "RIFF" && Buffer.from(bytes2.subarray(8, 12)).toString() === "WEBP")
    return "image/webp";
  return void 0;
}
function safeName(input, fallback) {
  return [...typeof input === "string" ? input.replaceAll("\\", "/").split("/").at(-1) ?? fallback : fallback].filter((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127).join("").slice(0, 256).trim() || fallback;
}
async function download(media, max, signal, fetcher = globalThis.fetch) {
  const url = mediaUrl(media.part), key = mediaKey(media.part);
  if (!key && media.type !== 2) throw new WechatError("MEDIA_KEY");
  let data;
  try {
    const response = await fetcher(url, {
      redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(3e4)])
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new WechatError(response.status >= 300 && response.status < 400 ? "MEDIA_REDIRECT" : "MEDIA_HTTP");
    }
    const encrypted = await bytes(response, max + 16);
    if (key) {
      const decipher = createDecipheriv("aes-128-ecb", key, null);
      data = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    } else data = encrypted;
  } catch (error) {
    if (error instanceof WechatError) throw error;
    throw new WechatError("MEDIA_DOWNLOAD_OR_DECRYPT");
  }
  signal.throwIfAborted();
  if (data.length > max) throw new WechatError("LIMIT");
  const image = imageMime(data);
  if (media.type === 2 && !image) throw new WechatError("MEDIA_FORMAT");
  const audio = media.part.encode_type === 5 ? ["amr", "audio/amr"] : media.part.encode_type === 7 ? ["mp3", "audio/mpeg"] : ["silk", "audio/silk"];
  const mime = media.type === 2 ? image : media.type === 3 ? audio[1] : media.type === 5 ? "video/mp4" : "application/octet-stream";
  const name = safeName(
    media.part.file_name,
    media.type === 2 ? `image.${image.split("/")[1]}` : media.type === 3 ? `voice.${audio[0]}` : media.type === 5 ? "video.mp4" : "attachment.bin"
  );
  return { bytes: data, mime, name, sizeBytes: data.length };
}

// src/events.ts
var segment = (value) => createHash("sha256").update(value).digest("hex");
function ignoredReason(raw, account2) {
  const message = object(raw);
  if (message.group_id) return "GROUP_UNSUPPORTED";
  if (message.message_type !== 1) return "MESSAGE_NOT_USER";
  if (message.from_user_id !== account2.userId) return "SENDER_MISMATCH";
  if (message.to_user_id !== void 0 && message.to_user_id !== "" && message.to_user_id !== account2.botId)
    return "RECIPIENT_MISMATCH";
  if (message.delete_time_ms) return "MESSAGE_DELETED";
  return null;
}
function normalize(raw, account2, now = Date.now()) {
  const message = object(raw);
  if (ignoredReason(message, account2)) return null;
  const user = text(message.from_user_id, 256), context = text(message.context_token);
  const rawId = message.message_id ?? message.seq;
  const id = typeof rawId === "number" && Number.isSafeInteger(rawId) && rawId >= 0 ? String(rawId) : text(rawId, 128);
  if (!Array.isArray(message.item_list) || message.item_list.length > 128) throw new WechatError("ITEMS");
  const media = [], texts = [];
  for (const value of message.item_list) {
    const item = object(value);
    if (item.type === 1) {
      const content = object(item.text_item).text;
      if (typeof content !== "string" || content.length > 6e4) throw new WechatError("TEXT");
      texts.push(content);
    } else if ([2, 3, 4, 5].includes(item.type)) {
      const part = object(
        item[{ 2: "image_item", 3: "voice_item", 4: "file_item", 5: "video_item" }[item.type]]
      );
      if (typeof part.text === "string") texts.push(part.text.slice(0, 6e4));
      if (!part.media && item.type === 3 && typeof part.text === "string" && part.text.trim()) continue;
      if (media.length <= MAX_ATTACHMENTS) media.push({ type: item.type, part });
    } else texts.push("[\u5FAE\u4FE1\u6D88\u606F\u7C7B\u578B\u6682\u4E0D\u652F\u6301 / Unsupported WeChat message]");
  }
  const timestamp = message.create_time_ms ?? now;
  if (typeof timestamp !== "number" || !Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > 864e13)
    throw new WechatError("TIME");
  const event = {
    kind: "message",
    eventId: id,
    messageId: id,
    accountId: account2.botId,
    chat: { id: user, type: "dm" },
    sender: { userId: user, raw: {} },
    at: new Date(timestamp).toISOString(),
    text: texts.join("\n").trim(),
    attachments: [],
    mentions: { bot: false, replyToBot: false, quoteBot: false }
  };
  return { event, media, context };
}

// src/adapter.ts
var WechatAdapter = class {
  constructor(manifest, gateway) {
    this.manifest = manifest;
    this.gateway = gateway;
  }
  manifest;
  gateway;
  epoch = 0;
  account;
  options;
  abort = new AbortController();
  context;
  removeAbort;
  intake = Promise.resolve();
  pending = 0;
  reported = /* @__PURE__ */ new Set();
  async connect(options) {
    await this.disconnect();
    options.signal.throwIfAborted();
    const account2 = credential(options.credentials.account);
    this.account = account2;
    this.options = options;
    this.abort = new AbortController();
    const epoch = this.epoch;
    const own = this.abort;
    const cancel = () => {
      own.abort();
      void this.disconnect().catch(() => {
      });
    };
    options.signal.addEventListener("abort", cancel, { once: true });
    this.removeAbort = () => options.signal.removeEventListener("abort", cancel);
    try {
      await this.gateway.start(
        account2,
        (raw) => this.receive(raw, epoch),
        this.abort.signal,
        (message) => options.log.warn(message)
      );
      if (epoch !== this.epoch || options.signal.aborted) throw new WechatError("CANCELLED");
    } catch (error) {
      if (epoch === this.epoch) await this.disconnect();
      throw error;
    }
  }
  async disconnect() {
    this.epoch++;
    this.abort.abort();
    this.removeAbort?.();
    this.removeAbort = void 0;
    this.reported.clear();
    this.context = void 0;
    this.account = void 0;
    this.options = void 0;
    await this.gateway.stop();
    await this.intake;
  }
  receive(raw, epoch) {
    if (epoch !== this.epoch) return Promise.resolve();
    if (this.pending >= 100) throw new WechatError("QUEUE_LIMIT");
    this.pending++;
    const task = this.intake.catch(() => {
    }).then(() => this.deliver(raw, epoch)).finally(() => this.pending--);
    this.intake = task.catch(() => {
    });
    return task;
  }
  async deliver(raw, epoch) {
    if (epoch !== this.epoch || !this.account || !this.options || this.abort.signal.aborted) return;
    let incoming;
    try {
      incoming = normalize(raw, this.account);
    } catch (error) {
      const code = error instanceof WechatError ? error.code : "FORMAT";
      if (!this.reported.has(code)) {
        this.reported.add(code);
        this.options.log.warn(`WeChat invalid inbound message (${code})`);
      }
      return;
    }
    if (!incoming) {
      const reason = ignoredReason(raw, this.account);
      if (reason && !this.reported.has(reason)) {
        this.reported.add(reason);
        this.options.log.warn(`WeChat inbound ignored (${reason})`);
      }
      return;
    }
    const { event, media } = incoming;
    const signal = this.abort.signal;
    let remaining = MAX_BYTES;
    const failures = [];
    for (const item of media.slice(0, MAX_ATTACHMENTS)) {
      try {
        if (remaining <= 0) throw new WechatError("LIMIT");
        const result = await this.gateway.download(item, remaining, signal);
        if (epoch !== this.epoch || signal.aborted) return;
        if (!(result.bytes instanceof Uint8Array) || result.bytes.length > remaining)
          throw new WechatError("LIMIT");
        remaining -= result.bytes.length;
        event.attachments.push(result);
      } catch (error) {
        if (epoch !== this.epoch || signal.aborted) return;
        failures.push(error instanceof WechatError ? error.code : "MEDIA_DOWNLOAD");
      }
    }
    if (media.length > MAX_ATTACHMENTS) failures.push("TOO_MANY_ATTACHMENTS");
    if (failures.length)
      event.text += "\n[\u5FAE\u4FE1\u9644\u4EF6\u90E8\u5206\u672A\u540C\u6B65 / Some WeChat attachments could not be imported: " + [...new Set(failures)].join(", ") + "]";
    if (epoch !== this.epoch || signal.aborted || !this.options) return;
    if (!event.text && !event.attachments.length) return;
    this.context = incoming.context;
    this.options.onEvent(event);
  }
  toSession(event, context) {
    if (event.kind !== "message") return null;
    const content = event.text.trim() ? [{ type: "text", text: event.text.trim() }] : [];
    for (const attachment of event.attachments) {
      if (!attachment.bytes || attachment.bytes.length > MAX_BYTES) continue;
      const mime = imageMime(attachment.bytes), data = Buffer.from(attachment.bytes).toString("base64");
      if (mime === "image/png" || mime === "image/jpeg") content.push({ type: "image", data, mimeType: mime });
      else content.push({ type: "file", data, name: attachment.name, mimeType: attachment.mime });
    }
    if (!content.length) return null;
    return {
      sessionKey: sessionKeyFor({
        ...context,
        channel: this.manifest.id,
        chat: { ...event.chat, id: segment(event.chat.id) }
      }),
      credential: this.credentialOf(event),
      eventId: event.eventId,
      messageId: event.messageId,
      content,
      kind: "message"
    };
  }
  resolveScope(event) {
    return { scope: event.chat.id, isDirectMessage: event.chat.type === "dm" };
  }
  credentialOf(event) {
    return {
      kind: "channel",
      channel: this.manifest.id,
      accountId: event.accountId,
      userId: event.sender.userId,
      chatId: event.chat.id,
      chatType: event.chat.type,
      raw: {}
    };
  }
  capabilities() {
    return { ...this.manifest.capabilities };
  }
  render(node, context) {
    if (node.kind === "assistant") return { blocks: [{ kind: "text", markdown: node.text }] };
    if (node.kind === "artifact")
      return {
        blocks: [
          {
            kind: "text",
            markdown: `${node.name} (${context.locale === "zh-CN" ? "\u8BF7\u5728 AGH \u4E2D\u67E5\u770B" : "View in AGH"})`
          }
        ]
      };
    return null;
  }
  renderApproval(_request) {
    return {
      blocks: [{ kind: "text", markdown: "\u8BF7\u5728 AGH \u4E2D\u786E\u8BA4\u5BA1\u6279 / Approval is required in AGH." }]
    };
  }
  onApprovalAction(_event) {
    return null;
  }
  async update(_reference, _message) {
    throw new WechatError("EDIT_UNSUPPORTED");
  }
  async send(target, message) {
    if (!this.gateway.ready || !this.context || this.abort.signal.aborted || target.chatId !== this.account?.userId || target.threadId)
      throw new WechatError("TARGET_UNCONFIRMED");
    const epoch = this.epoch, context = this.context;
    const value = message.blocks.map((block) => {
      switch (block.kind) {
        case "text":
          return block.markdown;
        case "link":
          return block.title + " " + block.url;
        case "file":
          return block.name + " (View in AGH / \u8BF7\u5728 AGH \u4E2D\u67E5\u770B)";
        case "table":
          return [
            block.title ?? "",
            block.columns.join(" | "),
            ...block.rows.map((row) => row.join(" | "))
          ].join("\n");
        case "card":
          return block.title + "\n" + block.body;
        case "approval":
          return "Approval is required in AGH / \u8BF7\u5728 AGH \u4E2D\u786E\u8BA4\u5BA1\u6279";
      }
      throw new WechatError("BLOCK_UNSUPPORTED");
    }).filter(Boolean).join("\n\n");
    if (!value.trim()) throw new WechatError("EMPTY_MESSAGE");
    const parts = [...value], key = target.deliveryKey ?? randomUUID();
    let id = "";
    for (let offset = 0; offset < parts.length; offset += 2e3) {
      if (epoch !== this.epoch || !this.gateway.ready) throw new WechatError("CANCELLED");
      const part = parts.slice(offset, offset + 2e3).join("");
      id = "agh_" + createHash2("sha256").update(JSON.stringify([this.account?.botId, target.chatId, key, offset, part])).digest("hex").slice(0, 48);
      await this.gateway.send(target.chatId, context, part, id);
      if (epoch !== this.epoch) throw new WechatError("CANCELLED");
    }
    return { chatId: target.chatId, messageId: id };
  }
};

// src/channel.json
var channel_default = { id: "wechat", displayName: "\u5FAE\u4FE1", version: "0.1.3", connection: { modes: ["longpoll"], default: "longpoll" }, capabilities: { edit: false, card: false, thread: false, attachment: true, reactions: false, typing: false, voice: true }, credentials: { required: ["account"], optional: [], exposes: [] }, limits: { textChars: 2e3, cardBytes: 3e4, editWindowMs: 0, rate: { perChatPerMin: 20, perAccountPerSec: 10 } }, events: { supported: ["message"] }, displayNames: { en: "WeChat", "zh-CN": "\u5FAE\u4FE1" }, icon: "data:image/png;base64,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" };

// src/gateway.ts
import { setTimeout as delay } from "node:timers/promises";
var RealGateway = class {
  constructor(api = new Api(), warn = () => {
  }, wait = delay) {
    this.api = api;
    this.warn = warn;
    this.wait = wait;
  }
  api;
  warn;
  wait;
  ready = false;
  epoch = 0;
  abort = new AbortController();
  task;
  current;
  async request(path, body, timeout = 2e4) {
    const epoch = this.epoch, account2 = this.current, signal = this.abort.signal;
    if (!account2 || signal.aborted) throw new WechatError("DISCONNECTED");
    try {
      const result = await this.api.request(
        account2.baseUrl,
        `ilink/bot/${path}`,
        signal,
        { ...body, base_info: baseInfo },
        account2.botToken,
        timeout
      );
      if (epoch !== this.epoch || signal.aborted) throw new WechatError("CANCELLED");
      return result;
    } catch (error) {
      if (epoch === this.epoch && error instanceof WechatError && error.code === "AUTH_EXPIRED") {
        this.ready = false;
        this.current = void 0;
        this.abort.abort();
        this.warn("WeChat authorization expired; scan again and replace the account credential");
      }
      throw error;
    }
  }
  async start(account2, handler, signal, warn = this.warn) {
    this.warn = warn;
    await this.stop();
    signal.throwIfAborted();
    this.abort = new AbortController();
    const own = this.abort, epoch = this.epoch;
    const cancel = () => own.abort();
    signal.addEventListener("abort", cancel, { once: true });
    this.removeAbort = () => signal.removeEventListener("abort", cancel);
    this.current = { ...account2 };
    try {
      const result = await this.request("getconfig", { ilink_user_id: account2.userId });
      if (result.ret !== 0) throw new WechatError("CONFIG_RESPONSE");
      if (own.signal.aborted || epoch !== this.epoch) throw new WechatError("CANCELLED");
      this.ready = true;
      this.task = this.poll(handler, epoch, own.signal);
    } catch (error) {
      if (epoch === this.epoch) await this.stop();
      throw error;
    }
  }
  removeAbort;
  async poll(handler, epoch, signal) {
    let cursor = "", retry = 1e3;
    while (!signal.aborted && epoch === this.epoch) {
      try {
        const result = await this.request("getupdates", { get_updates_buf: cursor }, 4e4);
        if (result.msgs !== void 0 && (!Array.isArray(result.msgs) || result.msgs.length > 100))
          throw new WechatError("POLL_RESPONSE");
        const next = result.get_updates_buf;
        if (next !== void 0 && (typeof next !== "string" || next.length > 262144))
          throw new WechatError("CURSOR");
        this.ready = true;
        for (const message of result.msgs ?? []) {
          if (signal.aborted || epoch !== this.epoch) return;
          await handler(message);
        }
        if (signal.aborted || epoch !== this.epoch) return;
        if (typeof next === "string" && next) cursor = next;
        retry = 1e3;
        await this.wait(250, void 0, { signal });
      } catch (error) {
        if (signal.aborted || epoch !== this.epoch) return;
        if (error instanceof WechatError && error.code === "TIMEOUT") continue;
        this.ready = false;
        const code = error instanceof WechatError ? error.code : "PROCESSING";
        this.warn(`WeChat long poll unavailable (${code}); retrying with backoff`);
        await this.wait(retry, void 0, { signal }).catch(() => {
        });
        retry = Math.min(3e4, retry * 2);
      }
    }
  }
  async stop() {
    this.epoch++;
    this.ready = false;
    this.abort.abort();
    this.current = void 0;
    this.removeAbort?.();
    this.removeAbort = void 0;
    const task = this.task;
    this.task = void 0;
    await task;
  }
  download(media, max, signal) {
    return download(media, max, signal);
  }
  async send(user, context, value, id) {
    if (!this.ready || user !== this.current?.userId) throw new WechatError("TARGET_UNCONFIRMED");
    await this.request("sendmessage", {
      msg: {
        from_user_id: "",
        to_user_id: user,
        client_id: id,
        message_type: 2,
        message_state: 2,
        context_token: context,
        item_list: [{ type: 1, text_item: { text: value } }]
      }
    });
  }
};

// src/index.ts
var wechatProvider = {
  id: "wechat",
  version: "0.1.3",
  manifest: channel_default,
  configSchema: { type: "object", additionalProperties: false, properties: {} },
  create({ config }) {
    if (!config || typeof config !== "object" || Array.isArray(config) || Object.keys(config).length)
      throw new Error("Invalid WeChat configuration");
    return new WechatAdapter(this.manifest, new RealGateway());
  }
};
var main = {
  inject: ["profileRuntime", "services", "providers"],
  apply(ctx, config = {}) {
    if (!ctx.profileRuntime.registerChannel) throw new Error("WeChat requires AGH channel bridge API 5.8.0");
    ctx.profileRuntime.registerChannel(wechatProvider, { instances: config.instances ?? [] });
  }
};
export {
  main,
  wechatProvider
};
