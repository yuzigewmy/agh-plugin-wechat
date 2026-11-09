#!/usr/bin/env node
import { serveLogin } from './login-server.js'

try {
  const login = await serveLogin()
  console.log(
    'AGH 个人微信扫码工具 / WeChat login\n请在本机浏览器打开 / Open locally:\n' +
      login.url +
      '\n工具将在 10 分钟后关闭。按 Ctrl+C 提前退出。',
  )
  const stop = () => {
    void login.close().finally(() => process.exit(0))
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
} catch {
  console.error('微信扫码工具启动失败 / WeChat login failed')
  process.exitCode = 1
}
