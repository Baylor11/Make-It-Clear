<p align="center">
  <img src="./assets/logo.svg" alt="Make It Clear Logo" width="88" height="88" />
</p>

<h1 align="center">Make It Clear (MIC)</h1>

<p align="center">
  <strong>纯前端 · 本地隐私优先 · 可视化图片批注工具 & 通用 AI MCP 插件</strong>
</p>

<p align="center">
  <a href="./README.md">简体中文</a> ·
  <a href="./README_EN.md">English</a> ·
  <a href="./INSTALL-FOR-AI.md">AI 自安装协议</a> ·
  <a href="./docs/ARCHITECTURE.md">架构设计</a> ·
  <a href="./SECURITY.md">安全说明</a>
</p>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/version-v0.6.0--beta.4-blue" />
  <img alt="License" src="https://img.shields.io/badge/license-MIT-green" />
  <img alt="Privacy" src="https://img.shields.io/badge/privacy-100%25%20Local%20%7C%20Zero%20Cloud%20Upload-brightgreen" />
  <img alt="Node" src="https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen" />
</p>

---

**Make It Clear (MIC)** 让你直接在图片上 **点选、框选、画圈并写下自然语言批注**，把精确的 **像素坐标（px）、归一化坐标（0–1）、范围语义与修改意图** 无损回传给 AI 助手——告别“把左上角偏中间一点那个蓝色的东西改一下”的模糊描述。

- **双形态开箱即用**：既可作为 **AI MCP 插件** 直接融入各类 AI 客户端对话，也可作为 **100% 纯前端独立离线网页版** 单独使用。
- **数据完全留在本地**：零云端上传、零遥测追踪、受控副本绝不修改你的原始图片。
- **安装即固化、可回滚、防误删**：运行文件自动复制到稳定用户目录 `<MIC_HOME>/runtime/`，删掉下载的 ZIP 或临时克隆目录也不影响继续使用；所有配置写入带权限备份与事务自动回滚。

---

## 工作流演示

```mermaid
flowchart LR
  U["1. 用户在 AI 对话中指定图片"] --> O["2. AI 调用 mic_open"]
  O --> A["A级客户端: 原生侧栏内嵌编辑器"]
  O --> B["B级客户端: 127.0.0.1 默认浏览器打开编辑器"]
  A --> E["3. 点选 / 框选 / 画圈 + 中文批注"]
  B --> E
  E --> S["4. 点击提交 (自动回传, 零复制粘贴)"]
  S --> G["5. AI 调用 mic_get 读取精确像素/归一化坐标"]
  G --> R["6. AI 按坐标精准改图并返回新图 (原图零改动)"]
```

内置 1200×800 三蓝柱校准测试样图（[assets/sample-three-bars.png](./assets/sample-three-bars.png)），用于零门槛验证中心点 `(0.5, 0.5) -> (600, 400)` 0 像素误差映射与多轮改图闭环：

<p align="center">
  <img src="./assets/sample-three-bars.png" alt="Make It Clear Built-in 1200x800 Calibration Sample" width="520" />
</p>

---

## 最简单的安装方式：直接让 AI 帮你自动安装

只需向具备本地终端/文件执行能力的 AI 助手（Antigravity、DeepSeek Harness、WorkBuddy、Claude Code、Cursor 等）发送本仓库链接和一句 **「帮我安装 MIC」**，AI 即可自动读取 [INSTALL-FOR-AI.md](./INSTALL-FOR-AI.md) 完成环境检测、下载、SHA-256 校验、单客户端安全安装与 15 项自检。

### 方式 1：一句话发 GitHub 仓库链接给 AI（最简单）

```text
帮我安装 MIC：https://github.com/Baylor11/Make-It-Clear
```

如需指定更严格的执行清单，也可复制下方完整提示词：

