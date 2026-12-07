// client/index.js
import { createElement as h, useEffect, useState } from "react";
import { Button, SettingsPageDescription, SettingsState, useDocumentLanguage } from "@agnes/web-ui";
function apply(ctx) {
  const catalog = { en: { "wechat.login.title": "WeChat QR authorization", "wechat.login.group": "WeChat" }, "zh-CN": { "wechat.login.title": "\u5FAE\u4FE1\u626B\u7801\u6388\u6743", "wechat.login.group": "\u5FAE\u4FE1" } };
  ctx.locale.register("@yuzigewmy/channel-wechat", catalog);
  function LoginPage() {
    const zh = useDocumentLanguage() === "zh-CN";
    const [url, setUrl] = useState(""), [error, setError] = useState(false), [loading, setLoading] = useState(true);
    const [revision, setRevision] = useState(0);
    useEffect(() => {
      let live = true;
      setLoading(true);
      setError(false);
      setUrl("");
      ctx.profile.services.query("wechat.loginlocation", {}).then((value) => {
        const parsed = new URL(value.url);
        if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1" || !parsed.port || parsed.username || parsed.password || !/^\/[a-f0-9]{48}\/$/.test(parsed.pathname) || parsed.search || parsed.hash) throw Error("LOGIN_URL");
        if (live) setUrl(parsed.href);
      }).catch(() => {
        if (live) setError(true);
      }).finally(() => {
        if (live) setLoading(false);
      });
      return () => {
        live = false;
      };
    }, [revision]);
    return h(
      "div",
      { className: "wechat-login-settings" },
      h(SettingsPageDescription, null, zh ? "\u626B\u63CF\u4E8C\u7EF4\u7801\u83B7\u53D6\u4E2A\u4EBA\u5FAE\u4FE1\u6388\u6743\u51ED\u636E\uFF0C\u518D\u624B\u52A8\u4FDD\u5B58\u5230 Harness\u3002" : "Scan with personal WeChat, then save the credential in Harness manually."),
      h(
        "div",
        { className: "wechat-login-intro" },
        h("h3", null, zh ? "\u8FDE\u63A5\u4F60\u7684\u4E2A\u4EBA\u5FAE\u4FE1" : "Connect personal WeChat"),
        h("p", null, zh ? "\u65E0\u9700\u6267\u884C\u547D\u4EE4\u3002\u6388\u6743\u9875\u9762\u5C06\u5728\u72EC\u7ACB\u6D4F\u89C8\u5668\u6807\u7B7E\u4E2D\u6253\u5F00\u3002" : "No terminal command needed. Authorization opens in a separate browser tab."),
        loading ? h(SettingsState, { tone: "loading" }, zh ? "\u6B63\u5728\u8BFB\u53D6\u626B\u7801\u9875\u9762\u2026" : "Loading authorization page\u2026") : null,
        error ? h(SettingsState, { tone: "error" }, zh ? "\u626B\u7801\u670D\u52A1\u6682\u4E0D\u53EF\u7528\uFF0C\u8BF7\u786E\u8BA4\u63D2\u4EF6\u5DF2\u542F\u7528\u5E76\u91CD\u8BD5\u3002" : "Authorization service unavailable. Check that the plugin is enabled and retry.") : null,
        url ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer", className: "agh-btn agh-btn--primary agh-btn--md" }, zh ? "\u6253\u5F00\u626B\u7801\u6388\u6743" : "Open QR authorization") : null,
        error ? h(Button, { onClick: () => setRevision((value) => value + 1) }, zh ? "\u91CD\u8BD5" : "Retry") : null
      ),
      h(
        "ol",
        { className: "wechat-login-steps" },
        h("li", null, zh ? "\u6253\u5F00\u6388\u6743\u9875\uFF0C\u4F7F\u7528\u4E2A\u4EBA\u5FAE\u4FE1\u626B\u7801\uFF0C\u5E76\u5728\u624B\u673A\u4E0A\u786E\u8BA4\u3002" : "Open the page, scan with personal WeChat and confirm on your phone."),
        h("li", null, zh ? "\u70B9\u51FB\u201C\u590D\u5236\u6388\u6743\u51ED\u636E\u201D\uFF0C\u5728\u8BBE\u7F6E \u2192 \u6743\u9650 \u2192 \u51ED\u636E\u4E2D\u65B0\u5EFA\u51ED\u636E\u5E76\u7C98\u8D34\u4FDD\u5B58\u3002" : "Copy the credential, then create and save it under Settings \u2192 Permissions \u2192 Credentials."),
        h("li", null, zh ? "\u56DE\u5230\u4F1A\u8BDD\u7684\u6E20\u9053\u8FDE\u63A5\u7A97\u53E3\uFF0C\u9009\u62E9\u5FAE\u4FE1\u53CA\u521A\u4FDD\u5B58\u7684\u51ED\u636E\uFF0C\u7EE7\u7EED\u7ED1\u5B9A\u3002" : "Return to the session channel dialog, select WeChat and the saved credential, then bind.")
      ),
      h("p", { className: "wechat-login-note" }, zh ? "\u8BF7\u5728\u8FD0\u884C Harness \u7684\u540C\u4E00\u53F0\u7535\u8111\u6253\u5F00\u626B\u7801\u9875\u3002\u63D2\u4EF6\u4E0D\u4F1A\u81EA\u52A8\u4FDD\u5B58\u5BC6\u94A5\uFF1B\u5B8C\u6210\u590D\u5236\u540E\u53EF\u6E05\u9664\u672C\u6B21\u6388\u6743\u3002" : "Open the page on the computer running Harness. The plugin never saves the secret automatically; clear the temporary authorization after copying.")
    );
  }
  ctx.settingsSections.register({ id: "wechat.login", group: "wechat", titleKey: "wechat.login.title", groupTitleKey: "wechat.login.group", icon: "message-square", order: 40, runtimeCatalog: false, component: LoginPage });
}
export {
  apply
};
