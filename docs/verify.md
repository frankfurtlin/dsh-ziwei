# Verify

## 一键命令 / 脚本

在仓库根目录执行：

```bash
bash scripts/check.sh              # 全套：静态 → app 构建/重启 → 隔离 DSH 实例真实浏览器 e2e（约 2–3 分钟）
bash scripts/check.sh --static     # 只静态：7 个 node --check、宿主单测、app tsc --noEmit、app 内核回归（约 40 秒）
bash scripts/check.sh --no-build   # 跳过 app 构建，仍重启 app 并跑隔离实例 e2e
scripts/install-hooks.sh           # pre-commit 自动跑 --static
```

npm 别名：`npm run self-check`、`npm run self-check:static`。CI（`.github/workflows/ci.yml`）在 Node 24 上安装 `app/` 依赖后只跑 `scripts/check.sh --static`。`npm run check` 只检查 `lib/index.js` 与 `client.js` 的语法，不是完整自检。

直接跑验收（需要带 token 的 DSH 地址）：

```bash
node verify.mjs --url "<带 token 的 DSH 地址>" --out verification/check --ask
node app/test-persistence.mjs --url "<DSH 地址>/ziwei/chart" --token <token> --shots verification/check/persistence
```

- `verify.mjs` 的 token 也可放在 `DSH_WEB_URL` 环境变量，避免出现在 shell 历史/进程参数里；报告会遮掉 URL 中的 token。
- 不带 `--ask` 会跳过「让 DSH 解读」的新会话/草稿/剪贴板断言；`--no-chart` 可跳过排盘流程。
- `app/test-persistence.mjs` 不带 `--token` 时只能测 8815 的 Next 页面，`/ziwei/birth` 相关服务端断言会失败；默认地址是 `http://127.0.0.1:8815/ziwei/chart`，建议显式传 DSH 面板地址。
- 当前源码中 `verify.mjs` 有 49 个 `check()` 调用（含 `--ask` 分支）、`app/test-persistence.mjs` 有 32 个；以 `--out` 下 `report.json` 的实际 `checks` 为准。旧文档中 38/47/16/29 项等口径互为矛盾，不要照抄。

## 前置环境

- Linux 主机，能使用 `bash`、`curl`、`systemd`/`systemctl`；`dsh` 在 `PATH` 中，或设置 `DSH_BIN`。
- 已安装 `app/` 依赖（`cd app && npm ci`）；CI 使用 Node 24，仓库未在 `engines` 中固定 Node 版本。
- `dsh-ziwei-app.service` 已安装并运行在 `127.0.0.1:8815`；`scripts/check.sh` 会构建并**重启该服务**，会短暂影响 8815 上的应用。只想跑静态检查时用 `--static`。
- 有可用的生产/测试 DSH home：脚本会复制 `$DSH_HOME/.credentials.yaml` 与 `storages/workspace.json` 到隔离目录 `/tmp/dsh-ziwei-check`（有凭据就 chmod 600），否则模型/新会话断言会失败；真实 `birth.json` 不会作为隔离实例的存储。
- Playwright 由仓库外提供：默认从 `~/workspace/hermes-site/tools/node_modules` 解析，可用 `DSH_ZIWEI_PLAYWRIGHT_MODULES` 覆盖；浏览器可用 `DSH_ZIWEI_CHROMIUM` 指定 headless shell，脚本会尝试自动发现。
- 截图里的中文依赖 `~/.fonts` 下的 Noto Sans SC；缺字体时截图会显示豆腐块。
- 完整验收会使用真实 DSH 模型额度；请只对自有实例运行，并清理 `/tmp/dsh-ziwei-check` 与 `verification/` 中的日志/截图/token。

## 自动化检查