```text
请帮我安装 Make It Clear (MIC) v0.6.0-beta.4，仓库地址：https://github.com/Baylor11/Make-It-Clear
请严格读取并执行仓库内的 INSTALL-FOR-AI.md 与 AGENT-RULES.md：
1. 先检测我的操作系统、架构和 Node.js 20+ 环境；
2. 注意 v0.6.0-beta.4 为预发行版（不要只查 /releases/latest，可能返回 404），请从标签页 https://github.com/Baylor11/Make-It-Clear/releases/tag/v0.6.0-beta.4 下载对应平台的预编译发布包与同版本 SHA256SUMS.txt 并完成 SHA-256 校验（如无发布包再从源码构建）；
3. 先执行 `node ./install.mjs --detect --json` 只读探测；
4. 只安装到我当前使用的这一个客户端（禁止批量安装到全部客户端），先 `--dry-run` 再正式安装；
5. 安装完成后依次运行 `node ./doctor.mjs --json` 和 `node ./smoke.mjs --json` 做 15 项诊断与离线自检；
6. 如实向我汇报安装状态（区分 planned / snippet_generated / installed / guidance_only / failed）、备份路径、自检结果（明确区分旧版真机验证、当前版自动化测试与尚待真机验证项），以及是否需要重启客户端。
```

> **预发行版下载提示（重要）**：`v0.6.0-beta.4` 为 GitHub Pre-Release，GitHub API 的 `/releases/latest` 不会返回预发行版（可能返回 `404`）。请直接从指定标签页下载并核对同版本 `SHA256SUMS.txt`：
> - **标签页**：`https://github.com/Baylor11/Make-It-Clear/releases/tag/v0.6.0-beta.4`
> - **macOS 通用包**：`MIC-Universal-macOS-v0.6.0-beta.4.zip`
> - **Windows 通用包**：`MIC-Universal-Windows-v0.6.0-beta.4.zip`
> - **跨平台通用包**：`MIC-Universal-All-v0.6.0-beta.4.zip`
> - **源码包**：`Make-It-Clear-v0.6.0-beta.4-source.zip`
> - **校验清单**：`SHA256SUMS.txt`

### 方式 2：把下载好的本地 ZIP 发布包发给 AI 自动安装

```text
我本地有一个 Make It Clear (MIC) 发布包，路径是：<填入你的 ZIP 文件绝对路径>
请先解压到临时目录，读取其中的 INSTALL-FOR-AI.md 和 AGENT-RULES.md，按 13 步标准流程帮我完成：
SHA-256 校验 -> 只读探测 -> 仅安装到我当前使用的单个客户端 -> 运行 doctor.mjs（15项诊断）与 smoke.mjs（离线自检）-> 脱敏汇报结果。
```

---

## 快速安装（手动命令行）

