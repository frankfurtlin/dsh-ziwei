# 架构

## 一句话

DSH 插件（`dsh-ziwei`）在宿主里注册一个侧栏面板 + 一个 `/ziwei` 前缀路由；
面板里用同源 iframe 嵌本机的 Next.js 排盘应用；路由把请求反代给应用，
但 `/ziwei/ai`（模型解读）和 `/ziwei/birth`（生辰配置）由插件自己处理。
**应用本身不暴露公网，解读不再需要第二份 API Key。**

## 两层结构

```text
┌─ DSH 宿主进程（node dsh --profile web，127.0.0.1:3080）────────────────┐
│                                                                        │
│  client 半（浏览器）        client.js                                  │
│    ├─ slots 注册 sidebar.panellist（order 16）→ 侧栏「紫微斗数」        │
│    └─ slots 注册 main(key=ziwei)  → 面板页：四个视图 + iframe + 工具条  │
│                                                                        │
│  host 半（node）            lib/index.js                               │
│    ├─ webServer.register({kind:'prefix', path:'/ziwei'})               │
│    ├─ /ziwei/birth        → lib/birth-store.js（读写 birth.json）      │
│    ├─ /ziwei/ai           → lib/ai.js（ctx.llm.stream 流式 SSE）        │
│    └─ 其它 /ziwei/*        → http 反代 127.0.0.1:8815                  │
└────────────────────────────────────────────────────────────────────────┘
                    │ 反代（同源、带 cookie、流式）
                    ▼
┌─ dsh-ziwei-app.service（Next.js 16，app/，127.0.0.1:8815）─────────────┐
│  /ziwei/chart     排盘页（本命/大限/流年、概览抽屉、点星、分享）        │
│  /ziwei/heming    合盘     /ziwei/library 古籍     /ziwei/knowledge 百科│
│  /ziwei/          落地页   /ziwei/preview 开场动画                      │
└────────────────────────────────────────────────────────────────────────┘
```

为什么分成两层而不是把应用塞进插件：

- 应用是 Next.js（有 SSR、静态资源、构建产物），塞进插件包会拖慢宿主启动，
  也让每次改样式都要重启 DSH；
- 分层后应用可以独立 `npm run build` / `systemctl restart dsh-ziwei-app`，
  插件侧只有「一条反代 + 两个小接口」，改动面小、风险低；
- 隔离端口与进程，应用崩了不会拖死 DSH，面板里会显示 502 的友好提示。

## 请求链路与鉴权

公网访问路径：`浏览器 → Caddy(443) → dsh-gate(127.0.0.1:3083，跑在 DSH 进程内) → DSH(3080) → 插件`。
（旧登录网关 `dsh-passwords`/3081 已于 2026-11-27 下线，由自研 `dsh-gate` 接管。）

DSH ≤ 0.3 的插件路由默认不鉴权；DSH 0.4+ 的 webServer 在调用 handler 前会按默认
`required` 策略走 `connection` 授权。无论哪一代，`lib/index.js` 仍在每个请求入口显式调用
`rejectUnprivileged()`（兼容旧版 + 纵深防御），并按接口是否存在选择分支：

```js
// DSH ≤ 0.3：requestRejection 存在
connection.requestRejection(req)                       // 403 / 401 / undefined
// DSH 0.4+：只认 isTrustedRequest 存在（不用 connection.admit 当版本标记）
connection.isTrustedRequest(req) === true              // 非严格 true → 403
connection:authentication.authenticate(req)            // { rejection: 数字 } / 含 peer 的对象
```

`connection:authentication` 用 `ctx.get('connection:authentication', false)` 每请求惰性读取，不加入
静态 `inject`，否则 0.2/0.3 下插件不会激活。0.4 分支要求 `isTrustedRequest` 严格 `=== true`；
auth 服务缺失、`authenticate` 非函数、返回值不是 `{ rejection: 数字 }` 或含 `peer` 的对象时一律
按 401 拒绝；任何异常同样 → 401（fail-closed）。两代接口都不存在也按 401 拒绝。

- 未登录：`/ziwei/` 返回 **401**（浏览器直接看是 `dsh web authentication required`）；
- 带登录 cookie：正常 200，iframe 里的相对路径请求自动带 cookie，所以应用内的
  `fetch('/ziwei/birth')` 天然通过；
- 公网 `hermes.frankfurtlin.top/ziwei/` 已经**摘掉**（Caddy 里那段 `handle /ziwei*`
  改成注释保留），未登录访问 404；`dsh.frankfurtlin.top/ziwei/` 走登录网关，未登录 302。

通过闸门后，`/ziwei/*` 的所有响应（包括反代上游、`/ziwei/birth`、`/ziwei/ai` 与
401/405/429/502 等错误）统一附加基础安全头；CSP 的 `frame-ancestors` 只允许 `'self'`，
以保持 DSH 同源 iframe 嵌入。完整头列表见 [api.md](./api.md)。

## 三个入口的分工

| 路径 | 谁处理 | 说明 |
| --- | --- | --- |
| `/ziwei/ai` | `lib/ai.js` | POST，SSE 流式；用宿主当前模型（`agentDefaultModel.currentSelection()`） |
| `/ziwei/birth` | `lib/birth-store.js` | GET/POST/DELETE，读写 `$DSH_HOME/ziwei/birth.json`（0600） |
| 其它 `/ziwei/*` | 反代 → `127.0.0.1:8815` | 剥 hop-by-hop 头，补 `x-forwarded-*`，上游挂了回 502 |

`/ziwei/ai` 在调用模型前按连接来源地址做进程内固定窗口限流（默认 60 秒 20 次，可用
`DSH_ZIWEI_AI_RATE_LIMIT` / `DSH_ZIWEI_AI_RATE_WINDOW_MS` 调整，`0` 关闭）；超限回 429，
不会进入 `ctx.llm.stream()`。

## 数据存在哪

| 数据 | 位置 | 权限 | 谁写 |
| --- | --- | --- | --- |
| 生辰（当前 + 最近 20 条历史；接口按 `id` 定位单条） | `~/.dsh/ziwei/birth.json` | 0600 | `lib/birth-store.js` |
| 模型凭据 | `~/.dsh/.credentials.yaml`（DSH 自己的） | 0600 | DSH；插件不碰 |
| 面板视图/主题偏好 | 只在前端内存，不落盘 | — | — |
| 验收截图与报告 | `verification/`（gitignore） | — | `verify.mjs` |

旧的浏览器 `localStorage` 记录（键 `ziwei-birth-v1`）在页面加载时会被顺手删掉，
不需要手动清理。

## 前端面板结构（client 半）

- **侧栏行**：`sidebar.panellist`，`id=ziwei`、`order=20` —— 夹在
  `Automation tasks`（order 10）和 `Skill Center`（order 30）之间。
- **主面板**：`main` 座位，keyed=`ziwei`，内容自上而下三段：
  1. 工具条：标题 + 分段控件（排盘/合盘/古籍/百科）+ 状态文案 + 提问框 +
     「让 DSH 解读」「刷新」「新窗口打开」；
  2. iframe（同源，`src=/ziwei/<view>?theme=<宿主主题>`）；
  3. 与 iframe 的双向消息：`dsh-ziwei:chart`（盘面摘要上行，用于「让 DSH 解读」）、
     `dsh-ziwei:theme`（宿主主题下行）、`dsh-ziwei:insets`（宠物遮挡区域下行）。
- **宠物让位**：每 2 秒量一次 dsh-pet 浮层与 iframe 的交集，把 `bottom/right`
  发给内嵌页，内嵌页据此给底部输入区留白——这样「追问」按钮永远点得到。
