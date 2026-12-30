# Threat Model

范围：本仓库的插件 host 半（`lib/`）、浏览器半（`client.js`）、内嵌应用（`app/`）、本地生辰存储、分享/导出与部署模板。DSH 宿主自身、模型提供方和 Caddy/登录网关的实现不在本仓库内。

## 资产

- 生辰记录：`birth.json` 中的年份/月/日/时辰、性别、姓名、地点、表单快照等；`current` 与最多 20 条 `history`。读取损坏文件时还会生成 `birth.json.corrupt-*` 备份。
- 盘面摘要与用户问题：经 `/ziwei/ai` 发给宿主模型，包含基本信息、十二宫、四化、大限以及追问文本；进入 DSH 会话后由 DSH 管理。
- 分享链接带出生日期/时辰、性别和可选姓名；分享图带出生日期/时辰、性别与城市（不含姓名字段），由浏览器本地生成。
- DSH 模型凭据与登录会话：通常在 `$DSH_HOME/.credentials.yaml` 和浏览器 cookie 中，由 DSH 管理，插件不直接读取；插件运行时的直接文件读写只有生辰存储。
- 服务可用性与模型额度：`/ziwei/ai` 的每次请求都会消耗宿主所选模型的额度。

## 入口与不可信输入

- `/ziwei/*` 的全部 HTTP 请求：方法、路径、查询串、Host/Origin、cookie 在通过 DSH 闸门前都不可信。DSH ≤0.3 的插件路由默认不鉴权，0.4+ 由 webServer 的 `required` 策略先拦；插件入口仍必须显式 fail-closed 检查（兼容旧版 + 纵深防御）。
- `/ziwei/birth`：JSON 请求体（上限 256 KiB）、`info` / `form`、记录 id、`scope` 查询参数。必须校验真实公历日期、`hour` 0–11、`gender`；单条 id 来自 URL，解码失败按无效处理。
- `/ziwei/ai`：`digest` / `digestB`（各 16000 字符）、`question`（2000）、`history`（最后 8 轮）、`topic` 与 `x-ziwei-thread`。这些都是用户可控文本，可能包含提示词注入或伪造的【小节】；模型输出同样不可信，只能按文本渲染。
- 浏览器 → 宿主 `postMessage`：iframe 发来的摘要，以及宿主发来的主题/遮挡区域。消息即使同源也要校验 `type` 和字段；不要把消息内容当代码执行。
- 分享链接 query：`b`、`g`、`n`。链接可被转发、粘贴、加入历史；解析必须限制日期/时辰/gender，姓名按普通文本处理。
- 古籍搜索 `q`：服务端渲染的查询参数；片段来自随仓库打包的古籍语料，插入 HTML 前经 `escapeHtml`，只有固定的 `<mark>` 标签。
- 部署与运行配置：DSH profile、systemd 单元、Caddy/登录网关、环境变量、`DSH_HOME`。属于运维输入，按受信配置对待，但配置错误会直接改变安全边界。
- 依赖与构建输入：`app/package.json`/lockfile、`npm ci`、CI 工作流和 Playwright 路径。仓库不控制上游依赖与 npm 供应链。

## 信任边界

1. 用户浏览器/公网 → DSH 登录闸门 → DSH 宿主/插件。DSH ≤0.3 插件路由默认不鉴权（0.4+ 由宿主 webServer 先鉴权，插件入口再复核）；DSH 这一步是唯一的外围认证边界。任何绕过 DSH 直接暴露 3080/8815 的做法都会破坏它。
2. DSH 宿主 → 回环上的 Next 应用（`127.0.0.1:8815`）。反代只把已过闸门的请求转给应用；应用自身没有认证，信任回环访问。任何本机进程都能访问 8815，因此 8815 必须保持只绑定回环。
3. DSH 宿主页面 ↔ 同源 iframe。两者共享 origin、cookie 和同源 API；`postMessage` 的 origin 检查只防其它 origin 注入，不把同源脚本当成不受信代码。iframe 未加 `sandbox`。
4. DSH 宿主 → 模型提供方（经 `ctx.llm`）。盘面摘要与问题会离开本机到用户配置的模型；提供方的日志、保留策略和配额不由本仓库控制。
5. 宿主进程 → 文件系统。生辰文件写入依赖进程用户和 0600 权限；同用户的本机进程可读，root/宿主机管理员可读。无加密静止存储、无多用户 ACL。

## 认证 / 授权假设

- 认证由 DSH 完成：≤0.3 的 `connection.requestRejection(req)`，或 0.4+ 的 `isTrustedRequest(req)` + `connection:authentication.authenticate(req)`；插件只转发结果并 fail-closed。仓库不实现登录，也不校验密码/令牌本身。
- 任何通过当前 DSH 实例认证的请求都被视为同一用户，可读取、编辑、删除该实例的全部生辰记录；当前设计没有按记录或按用户的权限分离。把同一 DSH 实例开放给多人不属于支持范围。
- 写操作没有独立 CSRF 令牌，依赖 DSH 的同源/Host/Origin 信任与浏览器 cookie 策略；DSH 0.3 分支的具体 Origin 判定在本仓库内不可见，待确认。
- 应用在 8815 上无认证；其 `/ziwei/birth`、`/ziwei/ai` 路径只存在于插件前缀下。不能把应用端口或 `/ziwei` 路径直接暴露到公网，也不能让其它反代绕过插件前缀。
- 获得当前 DSH 模型访问权的人可以调用 `/ziwei/ai` 消耗模型额度；插件只限制请求体、摘要/问题长度、历史轮数和单次调用超时，没有独立速率限制或用户配额。

