# Make It Clear (MIC) — AI 自检与自安装协议 (`INSTALL-FOR-AI.md`)

> **适用对象**：具备本地终端/文件操作能力的 AI 编程助手与桌面 Agent（Antigravity、DeepSeek Harness、WorkBuddy、Claude Desktop、Cursor、Claude Code、Gemini CLI 等）。
> **目标版本**：`v0.6.0-beta.4`
> **官方开源仓库**：`https://github.com/Baylor11/Make-It-Clear`
> **指定标签发行页**：`https://github.com/Baylor11/Make-It-Clear/releases/tag/v0.6.0-beta.4`

本协议定义了当用户把 **Make It Clear (MIC)** 的 **GitHub 仓库链接** 或 **本地发布包 ZIP** 发给你时，你应如何安全、幂等、可回滚、零猜测地完成检测、校验、安装与自检。执行过程中必须严格遵守 [AGENT-RULES.md](./AGENT-RULES.md)。

---

## 一、两大入口场景

### 场景 A：用户直接发给你 GitHub 仓库链接或 Release 链接
> **重要（预发行版下载红线）**：`v0.6.0-beta.4` 为 GitHub Pre-Release，GitHub API 的 `/releases/latest` 不会返回预发行版（可能返回 `404`）。**严禁仅查询 `/releases/latest` 就误判无发行包**；请查询指定标签 `https://api.github.com/repos/Baylor11/Make-It-Clear/releases/tags/v0.6.0-beta.4`（或 `/releases` 列表），并从同版本标签下载安装包与 `SHA256SUMS.txt`。

1. **优先选择预编译发布包（零 `npm install` 依赖）**：
   - 发行标签页：`https://github.com/Baylor11/Make-It-Clear/releases/tag/v0.6.0-beta.4`
   - macOS：`MIC-Universal-macOS-v0.6.0-beta.4.zip`
   - Windows：`MIC-Universal-Windows-v0.6.0-beta.4.zip`
   - 跨平台通用：`MIC-Universal-All-v0.6.0-beta.4.zip`
   - 同时下载同版本 `SHA256SUMS.txt` 并完成 SHA-256 校验后再继续安装。
2. **仅当无可用预编译发布包（或用户明确要求从源码构建）时**：
   - 使用 `git clone` 或下载 `Make-It-Clear-v0.6.0-beta.4-source.zip` 到临时工作目录，再执行 `npm ci && npm run build` 生成 `release/make-it-clear/`（及独立离线网页版 `dist-standalone/Make-It-Clear-Offline.html`）。
   - **提示**：由于 MIC 安装程序会将运行文件完整复制到稳定用户目录 `<MIC_HOME>/runtime/`，临时克隆或解压目录在安装完成后可以随时删除，不影响运行。

### 场景 B：用户发给你本地 ZIP 发布包或已解压目录
1. 核对本地 ZIP 路径存在，若同目录存在 `SHA256SUMS.txt`，先做 SHA-256 校验。
2. 解压至临时目录（不污染用户的项目目录），确认解压目录根下存在 `install.mjs`、`doctor.mjs`、`smoke.mjs` 及 `make-it-clear/version.json`（源码包为 `release/make-it-clear/version.json`）。

---

## 二、13 步标准自检自装流程（请按顺序逐项执行）

### 第 1 步：权限与能力自检（缺权限必须诚实告知）
在执行任何命令前，确认自己是否具备：
- 本地终端命令执行权；
- 目标客户端配置文件及稳定目录 `<MIC_HOME>` 的读写权；
- （仅场景 A）访问 GitHub 下载发布包或克隆仓库的网络权。

> **缺权限诚实告知红线**：若缺少上述任一权限，或当前宿主客户端属于 **D 级（如无本地 stdio MCP 配置文件的网页端/封闭桌面端，`install.mjs` 返回 `installed: false, installStatus: "guidance_only"`）**，**必须立即停止自动安装并诚实告知用户**，提供可复制的手动终端命令，或引导用户直接双击使用 100% 本地单文件离线网页版（发行包：`web/Make-It-Clear-Offline.html`；源码包：`npm run build:web:standalone` 后双击 `dist-standalone/Make-It-Clear-Offline.html`）。**绝不可将 `installed: false` 描述为“插件已经安装成功”**。

