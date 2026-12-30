# Security Policy

`dsh-ziwei` is a personal, self-hosted project. It is maintained by one person in their spare
time: there is no bug bounty, no guaranteed response time, and no security team. That said,
reports are taken seriously and handled as quickly as possible.

## 安全不变量（项目特有）

- `/ziwei/*` 的每个请求都必须在插件入口先过 DSH 登录闸门；校验缺失或异常按 401 拒绝（fail-closed），未登录不能读到排盘应用或生辰接口。
- 排盘应用（`app/`）自身没有鉴权，只能监听回环地址 `127.0.0.1:8815`；`/ziwei` 只能经 DSH 登录态访问，公网不得存在绕过 DSH 的入口。
- 生辰数据只写 `$DSH_HOME/ziwei/birth.json`（0600，临时文件 + rename），接口只返回相对路径；解读只走宿主 `ctx.llm`，应用不持有第二种 provider 凭据。
- `DELETE /ziwei/birth` 默认只清当前记录，历史保留；只有显式 `?scope=all` 才清空全部。分享链接里的生辰只用于本次渲染，不写回服务端记录。
- `/ziwei/*` 的响应统一带基础安全头（`nosniff`、`Referrer-Policy`、`Permissions-Policy`、CSP `frame-ancestors 'self'; object-src 'none'; base-uri 'self'`、`X-Frame-Options: SAMEORIGIN`）；CSP 必须允许 DSH 同源 iframe 嵌入，不得改成拒绝同源或允许跨源。
- `/ziwei/ai` 在模型调用前必须按连接来源地址做进程内限流（默认 60 秒 20 次，可用 `DSH_ZIWEI_AI_RATE_LIMIT` / `DSH_ZIWEI_AI_RATE_WINDOW_MS` 调整，`0` 关闭）；超限回 429 且不调用模型。它不是认证、多用户配额或账单控制。

## 严重程度口径

- 高：未登录可从非本机访问 `/ziwei/*` 或读取生辰数据；本机文件读取/执行；DSH 模型凭据泄漏；跨用户数据泄露。
- 中：已登录的同实例用户越权读取其他记录（当前按单用户设计，不支持多用户部署）；存储型 XSS；越过单用户假设的持久化额度滥用。
- 低：需要本机同用户 shell/root 才能触发的问题；仅在主动打开调试开关时写入宿主日志的数据；未被本仓库代码放大的第三方依赖 CVE。
- 不适用：运维把 3080/8815 暴露到公网、移除或绕过 DSH 登录网关、提交真实凭据等，属于下文的 out of scope。

威胁模型与信任边界见 [docs/security/threat-model.md](docs/security/threat-model.md)。

## Reporting a vulnerability

**Do not open a public issue, discussion, or pull request containing exploit details, a
proof-of-concept payload, or step-by-step reproduction.** A public report is effectively a
0-day disclosure.

Please use GitHub's private vulnerability reporting instead:

1. Open the repository's **Security** tab → **Report a vulnerability**
   (direct link: <https://github.com/frankfurtlin/dsh-ziwei/security/advisories/new>).
2. Describe the affected version or commit, the impact, and reproduction steps. Attach any
   proof of concept inside the advisory, not in a public channel.
3. I will confirm the report and coordinate the fix and disclosure date in the advisory.

If private reporting is unavailable for some reason, open an issue **without any details**
saying that you have a security report and would like a private channel, and we will move to
one before you share specifics.

## Supported versions

Only the latest commit on `main` is supported. This is a personal project: there are no
backports to older tags or release branches. Fixes land on `main` and are announced in the
advisory once released.

## Scope

In scope:

- This repository: the plugin (host half under `lib/`, client half in `client.js`), its
  chart/reading endpoints, local birth-data storage, and the embedded Next.js app under `app/`
  including its reverse-proxied routes.

Out of scope:

- The DSH host itself and other plugins/projects — report those to their own repositories.
- Operator misconfiguration, e.g. exposing the service to the public internet without
  authentication, or committing credentials/secrets (provider keys, birth data).
- Issues that require an attacker to already have local shell or root access to the host.
- Known CVEs in third-party dependencies, unless code in this repository makes them
  exploitable. Dependency upgrades are still welcome as normal pull requests.
- Social engineering, physical access, and DoS/load tests against instances you do not own.

## Handling

1. The report is acknowledged in the advisory.
2. A fix is prepared privately where practical, then merged to `main`.
3. The advisory is published after the fix is released; credit is given unless you ask to stay
   anonymous.

## Please don't

- Post exploit details publicly;
- Scan or load-test instances you do not own;
- Open pull requests that contain malicious code.