## 特权操作与高风险组件

- `lib/index.js` 的 `rejectUnprivileged()` 与分发逻辑：鉴权失败必须最早返回，不能先进入处理器或反代；反代上游地址固定，逐跳头被剥离，错误文案不暴露内部单元名/错误码。
- `lib/birth-store.js`：在宿主文件系统创建目录、写临时文件、rename、chmod 0600，并在文件损坏时复制出 `.corrupt-*` 备份；这是仓库内最主要的持久化写操作。
- `lib/ai.js`：用 DSH 凭据调用模型并记录错误；`DSH_ZIWEI_AI_DEBUG=1` 会把每个 chunk 的截断内容写进宿主日志，可能包含模型输出。错误日志可能包含 provider failure 细节，必须只留宿主侧。
- `client.js`：可新建 DSH 会话、通过 `document.execCommand` 写草稿、写系统剪贴板。clipboard 中会有完整盘面 prompt；这些是用户可观察动作，不应在用户未点击时自动触发，也不应自动发送消息。
- `app/` 分享/导出：`html2canvas` 在浏览器本地生成 PNG；`navigator.clipboard` 复制链接/摘要；链接中的生辰和姓名可能被历史、聊天或截图保存。导出不经过仓库服务端。
- 应用中的 HTML 入口：`app/app/library/search/page.tsx` 的 `dangerouslySetInnerHTML`（片段已转义）、知识页 JSON-LD、`app/app/layout.tsx` 的首屏主题内联脚本。改动这些位置要重新做 XSS 检查。
- 部署：`deploy/systemd/dsh-ziwei-app.service.example` 示例使用 `User=root`，文档建议生产改用专用账号；单元必须监听回环并保持 `basePath`/反代前缀一致。
- 验收环境：`scripts/check.sh` 会把真实 `.credentials.yaml` 复制到 `/tmp/dsh-ziwei-check`（chmod 600），并生成隔离 DSH 实例、日志和截图；它还会快照/回放真实生辰。只应在自有、可信的机器上运行，并清理临时目录与验收产物。

## 代码之外无法确认的假设

- DSH 各版本登录闸门的真实行为（cookie 属性、SameSite、Host/Origin 校验、0.3 与 0.4+ 的差异）；仓库只按接口调用，无法验证宿主实现是否正确。
- DSH 默认模型的提供方是否记录/保留盘面摘要、问题与模型输出，以及额度策略。
- Caddy/dsh-gate 的配置是否确保 `/ziwei` 只能经 DSH 登录态进入；是否曾把 8815 或 3080 暴露到公网。
- 本机用户/进程隔离、家目录权限、umask、`birth.json` 与 `.corrupt-*` 备份的最终权限；示例单元以 root 运行时的边界。
- 浏览器 profile 是否被多人共用、是否安装可读页面/剪贴板的扩展、操作系统剪贴板历史。
- 上游依赖、npm 安装脚本和 CI runner 的安全性；CI 只做静态检查，不是安全扫描。
- 自动化验收只覆盖当前 Chromium 无头环境与 390×844 视口；不构成多浏览器、真实攻击者或渗透测试结论。

## 已知限制

- 单用户设计：所有生辰记录对所有 DSH 登录用户可见，无按记录授权、无审计日志、无同步。
- 生辰文件与备份均为明文；没有字段级加密或自动清理；损坏备份 `.corrupt-*` 依赖人工清理。
- 分享链接含出生日期/时辰、性别、可选姓名，分享图含出生日期/时辰、性别、城市；二者没有过期/撤销机制，链接可能出现在历史、剪贴板或聊天记录。
- `/ziwei/ai` 没有独立速率限制，已登录用户可消耗模型额度；调试开关会把模型 chunk 写入宿主日志，生产应保持关闭。
- 应用未配置 CSP 或额外安全响应头；XSS 防护依赖 React 转义和古籍搜索处的 `escapeHtml`，没有自动化 XSS 用例。
- 旧的无调用 `useHistory`（`ziwei_history`）localStorage 钩子仍在代码中；活动代码只把主题/流派偏好放在 localStorage，生辰走服务端接口，旧 `ziwei-birth-v1` 会被清理。
- 验收脚本会读取/复制真实 DSH 凭据并把生辰快照写入临时目录；`verification/` 和 `/tmp/dsh-ziwei-check` 可能留下截图、日志、token 与生辰，需要人工清理或限制访问。
- 本仓库不是多租户服务；同源的其他插件/脚本与 DSH 本身处于同一信任域。未做真实攻击面扫描或依赖安全审计。

## 更新触发条件

- 改动鉴权/登录路径、DSH 版本兼容或任何 `/ziwei/*` 入口；新增处理器、上传、反代目标或模型调用。
- 改变生辰数据结构、存储位置、权限、历史保留/删除语义或备份策略。
- 改变分享链接/导出/剪贴板行为，或把新字段（姓名、地点等）带入 prompt/URL/日志。
- 新增 `postMessage` 协议、iframe 嵌入方式、raw HTML、内联脚本、CSP/响应头或第三方脚本。
- 改变模型提供方、调试日志、错误返回内容或额度相关限制。
- 改变部署用户、端口、反代/网关配置、CI 或依赖供应链；新增安全相关验收项时。
