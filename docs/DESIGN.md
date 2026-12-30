# DESIGN

两层结构：DSH 宿主进程加载插件 host 半；独立的 Next.js 应用跑在 `127.0.0.1:8815`。插件在 `/ziwei` 前缀上先鉴权，再分发到 `/ziwei/birth`、`/ziwei/ai`，其余请求流式反代给应用。

## 架构与模块边界

- `lib/index.js` 只做 host 入口：注册 `/ziwei` 前缀、执行 DSH 登录闸门、路由到生辰/解读处理器、把其余请求反代到固定上游 `127.0.0.1:8815`。它不提供登录，也不读 DSH 凭据。
- `lib/ai.js` 只处理 `/ziwei/ai`：限制请求体与摘要长度、按连接来源地址做固定窗口限流、组装提示词、调用 `ctx.llm.stream()`、把增量转成 SSE，并处理超时、取消和中途无正文的重试。它不知道排盘，只接收文本摘要。
- `lib/security-headers.js` 定义 `/ziwei/*` 统一附加的基础安全响应头；CSP 只放 `frame-ancestors 'self'`（同源 iframe 必须能嵌），不设 `script-src`（Next 首屏主题脚本是内联的）。
- `lib/birth-store.js` 只负责生辰存储：校验日期/时辰/性别、把多条写入串行化、临时文件 + rename 原子落盘、生成稳定 id；不发网络、不做鉴权。
- `client.js` 是浏览器半（手写 ModuleLoader 工厂，不经打包）：注册侧栏 `sidebar.panellist`（`id=ziwei`，当前 `order=14`）与 `main` 座位 `key=ziwei`；渲染工具条和同源 iframe；桥接 iframe 摘要、宿主主题、宠物遮挡区域；点「让 DSH 解读」时调用宿主 `uiWorkspace.startSession` 并尝试写入草稿/剪贴板。它不直接读写生辰文件。
- `app/` 是 Next.js 应用，`basePath=/ziwei`。`/chart`、`/heming` 是客户端页面，排盘在浏览器内用 `app/lib/ziwei/*` 计算；`/library/**`、`/knowledge/**` 是服务端渲染页面；根路径重定向到 `/chart`。没有 `api/` 路由。
- `app/lib/ziwei/digest.ts` 是应用与插件之间的摘要桥；`app/lib/birth-storage.ts` 调 `/ziwei/birth`；`InsightPanel` 与合盘页调 `/ziwei/ai`（SSE）。
- `verify.mjs`、`app/test-persistence.mjs` 只做真实浏览器验收，不参与生产运行；Playwright 由仓库外提供。

## 必须保持的不变量

- 鉴权先于分发：`/ziwei/*` 的每个请求（含 `/ziwei/ai`、`/ziwei/birth`、反代、404）都要先过 DSH 登录闸门；校验缺失或抛错按 401 拒绝。0.3 与 0.4+ 两条路径都要保留，`connection:authentication` 只能惰性读取，不能加入静态 `inject`。
- `/ziwei/*` 的响应（鉴权失败、生辰接口、解读 SSE/429、反代上游）统一带 `x-content-type-options: nosniff`、`referrer-policy: no-referrer`、禁用敏感能力的 `permissions-policy`、`content-security-policy: frame-ancestors 'self'; object-src 'none'; base-uri 'self'` 与 `x-frame-options: SAMEORIGIN`。不能改成拒绝同源 iframe 的 `frame-ancestors 'none'`/`X-Frame-Options: DENY`。
- `/ziwei/ai` 在模型调用前按连接来源地址做固定窗口限流：默认每 60 秒 20 次，`DSH_ZIWEI_AI_RATE_LIMIT`（0 关闭）与 `DSH_ZIWEI_AI_RATE_WINDOW_MS` 可调；超限回 429 + `Retry-After`，且不得再调用 `ctx.llm.stream()`。计费/多用户配额仍由 DSH 与 provider 负责。
- 应用本身无鉴权，必须只监听回环地址；反代目标固定为 `127.0.0.1:8815`，不能由请求参数改变。错误细节只写宿主日志，浏览器只得到通用 502/504 文案。
- `/ziwei/birth` 的写入必须校验真实公历日期、`hour` 0–11、`gender` `male|female`；文件权限 0600；读改写必须串行；对外只能返回相对位置，不能带出本机绝对路径。
- `DELETE /ziwei/birth` 默认只清 `current`，`history` 保留；只有显式 `?scope=all` 才全部清空。单条编辑保留原 `savedAt`，身份重复时合并。
- 生辰 `id` 由身份字段派生、不落盘；`app/` 只把它当作定位键。改变身份字段（年/月/日/时辰/性别/姓名）会改变记录 id，服务端必须能继续读旧文件。
- 分享盘的优先级高于服务端 `current`，链接参数不会写回服务端记录（页面仍会读取记录列表供「最近生辰」使用）；分享参数格式为 `b=YYYY-M-D-H`、`g=m|f`、可选 `n=姓名`，解析要校验真实日期与时辰范围。
- `/ziwei/ai` 的输入有上限（摘要 16000 字符、问题 2000 字符、历史最后 8 轮、请求体 256 KiB），输出为 `reasoning` / `delta` / `error` / `done` 事件；关闭页面应中止上游调用。改变事件格式必须同时改 `InsightPanel`、合盘页和验收断言。
- `x-ziwei-thread` 只作为模型会话标识透传，不用于鉴权；provider 与凭据信息不得进入响应或浏览器可见错误。
- 同源 iframe 与宿主页面共享 DSH cookie：`postMessage` 必须校验 `event.origin === window.location.origin`，发送目标不能是 `*`；宿主侧接收 `dsh-ziwei:chart` 时还要校验 `event.source` 是当前 iframe，内嵌页接收主题/遮挡消息时校验 origin 与 `type`。iframe 未加 `sandbox`，不要把不受信 origin 的页面放进同一上下文。
- 应用页面渲染用户输入走 React 文本节点；`app/app/library/search/page.tsx` 是唯一直接写 HTML 的搜索片段，必须先用 `escapeHtml`，再拼固定的 `<mark>`；模型输出按纯文本渲染，只解析 `**` 与【小节】，不得改成 HTML 注入。
- 主题、布局与让位：宿主通过 `?theme=` 和 `dsh-ziwei:theme` 指定主题；宿主量测宠物浮层后发送 `dsh-ziwei:insets`；应用据 `data-pet-insets` 给底部输入区让位。改这些协议会直接影响浅深色与真实点击。