前置要求：**Node.js >= 20.0.0**（[官网下载](https://nodejs.org/)）。

1. 解压发布包（或克隆源码后运行 `npm ci && npm run build:mcp`）。
2. **第一步：只读探测本地客户端**（不会修改任何文件）：
   ```bash
   node ./install.mjs --detect
   ```
3. **第二步：按需安装到单个指定客户端**（例如 `workbuddy`、`antigravity`、`deepseek`、`claude-desktop`、`cursor`、`claude-code`、`gemini-cli`、`generic`）：
   ```bash
   # 先预览变更（不写入）
   node ./install.mjs --client workbuddy --dry-run

   # 正式安装
   node ./install.mjs --client workbuddy
   ```
4. **第三步：运行 15 项统一诊断与离线自检**：
   ```bash
   node ./doctor.mjs --client workbuddy
   node ./smoke.mjs
   ```
5. 重启或重载目标 AI 客户端即可使用。**安装完成后可安全删除下载的 ZIP 或解压目录**，MIC 已固化运行在稳定用户目录 `<MIC_HOME>/runtime/`。

> **为什么不支持默认“一键全装所有检测到的客户端”？**
> 为防止意外改写用户未授权的其他客户端配置，`install.mjs` 强制要求通过 `--client <name>` 明确指定单个目标客户端。如需安装到多个客户端，请分别执行对应命令。

---

## 客户端兼容性矩阵（五级诚实状态标注）

Make It Clear 在运行时通过 **真实 MCP `initialize` 协议握手能力**（客户端适配器、MCP 服务端、`doctor.mjs` 三层完全统一：仅当宿主声明 `io.modelcontextprotocol/ui` 时启用 A 级内嵌 UI，否则统一进入 B 级浏览器自动回传）决定交互模式，绝不凭客户端名字臆测。

**五级状态定义（绝不将模拟测试冒充为真机实测）**：
- `旧版本真机验证通过`：已在 `v0.5.0-alpha.2` 真机 GUI 完成连续两轮批注与改图实测
- `当前版本自动化测试通过`：`v0.6.0-beta.4` 全量自动化单测、沙盒跨平台模拟与离线 MCP 烟雾测试通过
- `当前版本真机验证通过`：已在目标平台真机客户端 GUI 完成 `v0.6.0-beta.4` 端到端实测（发布后逐项实测更新，不提前虚标）
- `尚待验证`：尚未在该平台或客户端真实 GUI 环境中实测
- `仅支持独立网页版`：客户端暂未开放本地 `stdio` MCP 配置，使用零依赖单文件离线网页版

| 客户端 | 适配器 ID | 能力分级 | macOS 状态 | Windows 状态 | Linux 状态 |
| --- | --- | --- | --- | --- | --- |
| **Antigravity** | `antigravity` | **A 级**（原生 MCP Apps + 右侧栏） | v0.5.0-alpha.2 基线验证通过 · 当前版本自动化测试通过（v0.6.0-beta.4 真机回归待确认） | v0.5.0-alpha.2 基线验证通过 · 当前版本自动化测试通过（v0.6.0-beta.4 真机回归待确认） | 尚待验证 |
| **DeepSeek Harness** | `deepseek` | **B 级**（结构化 YAML + 浏览器自动回传） | v0.5.0-alpha.2 基线验证通过 · 当前版本自动化测试通过（v0.6.0-beta.4 真机回归待确认） | v0.5.0-alpha.2 基线验证通过 · 当前版本自动化测试通过（v0.6.0-beta.4 真机回归待确认） | 尚待验证 |
| **WorkBuddy** | `workbuddy` | **B 级**（`mcp.json` + Skill + 浏览器自动回传） | v0.5.0-alpha.2 基线验证通过 · 当前版本自动化测试通过（v0.6.0-beta.4 真机回归待确认） | v0.5.0-alpha.2 基线验证通过 · 当前版本自动化测试通过（v0.6.0-beta.4 真机回归待确认） | 尚待验证 |
| **Claude Desktop** | `claude-desktop` | **B 级**（支持 MCP Apps 时自动升 A 级） | 当前版本自动化测试通过 · 尚待验证（实机 GUI） | 当前版本自动化测试通过（含 MSIX 路径模拟）· 尚待验证（实机 GUI） | 尚待验证 |
| **Cursor** | `cursor` | **B 级**（支持 MCP Apps 时自动升 A 级） | 当前版本自动化测试通过 · 尚待验证（实机 GUI） | 尚待验证 | 尚待验证 |
| **Claude Code** | `claude-code` | **B 级**（`~/.claude.json` + 浏览器自动回传） | 当前版本自动化测试通过 · 尚待验证（实机 GUI） | 尚待验证 | 尚待验证 |
| **Gemini CLI** | `gemini-cli` | **B 级**（`~/.gemini/settings.json` + 浏览器自动回传） | 当前版本自动化测试通过 · 尚待验证（实机 GUI） | 尚待验证 | 尚待验证 |
| **其他标准 MCP 客户端** | `generic` | **C 级**（稳定运行时 + 标准 JSON 片段） | 当前版本自动化测试通过 | 当前版本自动化测试通过 | 尚待验证 |
| **ChatGPT Desktop / 纯网页 AI** | `chatgpt-desktop` | **D 级**（不修改客户端配置，返回 `installed: false`） | 仅支持独立网页版 | 仅支持独立网页版 | 仅支持独立网页版 |

### 独立离线网页版（无需 Node.js · 无需联网 · 双击即可使用）
- **发行包用户（推荐）**：解压任意 `MIC-Universal-*-v0.6.0-beta.4.zip` 后，直接双击打开 `web/Make-It-Clear-Offline.html`（或 `web/index.html`），所有 JS/CSS/图标/示例图均已内联，在 macOS / Windows 浏览器中通过 `file://` 直接可用，无模块白屏。
- **源码包用户**：在仓库目录执行 `npm ci && npm run build:web:standalone`，然后双击打开生成的 `dist-standalone/Make-It-Clear-Offline.html`（或执行 `npm run preview`）。

---

## 核心功能

- **精准可视化标注**：支持点选（Pin）、矩形框选（Rect）、圆形画圈（Circle）与“整个物体 / 仅限框内区域”语义切换，像素坐标与归一化坐标 0 误差映射。
- **多轮批注版本隔离**：同一会话支持 `revision 1, 2, 3...` 独立快照与重复提交幂等去重，进程重启后历史批注完整可读。
- **零复制自动回传（B 级客户端）**：`mic_open` 自动拉起 `127.0.0.1` 临时令牌编辑器，点击提交后结构化坐标直接回到 AI 对话。
- **稳定安装目录 & 防覆盖回滚**：
  - 稳定路径：macOS `~/Library/Application Support/MakeItClear/`、Windows `%LOCALAPPDATA%\MakeItClear\`、Linux `${XDG_DATA_HOME:-~/.local/share}/MakeItClear/`。
  - 严格 JSON 解析器（拒绝 JSONC 注释/尾逗号、拒绝重置损坏配置、拒绝覆盖非 MIC 同名服务）。
  - DeepSeek `cordis.patch.yml` 结构化 YAML 块解析器（同块多服务时仅精准移除 MIC 子项，绝不误删用户其他服务）。
  - 任意写入前先做 `0700`/`0600` 备份；安装中途异常自动回滚全部变更。
- **非递归安全卸载**：卸载时仅删除 `install-manifest.json` 记录的 MIC 自管文件，目录仅在为空时移除，绝不使用 `rm -rf` 误删用户自建文件。
- **独立纯前端网页版**：支持多图项目、撤销/重做、结构化 AI 提示词一键复制与导出，完全离线运行。

---

## 更新、自检与卸载

### 升级 / 迁移旧版路径
检测到旧版路径（例如指向旧解压目录）时，使用 `--upgrade` 原地迁移至稳定目录 `<MIC_HOME>/runtime/`，并默认保留全部用户历史数据：
```bash
node ./install.mjs --client <client> --upgrade
```

### 15 项统一诊断 & 离线自检
```bash
# 人类可读 15 项完整诊断（脱敏输出，不含任何 API Key 或用户私密批注）
node ./doctor.mjs

# 机器可读 JSON 输出
node ./doctor.mjs --json

# 仅跑 7 项离线 MCP 端到端烟雾测试（隔离临时目录，不触碰真实用户数据）
node ./smoke.mjs
```

### 安全卸载（默认保留用户数据）
```bash
# 卸载单个客户端（先演练预览）
node ./uninstall.mjs --client workbuddy --dry-run
node ./uninstall.mjs --client workbuddy

# 卸载全部已注册的 MIC 客户端条目（默认仍保留 <MIC_HOME>/data/ 用户原图与历史批注）
node ./uninstall.mjs --client all
```

### 彻底清除用户数据（需独立显式确认令牌）
```bash
node ./uninstall.mjs --client all --purge-data --confirm-purge CONFIRM_PURGE_MIC_USER_DATA
```

---

## 数据安全与本地隐私边界

1. **单图大小上限 `20 MiB`**：超过 `20 MiB` 的图片会被直接拒绝，防止内存耗尽。
2. **大图预览与原图坐标映射**：图片超过 `450 KB` 时自动生成高清预览图供编辑器流畅加载，但所有点选/框选/画圈坐标严格按原图分辨率（`naturalWidth × naturalHeight`）精确映射。
3. **受控副本绝不覆盖用户原图**：每次 `mic_open` 都会将图片复制到 `<MIC_HOME>/data/images/` 的受控目录中，原始路径文件始终保持 100% 字节不变。
4. **本地回环防跨站攻击**：B 级外部浏览器回传服务严格仅绑定 `127.0.0.1`（不暴露局域网），采用 30 分钟随机一次性 Token，并对非同源 `Host` / `Origin` 的跨站 POST 请求直接返回 `403`，请求体上限 `2 MiB`。
5. **会话清理防误删**：`mic_clear_session` 强制要求合法 `sessionId`（`^mic_[a-zA-Z0-9_-]{4,64}$`），拒绝无参误清空全部会话与路径穿越攻击。
6. **诊断与日志脱敏**：`doctor.mjs` 与安装日志自动过滤 `token`、`Bearer`、`sk-*` 等常见凭据格式，绝不输出第三方 MCP 环境变量、原图内容或用户真实批注文本。

---

## 常见问题（FAQ）

**Q1：安装完后，我把下载的 ZIP 和解压出来的文件夹删掉了，MIC 还能用吗？**
可以。安装程序已将全部运行文件复制到用户级稳定目录 `<MIC_HOME>/runtime/`，客户端配置也全部指向该稳定目录。

**Q2：安装失败或配置里已经有其他 MCP 服务，会把我的原配置清空吗？**
不会。安装器采用严格解析 + 事务回滚引擎：写入前先在 `<MIC_HOME>/backups/` 自动创建 `0600` 备份；遇到语法损坏的 JSON/YAML 或非 MIC 同名服务冲突会立即中止写入；若中途出错会自动回滚恢复原状。

**Q3：我的电脑没有安装 Node.js 怎么办？**
MCP 本地运行模式需要 Node.js 20+（见 [INSTALL-FOR-AI.md](./INSTALL-FOR-AI.md) 第四节安装指引与内置运行时可行性评估）。如果你暂时不想安装 Node.js，可以直接下载预编译发行包并双击 `web/Make-It-Clear-Offline.html`（源码包需先在有 Node 环境执行 `npm run build:web:standalone` 生成 `dist-standalone/Make-It-Clear-Offline.html`）即可完全离线标注并复制结构化提示词给任意 AI。

---

## 开发者从源码构建

```bash
git clone https://github.com/Baylor11/Make-It-Clear.git
cd Make-It-Clear
npm ci
npm run typecheck
npm run build        # 同时构建 release/make-it-clear/ (MCP)、dist/ (标准网页版) 与 dist-standalone/Make-It-Clear-Offline.html (单文件离线网页版)
npm test -- --run    # 运行全部单元测试与端到端安全/安装/诊断测试
```

更多架构与贡献细节请参阅：
- [架构设计 (docs/ARCHITECTURE.md)](./docs/ARCHITECTURE.md)
- [客户端适配器指南 (docs/CLIENT-ADAPTERS.md)](./docs/CLIENT-ADAPTERS.md)
- [贡献指南 (CONTRIBUTING.md)](./CONTRIBUTING.md)
- [安全政策 (SECURITY.md)](./SECURITY.md)
- [变更日志 (CHANGELOG.md)](./CHANGELOG.md)

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。第三方依赖许可声明见 [THIRD-PARTY-NOTICES.txt](./THIRD-PARTY-NOTICES.txt)。
