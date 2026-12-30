/**
 * `/ziwei/*` 响应的基础安全头（host 半与反代上游共用）。
 *
 * - DSH 面板用同源 iframe 嵌应用，所以 frame-ancestors / X-Frame-Options
 *   必须允许 `'self'`；不能改成 `'none'` 或 `DENY`。
 * - 不设置 script-src/style-src：Next.js 首屏主题脚本是内联的，要收紧脚本策略
 *   得先为它设计 nonce/hash，否则会白屏。这里只做不破坏页面的基础防护。
 */
export const SECURITY_HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'content-security-policy': "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
  'x-frame-options': 'SAMEORIGIN',
})

/** 把基础安全头合并进响应头；同名头以安全头为准。 */
export function withSecurityHeaders(headers = {}) {
  return { ...headers, ...SECURITY_HEADERS }
}
