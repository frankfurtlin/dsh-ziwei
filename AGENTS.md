# AGENTS.md

`dsh-ziwei` 是自托管的 DSH 插件：把本机 Next.js 紫微斗数排盘应用挂到 DSH Web 的 `/ziwei` 前缀，面板内嵌排盘；解读只用 DSH 当前模型，生辰存宿主侧 JSON。单人、长期维护，改代码前先读下面文档。

## 布局

- `lib/index.js` — host 半入口：注册 `/ziwei` 前缀、DSH 登录闸门、分发 `/ziwei/birth` 与 `/ziwei/ai`，其余反代到 `127.0.0.1:8815`。
- `lib/ai.js` — `/ziwei/ai`：请求校验、提示词、`ctx.llm.stream()`、SSE、超时/取消/重试。
- `lib/security-headers.js` — `/ziwei/*` 统一附加的基础安全响应头（允许同源 iframe 嵌入）。
- `lib/birth-store.js` — 生辰 JSON 存储：校验、串行写、原子写、稳定 id。
- `client.js` — 浏览器半：侧栏入口、主面板、同源 iframe、`postMessage` 协议、`startSession` 与剪贴板兜底。
- `app/` — 内嵌 Next.js 16 应用（`basePath=/ziwei`），路由 `chart` / `heming` / `library` / `knowledge`；排盘内核在 `app/lib/ziwei/`，`app/lib/ziwei/digest.ts` 是盘面摘要桥。
- `app/components/` — 表单、盘面、解读、分享、主题组件；`app/test-persistence.mjs` 是生辰回归。
- `test/*.test.mjs` — host 单测（`node:test`，假 ctx/req/res）：鉴权闸门（0.3 与 0.4+ 分支）、`/ziwei/ai` 限流、安全响应头。
- `verify.mjs` — 真实浏览器端到端；`scripts/check.sh` — 一键自检；`scripts/install-hooks.sh` — 装 pre-commit。
- `deploy/systemd/` — 应用单元模板；`restart-and-verify.sh` — 生产重启 + 验收。
- `docs/` — 现有深入文档；`verification/` — 验收产物（已 gitignore，勿提交）。

## 命令

```bash
bash scripts/check.sh              # 全套：静态 + 构建/重启 app + 隔离实例真实浏览器 e2e
bash scripts/check.sh --static     # 只静态：7 个 node --check + app tsc --noEmit + app npm test + 宿主单测
bash scripts/check.sh --no-build   # 跳过 app 构建，仍跑隔离实例 e2e
npm test                           # 宿主单测（鉴权/限流/安全头，node:test）
cd app && npm test                 # 排盘内核 10 组回归
cd app && npm run typecheck        # tsc --noEmit
cd app && npm run build            # 改 app 后必须构建，再重启 dsh-ziwei-app.service
node verify.mjs --url "<带 token 的 DSH 地址>" --out verification/prod --ask
node app/test-persistence.mjs --url <DSH 地址>/ziwei/chart --token <token> --shots <目录>
scripts/install-hooks.sh           # pre-commit 跑 --static
```

- npm 别名：`npm run self-check` = `scripts/check.sh`，`npm run self-check:static` = `--static`；`npm run check` 只查 `lib/*.js` 与 `client.js` 语法。
- CI（`.github/workflows/ci.yml`）在 Node 24 上装好 `app/` 依赖后只跑 `scripts/check.sh --static`。
- 生产重启 + 验收用 `systemd-run` 脱离 DSH 会话执行 `restart-and-verify.sh`，步骤见 `docs/verify.md` / `docs/deploy.md`。
- 环境缺 `dsh` / `systemd` / Playwright 时至少跑 `--static`，并在交付里写清未验证项。

## 硬规则

- 改完代码跑 `scripts/check.sh`；UI/交互改动必须真实浏览器验收，构建和单测通过不算验证。不要为过验收放宽或删除断言。
- DSH ≤0.3 的插件路由默认不鉴权（0.4+ 由宿主 webServer 的 `required` 策略先拦），但 `/ziwei/*` 每个请求仍必须在入口过 `rejectUnprivileged()`；0.4+ 只有 `isTrustedRequest(req) === true` 才可信，再用 `connection:authentication.authenticate` 校验（`{ rejection: 数字 }` 拒绝、含 `peer` 放行）；`connection:authentication` 只能 `ctx.get(..., false)` 每请求惰性取，不能加静态 `inject`（否则旧版不激活）；接口缺失、返回形状不对或抛错一律 401 fail-closed。
- 生辰只写 `$DSH_HOME/ziwei/birth.json`（0600、临时文件 + rename、串行写）；写入必须校验真实日期、时辰 0–11、gender；接口只回相对路径。`DELETE /ziwei/birth` 默认只清 `current`，清空全部必须显式 `?scope=all`。验收脚本先快照、结束时完整回放 `history`，不能冲真实数据。
- 解读只走 `lib/ai.js` → `ctx.llm.stream()`；不要恢复 `app/` 里的 `/api/interpret`，也不要加第二份 API key。provider/凭据细节只进宿主日志，不回浏览器；`DSH_ZIWEI_AI_DEBUG=1` 会把模型 chunk 写进日志，勿长期开启。
- `/ziwei/*` 响应必须带 `lib/security-headers.js` 的基础安全头（CSP `frame-ancestors 'self'` 是 DSH 同源 iframe 的前提，不能改 `none`/拒绝同源）；`/ziwei/ai` 必须在调用模型前按连接来源地址限流（默认 60 秒 20 次，`DSH_ZIWEI_AI_RATE_LIMIT=0` 关闭），超限回 429 且不调用模型。
- `app/` 改动必须 `npm run build` 后重启 `dsh-ziwei-app.service`；只改 `lib/*.js` 要重启 DSH；只改 `client.js` 刷新页面。三处前缀必须一致：`next.config.js` 的 `basePath`、`NEXT_PUBLIC_BASE_PATH`、插件 `/ziwei`。
- iframe 只接受 `window.location.origin` 的 `postMessage`；协议名 `dsh-ziwei:chart` / `dsh-ziwei:theme` / `dsh-ziwei:insets` 两边耦合，改一侧必须改另一侧，目标 origin 不能写成 `*`。
- 分享链接 `?b=…&g=…&n=…` 含生辰和可选姓名；链接参数只渲染本次盘面，不写回服务端记录，不要改成自动回写。
- `app/app/library/search/page.tsx` 的 `dangerouslySetInnerHTML` 只接受 `searchClassics` 已 `escapeHtml` 的片段；改搜索/高亮必须保留转义。新增 raw HTML、内联脚本或 JSON-LD 同样先转义。
- 不提交 `verification/`、日志、`.env*`、真实生辰或带 token 的地址；测试只用脚本内样例，不要用真实用户数据。

## 先读

- 术语：GLOSSARY.md
- 产品：docs/PRODUCT.md
- 设计：docs/DESIGN.md
- 安全：SECURITY.md、docs/security/threat-model.md
- 验证：docs/verify.md
- 现有深入文档：docs/architecture.md、docs/api.md、docs/app-map.md、docs/testing.md、docs/deploy.md
