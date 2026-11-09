import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { Pairing } from './pairing.js'
import { WechatError } from './wire.js'

const script = String.raw`const root=location.pathname.replace(/\/$/,'');let state='idle',timer,working=false;
const $=id=>document.getElementById(id);const labels={idle:'准备扫码',wait:'请用个人微信扫码并确认',scaned:'已扫码，请在手机上确认',confirmed:'授权成功。请复制授权凭据，保存到 AGH 凭据管理。',expired:'二维码已过期，请重新获取',need_verifycode:'请填写手机显示的验证码',verify_code_blocked:'验证次数过多，请重新获取二维码',binded_redirect:'机器人已绑定，未发放新凭据。请使用已有 AGH 凭据，或在微信解除绑定后重试。'};
async function call(path,data={}){const response=await fetch(root+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});const value=await response.json();if(!response.ok)throw Error(value.error||'REQUEST');return value}
function render(value){state=value.status;$('status').textContent=labels[state]||state;$('qr').src=value.image||'';$('qr').hidden=!value.image;$('verify').hidden=state!=='need_verifycode';$('copy').hidden=state!=='confirmed';if(state!=='confirmed'){$('value').value='';$('value').hidden=true}}
async function poll(){if(working||!['wait','scaned'].includes(state))return;working=true;try{render(await call('poll'))}catch(e){$('status').textContent='连接暂时失败：'+e.message}finally{working=false;if(['wait','scaned'].includes(state))timer=setTimeout(poll,1000)}}
$('begin').onclick=async()=>{clearTimeout(timer);if(working)return;working=true;try{render(await call('begin'))}catch(e){$('status').textContent=e.message}finally{working=false;timer=setTimeout(poll,500)}};
$('submit').onclick=async()=>{if(working)return;working=true;try{render(await call('poll',{verify:$('code').value}));$('code').value=''}catch(e){$('status').textContent=e.message}finally{working=false;timer=setTimeout(poll,500)}};
$('copy').onclick=async()=>{try{const result=await call('credential');$('value').value=result.value;$('value').hidden=false;try{await navigator.clipboard.writeText(result.value);$('status').textContent='已复制，请到 AGH 新建凭据粘贴保存。'}catch{$('status').textContent='请手动复制下方授权凭据。'}}catch(e){$('status').textContent=e.message}};
$('clear').onclick=async()=>{clearTimeout(timer);try{render(await call('cancel'))}catch{$('status').textContent='清除失败，请重试'}};
call('status').then(render).catch(()=>{});`
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AGH 微信扫码授权</title>
<style>body{margin:0;background:#f5f6f7;color:#202124;font:16px system-ui,sans-serif}main{max-width:520px;margin:6vh auto;background:white;border:1px solid #e5e7eb;border-radius:20px;padding:32px}h1{font-size:24px;margin-top:0}p{line-height:1.7;color:#5f6368}button{padding:10px 18px;border:1px solid #ddd;border-radius:8px;background:white;cursor:pointer}#begin{background:#07a95b;color:white;border:0}img{display:block;margin:20px auto;width:280px;height:280px}textarea{box-sizing:border-box;width:100%;height:120px;margin-top:16px}input{padding:10px;max-width:160px}#status{min-height:48px}small{display:block;margin-top:20px;color:#687079}</style>
<main><h1>连接个人微信</h1><p>使用个人微信扫描二维码，在手机上确认授权。此页面仅在本机运行。</p><button id="begin">获取 / 刷新二维码</button><img id="qr" alt="微信授权二维码" hidden><p id="status" role="status">准备扫码</p><div id="verify" hidden><input id="code" inputmode="numeric" autocomplete="one-time-code" aria-label="手机验证码"><button id="submit">提交验证码</button></div><button id="clear">清除本次授权</button><button id="copy" hidden>复制授权凭据</button><textarea id="value" aria-label="微信授权凭据" readonly hidden></textarea><small>授权后：AGH → 管理凭据 → 新建凭据，将复制内容粘贴到密钥值。然后在微信渠道连接中选择该凭据。请勿将授权凭据发送到聊天或放进插件目录。本次授权信息仅临时保存在内存中；点击“清除本次授权”、到期或停用插件后清除。</small></main><script src="./app.js"></script></html>`

export async function serveLogin(pair = new Pairing(), lifetimeMs = 10 * 60000, port = 0) {
  const nonce = randomBytes(24).toString('hex'),
    prefix = '/' + nonce
  let origin = '',
    url = ''
  const server = createServer(async (req, res) => {
    const respond = (status: number, value: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(value))
    }
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    )
    // A user may open the private page from Harness on a different port. Only
    // its exact HTML document may cross origins; API and asset requests stay same-origin.
    const navigation = req.method === 'GET' && req.url === prefix + '/' &&
      req.headers['sec-fetch-mode'] === 'navigate' &&
      req.headers['sec-fetch-dest'] === 'document' &&
      req.headers['sec-fetch-user'] === '?1'
    if (
      req.headers.host !== new URL(origin).host ||
      (req.headers['sec-fetch-site'] &&
        !['same-origin', 'none'].includes(String(req.headers['sec-fetch-site'])) && !navigation)
    )
      return respond(403, { error: 'ORIGIN' })
    const path = req.url
    if (req.method === 'GET' && path === '/health') return respond(200, { ready: true })
    if (req.method === 'GET' && path === prefix + '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(html)
      return
    }
    if (req.method === 'GET' && path === prefix + '/app.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' })
      res.end(script)
      return
    }
    if (
      req.method !== 'POST' ||
      req.headers.origin !== origin ||
      req.headers['content-type'] !== 'application/json' ||
      !path?.startsWith(prefix + '/')
    )
      return respond(403, { error: 'ORIGIN' })
    let size = 0,
      input = ''
    try {
      for await (const chunk of req) {
        size += chunk.length
        if (size > 2048) throw new WechatError('LIMIT')
        input += chunk.toString()
      }
      const body = JSON.parse(input || '{}')
      switch (path.slice(prefix.length + 1)) {
        case 'cancel':
          pair.cancel()
          return respond(200, pair.snapshot())
        case 'status':
          return respond(200, pair.snapshot())
        case 'begin':
          return respond(200, await pair.begin())
        case 'poll':
          return respond(200, await pair.poll(body.verify))
        // Explicit local user action; never included in status, QR or log output.
        case 'credential':
          return respond(200, { value: pair.exportCredential() })
        default:
          return respond(404, { error: 'NOT_FOUND' })
      }
    } catch (error) {
      respond(400, { error: error instanceof WechatError ? error.code : 'REQUEST_FAILED' })
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new WechatError('LISTEN')
  origin = `http://127.0.0.1:${address.port}`
  url = origin + prefix + '/'
  let closing: Promise<void> | undefined
  const expiry = setInterval(() => pair.snapshot(), 30000)
  expiry.unref()
  let timer: ReturnType<typeof setTimeout> | undefined
  const close = () => closing ??= (async () => {
    clearTimeout(timer)
    clearInterval(expiry)
    pair.cancel()
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  })()
  if (lifetimeMs > 0) timer = setTimeout(() => void close(), lifetimeMs)
  return { url, close }
}
