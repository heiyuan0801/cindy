import type { ServerResponse } from 'node:http';
import { createSecret } from './credentials';
import { OFFICIAL_ORIGIN } from './openmo';

export function serveProviderInvitation(res: ServerResponse) {
  const nonce = createSecret();
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'`,
  });
  res.end(`<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OpenMo · 模型分享</title>
<style nonce="${nonce}">
:root{color-scheme:light dark;font:16px/1.65 system-ui,sans-serif}
body{min-height:100svh;display:grid;place-items:center;margin:0;background:light-dark(#f8f9f7,#181a19)}
main{width:min(26rem,86vw);padding:2rem 0}
strong{font-size:1.15rem;letter-spacing:-.04em}h1{font-size:1.8rem;line-height:1.3;margin:2rem 0 .7rem}
p{color:light-dark(#515955,#c3c9c6)}
a{color:inherit}#open{display:block;text-align:center;margin:1.8rem 0 1rem;padding:.75rem;border-radius:12px;background:light-dark(#183e35,#b8ecda);color:light-dark(white,#132923);font-weight:600;text-decoration:none}
#open[hidden]{display:none}small{display:block;line-height:1.6}
</style></head><body><main>
<strong>OpenMo</strong><h1>接收模型分享</h1>
<p id="message">请从原消息中打开完整的邀请链接。</p>
<a id="open" hidden>在 OpenMo 中查看</a>
<small>请使用支持模型分享的新版桌面客户端。也可以复制原链接，在电脑上的 OpenMo 中打开。<a href="https://openmo.dev/download" rel="noreferrer">下载 OpenMo</a></small>
</main><script nonce="${nonce}">
const invitation = location.hash.slice(1);
if (location.origin === '${OFFICIAL_ORIGIN}' && !location.search && /^[a-zA-Z0-9_-]{43}$/.test(invitation)) {
  const open = document.getElementById('open');
  open.href = 'openmo://provider-share/join?' + new URLSearchParams({ invitation, server: location.origin });
  open.hidden = false;
  document.getElementById('message').textContent = '打开应用后，先核对分享人和供应商，再确认加入。链接只能使用一次，24 小时内有效，请勿转发。';
}
</script></body></html>`);
}