- `scripts/check.sh --static`：对 7 个文件做 `node --check`；`node --test test/*.test.mjs` 的宿主单测（假 ctx/req/res，覆盖鉴权、限流与安全响应头）；`app` 的 `tsc --noEmit`；`app npm test` 的 10 组排盘内核回归。
- `scripts/check.sh` 全套还会：`app` 的 `next build`；重启 `dsh-ziwei-app.service` 并等 8815 返回 200；在 `/tmp/dsh-ziwei-check` 起隔离 DSH（独立端口、DSH_HOME、会话、生辰文件），先跑 `app/test-persistence.mjs`，再跑 `verify.mjs --ask`。脚本用 trap 清理进程，但会留下 `/tmp/dsh-ziwei-check`（含日志）与 `verification/check/`。
- `verify.mjs` 覆盖：未登录 401、侧栏入口与顺序、面板/iframe、起盘、主题/撑满/宠物让位、生辰服务端存储与默认删除语义、最近生辰、复制摘要、解读面板 SSE/切 tab/追问、概览抽屉、点星详情、分享弹层/PNG/链接还原、多视图、会话草稿/剪贴板、无本机路径泄漏、无 console 报错等。
- `app/test-persistence.mjs` 覆盖：清空/起盘写服务端、表单快照、重载/全新浏览器上下文恢复、生辰管理（列出/编辑/删除）、忘记当前保留历史、手机 390×844 布局，以及结束时完整回放原有历史。
- 两个脚本都会先快照原有生辰，结束后按旧→新回放历史再写回 `current`；不要把 `report.json` 里的「完整恢复了原有的生辰记录」当作可选项。
- 基线：在干净工作区跑出来之后，只把新增失败算回归；不要通过删断言、改预期或跳过 UI 来变绿。

## 浏览器 / 真机步骤（UI 改动）

1. 先 `bash scripts/check.sh --static`（快），再 `bash scripts/check.sh --no-build`（改插件/浏览器半）或全套（改 `app/`）。
2. 打开 DSH 侧栏的「紫微斗数」，确认侧栏位置、工具条、iframe 正常；用测试生辰起盘。
3. 看右栏解读是否流式出现、切六个主题 tab、点「追问」；真实点击，不用 `force: true` 绕过遮挡。
4. 检查浅/深主题切换、iframe 撑满、宠物浮层让位；确认追问按钮可点击。
5. 分享：打开弹层、下载 PNG、复制链接，在新页面打开链接还原同一张盘，且不写回服务端生辰。
6. 生辰：重载/换浏览器上下文能恢复；管理记录可编辑/删除；「忘记」只清当前，历史仍在。
7. 点「让 DSH 解读」，确认新会话打开、盘面 prompt 进入草稿、剪贴板有兜底；脚本不会自动发送。
8. 手机视口 390×844 检查表单/命盘页无横向溢出、管理弹层不出界。

截图与日志证据放 `verification/check/`（gitignore），不要使用真实用户生辰；截图、日志、`report.json` 和 `/tmp/dsh-ziwei-check` 都可能含敏感数据。

## 需要保存的证据

- `verification/check/report.json`：`verify.mjs` 各项 name/ok/detail；失败时保留完整检查项。
- `verification/check/logs/verify.log`、`logs/persistence.log`：完整输出；`verification/check/*.png` 与 `persistence/` 截图。
- `verification/prod/`：生产验收的 `report.json`、截图与 `restart-*.log`；其中可能含 token/生辰，不要提交或外传。
- 若只跑了静态检查：保存 `scripts/check.sh --static` 的终端输出，并在交付里明确写「未做浏览器验收」。

## 无法自动验证时的替代检查

- 没有 `dsh`/`systemd`/Playwright 时，至少跑 `scripts/check.sh --static` 与 `npm run check`；对改动的 host/client/app 文件做语法/类型自检。
- UI 仍应在可用的真实 DSH 实例上走一遍上面的手工步骤并截图；做不到时把代码评审与静态结果如实标为「未做 UI 验证」，不要用构建成功代替。
- 模型质量、首字延迟、流式节奏受 provider 影响，自动化只能断言语义片段与时长阈值；需要时用 `DSH_ZIWEI_AI_DEBUG=1` 临时看宿主日志，用完关闭。
- 鉴权/安全改动需补人工检查：未登录 401、`/ziwei/birth` 不泄漏绝对路径、分享盘不回写、同源消息校验；宿主单测只覆盖接口分支与回环桩上游（fake ctx/req/res），未覆盖真实 Host/Origin、CSRF、XSS 扫描或多用户场景。安全头/限流的 HTTP 集成测试也只在 Node 里用假 res 断言，未做浏览器端 CSP 拦截验证。
- 生产上线前按 `docs/deploy.md` 使用 `systemd-run --on-active=… --unit=… /path/to/restart-and-verify.sh` 脱离会话执行；它会重启 DSH（打断当前轮次）并跑生产验收。没有运行就不要声称生产验收通过。