## 关键取舍

- 独立 Next 进程，而不是把排盘应用并进插件：保留现有排盘内核和构建产物，应用崩溃不拖死 DSH；代价是第二个 systemd 单元、`basePath`/端口必须与反代一致，且改 `app/` 必须重新构建。
- 生辰写宿主文件，而不是浏览器 localStorage：跨浏览器/上下文可恢复且只有一处事实源；代价是本地明文、无多用户隔离。
- 复用 DSH 登录，而不是应用自建认证：不需要第二套账号与 cookie；代价是 `app/` 在回环上无鉴权，部署必须严格保持 8815 不对外，且插件必须正确调用宿主闸门。
- 解读复用宿主默认模型，而不是应用自带 API key：配额与模型选择由 DSH 统一；代价是依赖 `ctx.llm` 与默认模型，模型提供方会收到盘面摘要。
- 分享链接直接带生辰，而不是服务端分享表：无需管理分享记录、可离线渲染；代价是链接本身敏感且无撤销机制。
- 应用不持久化解说文本：每次生成都走模型；节省存储、避免陈旧解读；代价是重新打开只恢复盘面，需要用户主动再问。

## 数据流 / 状态归属

- 生辰：`BirthForm` → 调用 `/ziwei/birth` POST → `lib/birth-store.js` 写 `$DSH_HOME/ziwei/birth.json`（可用 `DSH_ZIWEI_BIRTH_FILE` 覆盖）；`current` 用于自动恢复，`history` 最多 20 条。应用只在启动时 GET 恢复、编辑/删除时发 PATCH/DELETE；分享盘不写回。
- 盘面：浏览器内由 `generateChart()` 计算，只存在于页面状态；`digestChart()` 生成摘要后，`/chart` 通过 `postMessage({type:'dsh-ziwei:chart', summary})` 上报宿主。`client.js` 只保留摘要字符串和问题，不保留盘面对象。
- 解读：`InsightPanel`/合盘页把摘要、问题、历史消息 POST 到 `/ziwei/ai`；`lib/ai.js` 调 DSH 模型并流转 SSE；插件不存解读文本。会话只在用户点「让 DSH 解读」后由 DSH 新建，插件尝试把 prompt 插入草稿并复制到剪贴板；用户发送后，会话内容归 DSH 管理。
- 偏好：主题存在浏览器 `ziwei-theme`（URL/宿主指定时优先）；流派配置存在 `ziwei-school-config-v1`；旧的 `ziwei_history` localStorage 钩子已删除，生辰走服务端接口。
- 运行态：`client.js` 的 `digest`/`question`/`view` 与插件侧 `writeChain` 都是进程/页面内存；`verification/`、`app/.next/` 是生成物，不入库。

## 相关文档

- 架构与请求链路：`docs/architecture.md`
- 接口与错误码：`docs/api.md`
- 应用路由/组件/内核：`docs/app-map.md`
- 验收细节与常见坑：`docs/testing.md`
- 部署、重启与回滚：`docs/deploy.md`
