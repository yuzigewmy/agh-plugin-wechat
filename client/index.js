import { createElement as h, useEffect, useState } from 'react'
import { Button, SettingsPageDescription, SettingsState, useDocumentLanguage } from '@agnes/web-ui'

export function apply(ctx) {
  const catalog = { en: { 'wechat.login.title': 'WeChat QR authorization', 'wechat.login.group': 'WeChat' }, 'zh-CN': { 'wechat.login.title': '微信扫码授权', 'wechat.login.group': '微信' } }
  ctx.locale.register('@yuzigewmy/channel-wechat', catalog)
  function LoginPage() {
    const zh = useDocumentLanguage() === 'zh-CN'
    const [url, setUrl] = useState(''), [error, setError] = useState(false), [loading, setLoading] = useState(true)
    const [revision, setRevision] = useState(0)
    useEffect(() => {
      let live = true
      setLoading(true); setError(false); setUrl('')
      ctx.profile.services.query('wechat.loginlocation', {}).then(value => {
        const parsed = new URL(value.url)
        if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || !parsed.port || parsed.username || parsed.password || !/^\/[a-f0-9]{48}\/$/.test(parsed.pathname) || parsed.search || parsed.hash) throw Error('LOGIN_URL')
        if (live) setUrl(parsed.href)
      }).catch(() => { if (live) setError(true) }).finally(() => { if (live) setLoading(false) })
      return () => { live = false }
    }, [revision])
    return h('div', { className: 'wechat-login-settings' },
      h(SettingsPageDescription, null, zh ? '扫描二维码获取个人微信授权凭据，再手动保存到 Harness。' : 'Scan with personal WeChat, then save the credential in Harness manually.'),
      h('div', { className: 'wechat-login-intro' },
        h('h3', null, zh ? '连接你的个人微信' : 'Connect personal WeChat'),
        h('p', null, zh ? '无需执行命令。授权页面将在独立浏览器标签中打开。' : 'No terminal command needed. Authorization opens in a separate browser tab.'),
        loading ? h(SettingsState, { tone: 'loading' }, zh ? '正在读取扫码页面…' : 'Loading authorization page…') : null,
        error ? h(SettingsState, { tone: 'error' }, zh ? '扫码服务暂不可用，请确认插件已启用并重试。' : 'Authorization service unavailable. Check that the plugin is enabled and retry.') : null,
        url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', className: 'agh-btn agh-btn--primary agh-btn--md' }, zh ? '打开扫码授权' : 'Open QR authorization') : null,
        error ? h(Button, { onClick: () => setRevision(value => value + 1) }, zh ? '重试' : 'Retry') : null),
      h('ol', { className: 'wechat-login-steps' },
        h('li', null, zh ? '打开授权页，使用个人微信扫码，并在手机上确认。' : 'Open the page, scan with personal WeChat and confirm on your phone.'),
        h('li', null, zh ? '点击“复制授权凭据”，在设置 → 权限 → 凭据中新建凭据并粘贴保存。' : 'Copy the credential, then create and save it under Settings → Permissions → Credentials.'),
        h('li', null, zh ? '回到会话的渠道连接窗口，选择微信及刚保存的凭据，继续绑定。' : 'Return to the session channel dialog, select WeChat and the saved credential, then bind.')),
      h('p', { className: 'wechat-login-note' }, zh ? '请在运行 Harness 的同一台电脑打开扫码页。插件不会自动保存密钥；完成复制后可清除本次授权。' : 'Open the page on the computer running Harness. The plugin never saves the secret automatically; clear the temporary authorization after copying.'))
  }
  ctx.settingsSections.register({ id: 'wechat.login', group: 'wechat', titleKey: 'wechat.login.title', groupTitleKey: 'wechat.login.group', icon: 'message-square', order: 40, runtimeCatalog: false, component: LoginPage })
}