### 第 2 步：检测操作系统、架构与 Node.js 20+
运行以下检测命令：
- **macOS / Linux**：
  ```bash
  uname -sm && which node && node -v
  ```
- **Windows (PowerShell)**：
  ```powershell
  [System.Environment]::OSVersion.VersionString; where.exe node; node -v
  ```
要求：**Node.js >= v20.0.0**。若未安装或版本低于 20，转至本文第四节《无 Node.js 引导方案》，**停止继续安装**并引导用户先安装 Node.js 20+ LTS。

### 第 3 步：获取安装包并校验目录结构
- 场景 A：下载对应平台发布包与 `SHA256SUMS.txt` 到系统临时目录并解压（或克隆源码后运行 `npm ci && npm run build:mcp`）。
- 场景 B：解压用户提供的 ZIP 到系统临时目录。
- 确认 `install.mjs`、`uninstall.mjs`、`doctor.mjs`、`smoke.mjs` 存在。

### 第 4 步：执行 SHA-256 完整性校验
- 若有 `SHA256SUMS.txt`，先核对 ZIP 压缩包哈希：
  - macOS：`shasum -a 256 <zip-file>`
  - Linux：`sha256sum <zip-file>`
  - Windows (PowerShell)：`Get-FileHash <zip-file> -Algorithm SHA256`
- 核对运行包内部 `version.json` 的每个文件 SHA-256（`install.mjs` 也会在安装前自动强制校验，任何不匹配都会拒绝写入）。
- **哈希不匹配时立即中止并警告用户**，严禁继续安装。

### 第 5 步：只读探测本地 AI 客户端（严禁跳过）
```bash
node ./install.mjs --detect --json
```
读取 JSON 输出中的 `detectedClients`、`configuredClients`、`installedVersion` 与 `clients` 详情。

### 第 6 步：确认单一目标客户端（禁止默认批量全装）
- 根据用户当前使用的客户端或明确指示，确定**唯一一个**目标 `<client>`（如 `antigravity`、`deepseek`、`workbuddy`、`claude-desktop`、`cursor`、`claude-code`、`gemini-cli`、`generic`）。
- **硬性规定**：`install.mjs` 明确禁止省略 `--client` 或一次向多个客户端写入。若检测到多个客户端且用户未指定安装到哪一个，必须先向用户确认，不可擅自全装。

### 第 7 步：执行 Dry-Run 演练预览变更
```bash
node ./install.mjs --client <client> --dry-run --json
```
检查计划修改的配置文件路径、是否触发旧版升级提示（需要 `--upgrade`）、是否存在非 MIC 同名服务冲突。
- 若返回 `FOREIGN_SAME_NAME_SERVICE`（存在非 MIC 同名服务或无法确认归属的已有文件）、`INVALID_JSON`、`INVALID_YAML`、`UNSUPPORTED_YAML`（原配置文件含不支持的 YAML 锚点/流式语法/多文档流等）或任何未知错误码，**必须停止并向用户说明错误码、冲突详情与文件路径**，严禁强行覆盖、手工删除或清空用户原配置。

### 第 8 步：执行事务性安装（或 `--upgrade` 升级）
- 首次安装：
  ```bash
  node ./install.mjs --client <client> --json
  ```
- 已有旧版 MIC 路径需要迁移到稳定目录 `<MIC_HOME>/runtime/`：
  ```bash
  node ./install.mjs --client <client> --upgrade --json
  ```
