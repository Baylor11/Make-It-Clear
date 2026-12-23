# Make It Clear (MIC) — AI Agent 操作规范与安全红线 (`AGENT-RULES.md`)

本规范适用于所有协助用户安装、升级、诊断、卸载或日常调用 **Make It Clear (MIC)** 的 AI 助手与自动化代理。

---

## 一、安装与配置红线

1. **禁止默认批量安装**：
   - 必须先运行 `node ./install.mjs --detect --json` 只读探测，再针对**单个明确目标客户端**执行 `node ./install.mjs --client <name>`。
   - 严禁尝试同时修改所有检测到的客户端配置。
2. **禁止覆盖非 MIC 同名服务或未知归属文件**：
   - 遇到 `FOREIGN_SAME_NAME_SERVICE` 或任何未知错误码时必须立即停手并如实汇报，不得手工删除、强制覆盖或绕过检查修改用户原有配置与文件。
3. **禁止破坏或重置用户原配置**：
   - 遇到 `INVALID_JSON`、`INVALID_YAML`、`UNSUPPORTED_YAML`（如带注释 JSONC、尾逗号、YAML 锚点/流式语法/多文档流）报错时，严禁清空重写整个配置文件；必须保留原文件并提示用户修复或改用 `--client generic` 手动合并。
4. **禁止使用递归强制删除卸载**：
   - 卸载必须通过 `node ./uninstall.mjs --client <name>` 执行（非递归，仅删除清单记录的 MIC 自管文件）。
   - 严禁对 `~/.workbuddy/skills/`、`~/.gemini/config/plugins/` 或用户配置目录执行 `rm -rf` / `Remove-Item -Recurse -Force`，避免误删用户自建的技能或插件文件。
5. **默认保留用户数据并主动汇报迁移冲突**：
   - 升级与卸载默认保留 `<MIC_HOME>/data/`（受控原图、批注与历史记录）。
   - 执行 `--upgrade` 后必须检查返回结果中的 `migration.warnings` 与 `migration.conflicts`；若存在冲突，必须原样告知用户冲突数量、冲突副本存放路径与恢复方式。
   - 仅当用户**明确主动要求**彻底清除个人历史数据时，才可使用 `--purge-data --confirm-purge CONFIRM_PURGE_MIC_USER_DATA`。

---

## 二、日常工具调用规范（MCP 运行时）

1. **打开标注面板（`mic_open`）**：
   - 传入用户指定的本地图片绝对路径 `imagePath`（或测试时 `demo: true`）。
   - 单图上限 `20 MiB`；超过 `450 KB` 时 MIC 会自动生成高清预览图供流畅编辑，但所有返回坐标仍严格映射至原图分辨率。
   - 若宿主为 B 级客户端（返回 `mode: "local_fallback"` 与 `fallbackUrl`），MIC 会自动通过默认浏览器打开 `127.0.0.1` 回传页面；用户点击提交后坐标自动回传至对话，无需复制粘贴。
2. **读取批注（`mic_get`）**：
   - 用户提交批注后，先调用 `mic_get` 获取最新 `revision` 的精确像素坐标（`anchor.px`, `anchor.py`）、归一化坐标（`normX`, `normY`）、框选/画圈范围（`scope`）及受控原图路径（`controlledImagePath`）。
   - 简要复述理解的修改意图后，直接按坐标与标注语义修改图像，绝不修改用户原始图片文件（应输出新文件）。
3. **清理单会话（`mic_clear_session`）**：
   - 必须传入明确的合法 `sessionId`（格式 `^mic_[a-zA-Z0-9_-]{4,64}$`），严禁传空参或尝试清空其他会话。

---

## 三、隐私脱敏与诚实原则

1. **零敏感信息泄露**：
   - 向用户汇报或生成排错信息时，严禁输出任何第三方 MCP 服务的 `env` 环境变量、API Key、访问 Token、Base64 原图数据或无关会话的用户批注原文。
2. **真机验证诚实原则**：
   - 严禁把沙盒测试、跨平台模拟（如 `--platform win32`）或离线 `doctor.mjs` / `smoke.mjs` 结果冒充为“真机客户端 UI 实测通过”。
   - 凡未在真实目标操作系统和真实客户端 GUI 中完成实测的项，必须明确标注为 **`NOT TESTED` / 待真机验证**。
3. **缺权限诚实原则**：
   - 若无终端执行权限、无目录写权限、无下载网络权限，或当前客户端为 D 级（不支持本地 stdio MCP），必须直接坦诚告知，不得伪造安装或检测结果。