确认返回 `"ok": true` 后，必须根据 `installStatus`、`installed`、`runtimeInstalled`、`clientConfigured` 与 `manualMergeRequired` 诚实汇报，严禁误报：
- `planned`（`--dry-run` 演练）：`installed: false, runtimeInstalled: false, clientConfigured: false` — 仅完成预演，未写入任何磁盘文件；
- `snippet_generated`（`--client generic`）：`installed: false, runtimeInstalled: true, clientConfigured: false, manualMergeRequired: true` — 已复制稳定运行时并导出标准 JSON 片段，但目标客户端尚未自动配置，仍需用户/AI 人工合并；
- `installed`（真实客户端正式安装）：`installed: true, runtimeInstalled: true, clientConfigured: true` — 已完成稳定运行时复制与目标客户端配置；
- `guidance_only`（D 级客户端如 `chatgpt-desktop`）：`installed: false, runtimeInstalled: false, clientConfigured: false` — 仅提供独立离线网页版引导，未触碰任何客户端配置；
- `failed`：`ok: false, installed: false` — 安装失败且已自动回滚。

并记录以下信息：
- 稳定目录 `<MIC_HOME>/runtime/dist/server.mjs`
- 配置备份路径（位于 `<MIC_HOME>/backups/`，权限 `0700`/`0600`）
- 清单文件 `<MIC_HOME>/manifest/install-manifest.json`
- **（升级迁移必查）** 检查 JSON 返回中的 `result.migration.warnings` 与 `result.migration.conflicts`：若 `conflicts` 非空，必须向用户原样汇报冲突数量、每项冲突的目标文件路径、冲突副本存放路径（`<MIC_HOME>/data/conflicts/`）以及恢复方式，绝不可只报“安装完成”。

### 第 9 步：运行 15 项统一诊断（`doctor.mjs`）
```bash
node ./doctor.mjs --client <client> --json
```
检查：
- `totalChecks === 15`
- `counts.FAIL === 0`
- 如出现 `WARN`（例如跨平台模拟或网络沙盒限制 loopback），如实向用户说明原因。

### 第 10 步：运行离线 MCP 烟雾自检（`smoke.mjs`）
```bash
node ./smoke.mjs --json
```
确认以下 7 项核心链路在隔离临时目录全部通过：MCP 启动、1200×800 测试图加载、点选/框选/画圈坐标 0 误差回传、中文批注保存读取、多轮版本隔离与重复提交去重、`127.0.0.1` 外部浏览器回传与跨站 403 拦截、重启后历史批注读取。

### 第 11 步：清理临时下载/解压目录（验证稳定目录独立性）
- 告知用户：所有运行文件已固化到 `<MIC_HOME>/runtime/`（macOS 为 `~/Library/Application Support/MakeItClear/runtime/`，Windows 为 `%LOCALAPPDATA%\MakeItClear\runtime\`，Linux 为 `~/.local/share/MakeItClear/runtime/`），临时下载的 ZIP 或解压文件夹可以安全删除。

### 第 12 步：提示用户重启或刷新目标 AI 客户端
- MCP 服务端配置变更通常需要重启或重载目标客户端（如 Antigravity 重载插件、WorkBuddy / Claude Desktop / Cursor 重启应用、DeepSeek Harness 重启服务）才会加载新的 `mic_open` / `mic_get` 工具。

### 第 13 步：诚实汇报安装结果与真机验证边界
向用户汇报以下结构化摘要（脱敏，不含任何 API Key 或敏感内容）：
1. 安装的目标客户端与能力级别（A / B / C / D）；
2. 稳定运行目录、修改的配置文件与自动备份位置；
3. `doctor.mjs` 15 项诊断结果摘要（明确区分 `PASS` / `WARN` / `FAIL` / `NOT TESTED`）；
4. **明确说明**：离线诊断仅验证安装完整性与协议链路，真实客户端侧栏或浏览器弹窗体验需用户在重启客户端后用一张测试图实测确认；
5. 提供下一步测试指令（例如：“重启客户端后对我说：打开 Make It Clear 示例图让我标注一下”）。

---

## 三、常见异常与安全处置

| 错误码 / 现象 | 原因 | AI 必须采取的正确做法 |
| --- | --- | --- |
| `FOREIGN_SAME_NAME_SERVICE` | 客户端配置中已有同名 `make-it-clear` / `mcp-make-it-clear` 不属于 MIC，或目标路径存在无法确认归属的已有文件（无安装清单/已手动修改） | 停止写入，保持原文件与原目录完整不动，告知用户文件路径与原因，请用户手动确认、备份移走或换用其他 `--snippet-out` 路径后再试 |
| `INVALID_JSON` / `INVALID_YAML` / `UNSUPPORTED_YAML` | 原配置文件含非法语法、JSONC 注释/尾逗号，或包含不支持的 YAML 锚点、流式数组/对象、多文档流等 | 停止写入，绝不重置或清空原配置，提示用户先修复或使用 `--client generic` 生成片段手动合并 |
| `UPGRADE_REQUIRED` | 检测到旧版 MIC 路径（如指向旧解压目录）或用户修改过的 MIC 片段 | 告知用户旧路径位置，征得同意后加 `--upgrade` 迁移到稳定目录 |
| `RUNTIME_CHECKSUM_MISMATCH` | 运行包文件损坏或被篡改 | 立即中止，提示用户重新下载官方发布包并重新校验 `SHA256SUMS.txt` |
| 其他未知错误码 / 安装中途异常 | 写入失败、权限中断或未列出的安全拦截错误 | `InstallTransaction` 已自动回滚所有配置改动；**未知错误绝不得触发强制覆盖**，如实向用户汇报错误码与日志路径 |

---

## 四、无 Node.js 20+ 检测引导方案与内置运行时可行性评估

### 1. 无 Node.js 20+ 时的用户引导方案
当第 2 步检测到未安装 Node.js 或主版本号 `< 20` 时，AI 应停止安装并提供对应平台的官方安装方式：
- **macOS**：
  - 官网 LTS 安装包：https://nodejs.org/
  - 或 Homebrew：`brew install node@22`
- **Windows**：
  - 官网 LTS 安装包（`.msi`）：https://nodejs.org/
  - 或 winget：`winget install OpenJS.NodeJS.LTS`
- **Linux (Ubuntu/Debian)**：
  - 官网或 NodeSource / nvm 安装 Node.js 20+ LTS。
- 安装完成后请用户重开终端或重启 AI 客户端，再重新执行本协议。

### 2. 内置运行时（Bundled Node.js Runtime / SEA）可行性评估
在 v0.6.0-beta.1 设计评审中，我们评估了“将 Node.js 运行时直接打包进安装包（如 Node Single Executable Application 或内嵌 `node` 二进制）”的方案，结论如下：

| 评估维度 | 外部 Node.js 20+（当前 v0.6.0-beta.1 方案） | 内置 Node.js 运行时 / SEA 独立二进制 |
| --- | --- | --- |
| 发布包体积 | 约 **0.5 MB – 1.5 MB**（纯 ESM + 单文件 HTML） | 约 **60 MB – 110 MB / 平台**（多平台合一包将超过 250 MB） |
| 开源可审计性 | 极高：全部脚本明文可读、零二进制黑盒 | 较低：用户难以直接审计二进制内嵌内容 |
| 系统签名与拦截 | 无需 macOS 公证（Notarization）或 Windows 代码签名证书，不触发 SmartScreen / Gatekeeper 拦截 | macOS 无付费 Apple 开发者公证会被 Gatekeeper 拦截；Windows 无 EV 签名常触发 Defender/SmartScreen 误报 |
| 目标用户覆盖 | AI 客户端（MCP 生态）绝大多数开发者与进阶用户已安装 Node.js 或可一键通过官网/winget/brew 安装 | 对零开发环境的纯非技术用户更友好 |
| 结论 | **v0.6.0-beta.1 采用外部 Node.js 20+ 方案**，确保轻量、透明、跨平台零误报；同时保留无本地 Node 用户的 **纯前端独立网页版** 零门槛入口 | **列为 v0.7+ 可选独立发行渠道**（仅在具备官方 macOS 公证与 Windows 代码签名流水线后评估提供） |
