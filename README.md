<div align="center">
  <img src="build/icon.png" width="96" alt="Markdown TodoList 图标">
  <h1>Markdown TodoList</h1>
  <p>一个支持本地 Markdown 与私有多端同步的个人待办应用。</p>
  <p>
    <strong>简体中文</strong> |
    <a href="README.en.md">English</a>
  </p>
  <p>
    <a href="https://github.com/AXing567/MarkdownTodoList/releases/latest"><img src="https://img.shields.io/github/v/release/AXing567/MarkdownTodoList?label=release" alt="最新版本"></a>
    <img src="https://img.shields.io/badge/Windows-portable-2563eb" alt="Windows 便携版">
    <img src="https://img.shields.io/badge/Android-7.0%2B-15803d" alt="Android 7.0 及以上">
    <img src="https://img.shields.io/badge/TypeScript-6-3178c6" alt="TypeScript 6">
  </p>
</div>

![Markdown TodoList 桌面界面](docs/images/desktop-overview.png)

Markdown TodoList 既可以把本地 Markdown 文件作为数据源，也可以连接你自己部署的私有同步服务，在 Windows 与 Android 之间同步待办、提醒和复盘记录。它面向个人长期使用，不依赖公共账号体系。

## 下载与使用

前往 [GitHub Releases](https://github.com/AXing567/MarkdownTodoList/releases/latest) 下载最新版本。

当前稳定版本：**v0.9.0**。

| 平台 | 文件 | 使用方式 |
| --- | --- | --- |
| Windows | `Markdown TodoList <version>.exe` | 免安装便携版，下载后直接运行；实际文件名以 Release 为准 |
| Android | `MarkdownTodoList-android-release-<version>.apk` | Android 7.0 及以上；安装时可能需要允许“未知来源应用” |
| 私有同步服务 | `MarkdownTodoList-server-vps-<version>-<build>.tar.gz` | 可选，适合需要 Windows 与 Android 同步的用户 |

> `v0.8.3` 的 Windows 便携版仍未签名，Android 仍是 debug APK。从 `v0.8.4` 起项目支持免费的本地签名流程：Windows 使用当前用户信任的自签名证书，Android 使用永久 release keystore。Windows 自签名不会获得公共 SmartScreen 信誉，GitHub 侧载 APK 也仍可能要求允许“未知来源”。

> **v0.9.0 更新：** 新增 Codex 项目协作。只有明确绑定项目并手动授权的待办才会进入本机 Codex 队列，每项任务使用独立 Git worktree 和 `codex/todo-*` 分支执行，完成后停在待核验状态，支持逐行 Diff 批注和退回反馈。项目、队列、执行记录、代码核验与反馈全部保存在 Windows 本机，不进入 Markdown、同步快照或服务端备份。同一版本提供 Codex 个人插件，可在对话内直接查询、新增、编辑和完成待办。该功能需要同步协议 10，使用私有同步服务时请同步升级服务端。

> **v0.8.6 更新：** 周期待办不再要求人工选择完整日期。按天会从当前时刻计算下一次截止，按周可选一个或多个星期，按月可设置每月第几号；月末 29/30/31 会自动取当月最后一天，并在后续月份恢复原日期。截止时间与系统提醒开关相互独立，未完成的周期待办会继续提醒但不会新增重复待办。

## 主要功能

### 待办管理

- P0、P1、P2 三级优先级与独立列表
- 子待办、完成状态、隐藏或显示已完成项
- 一键折叠全部子待办，也可以单独展开某个子待办组
- 拖动排序、跨优先级移动、移动到当前分组顶端
- 编辑、快速删除、撤销与 `Ctrl+F` 搜索
- 创建日期、完成时间、截止日期与日期范围筛选
- 按天、按星期或按月日期自动计算周期截止时间
- 侧边栏列表支持右键重命名，列表 ID 与本地 Markdown 路径保持不变
- Windows 支持可拖动、可调透明度的置顶悬浮专注队列
- 桌面端 P0、P1、P2 列表独立滚动，编辑表单完整展开
- 本地列表支持导入、导出和直接管理 Markdown 文件

### 周期与提醒

- 按日、周、月重复，可设置重复间隔
- 每周可同时选择多个星期，例如每周三、周五
- 一个周期系列始终只保留最近的一条未完成事项，逾期时不会继续生成后续事项
- 完成后推进到最近的有效日期，不会回填长期未使用期间错过的周期
- 支持停止系列、删除并跳过本次日期；删除本次后会自动准备下一次，并保留历史完成记录
- 可为截止日期设置精确截止时间，显示当天剩余/逾期小时，并在截止时提醒
- Android 使用系统通知；完成、删除或关闭提醒后会取消对应通知

### 复盘

- **数据复盘**：按日期聚合全部 TodoList，统计完成、新增、到期、逾期、主/子待办和优先级分布
- 数据复盘先预览、后保存；同一天再次保存会更新原记录
- **AI 复盘**：按单个 TodoList 和日期范围生成建议，支持自定义提示词与历史记录
- 数据复盘与 AI 复盘相互独立，AI 不是基础统计功能的前置条件

### Codex 项目协作

- 只有明确绑定项目并手动授权的待办才会进入本机 Codex 队列，普通待办默认不可见
- Windows 客户端可直接点击“运行下一项”；首次只需为项目选择一次本机 Git 仓库
- 项目、队列、执行记录、代码核验与反馈全部保存在 Windows 本机，不要求 VPS 支持 Codex 协议，断网也能运行
- 每项任务自动使用独立 Git worktree 和 `codex/todo-*` 分支，不改动正在使用的主工作区
- Codex 每次只处理一项，使用本地租约与版本校验避免重复执行，并停在待核验状态
- 自检结果、分支、提交、改动文件和检查摘要只进入本机“待核验”状态
- 待核验页可直接查看本机 Git Diff，并按代码行添加、删除多条批注
- 退回时会汇总总体反馈与全部代码批注；下一次运行自动继续处理上一轮反馈
- 用户批准时先安全合并代码，再通过普通待办同步链路完成原待办；退回则保留任务分支和独立工作区
- Android 继续管理普通待办，不承载本机 Codex 队列；stdio MCP 与 `$todo-work-next` 仅作为旧版高级兼容入口
- 配置与安全边界见 [Codex 项目任务文档](docs/codex-workflow.md)

### Codex 个人插件

- 可在 Codex 对话中打开内嵌的“待办 / 复盘 / Codex”面板，也可以直接让 Codex 搜索、新增、编辑、移动或完成待办
- 插件覆盖子待办、优先级、排序、截止时间、当天提醒、周期规则、规则复盘、AI 复盘记录、同步诊断、备份和本机 Codex 队列
- 数据仍由正在运行的 Windows 客户端统一读写；客户端可最小化，插件不需要 VPS，也不会直接读取 Markdown、凭据、备份文件或 `codex-runner.json`
- 删除列表、删除待办、恢复备份、停止运行和核验操作会保留明确确认边界；系统通知、悬浮窗和设置页仍在客户端中完成
- 本地开发安装与故障排查见 [Codex 项目任务文档](docs/codex-workflow.md#personal-codex-plugin)

### 同步与恢复

- Windows 与 Android 连接同一个自托管同步服务
- WebSocket 近实时更新，断线后自动重连
- 离线操作队列与幂等操作 ID，降低弱网重试造成重复待办的风险
- 本地 `latest` / `previous` 双镜像，使用 SHA-256 校验并保留待同步操作
- 服务端自动创建每日、写入前和恢复前备份，并支持下载与恢复

## 两种数据模式

| | 本地 Markdown 模式 | 私有同步模式 |
| --- | --- | --- |
| 权威数据源 | 本地 `.md` 文件 | 自托管同步服务 |
| 适合场景 | 单机使用、直接编辑 Markdown | Windows 与 Android 多端使用 |
| Markdown | 实时读写，支持托管文件和外部文件 | 用于导入、导出和同步到本地文件 |
| 离线保护 | 原始 Markdown 文件 | 本地镜像 + 待处理操作队列 |
| 服务器 | 不需要 | 需要自行部署 |

本地模式与同步模式可以同时存在于客户端列表中。同步模式不会把服务器数据悄悄改写进任意本地 Markdown 文件。

## Android 与系统提醒

<p align="center">
  <img src="docs/images/mobile-reminders.png" width="340" alt="Markdown TodoList Android 周期提醒界面">
</p>

Android 是当前完整的系统通知平台。提醒由手机本地调度，VPS 不负责推送通知。桌面端可以编辑和同步提醒规则，但关闭应用后不会发送 Windows 系统通知。

目前不提供公开 PWA 页面；移动端请使用 Release 中的 Android APK。

## 私有同步服务

同步服务是可选组件。不使用多端同步时，只安装 Windows 便携版即可。

部署后，在客户端设置中填写：

- 通过 HTTPS 暴露的服务地址
- 你自己生成的随机访问密钥

反向代理需要支持 WebSocket，并允许超过 60 秒的空闲连接。完整的环境变量、备份策略、API 和部署说明见 [同步服务文档](docs/sync-server.md)。README 不提供或使用任何公共演示服务器。

## 数据与隐私

- 本地模式的数据保存在你选择或由应用托管的 Markdown 文件中。
- 未授权的普通待办不会通过 Codex MCP 工具返回。
- Codex 项目、队列、核验记录、仓库绝对路径、独立工作区和完整执行日志只保存在 Windows 本机，不进入 Markdown、同步快照或 VPS 备份。
- 同步模式的数据保存在你的私有服务器中，客户端保留不含凭据的恢复镜像。
- 本地镜像不会保存服务器访问密钥、AI API Key、密码或令牌。
- AI API Key 只保存在当前设备的客户端环境中，不会写入复盘记录或同步快照。
- 服务端备份应和主数据文件一起纳入你自己的 VPS 备份策略。

## 开发运行

需要 Node.js 和 npm。

```bash
npm install
npm run dev
```

开发模式会启动 Electron 窗口，渲染进程使用 `http://127.0.0.1:43157`。

### 质量检查

```bash
npm run lint
npm run typecheck
npm test
npm run build
npm run verify:sync-server
```

`verify:sync-server` 使用临时端口、临时数据目录和测试密钥，不会读取配置中的生产服务器或真实数据。

### 构建产物

```bash
# Windows 未压缩目录
npm run package

# Windows 便携版，输出到 release/
npm run dist

# 一次性创建仓库外签名保险库
npm run signing:setup

# 一次性确认 Windows 当前用户信任
npm run signing:trust-windows

# 已签名 Windows 便携版
npm run dist:signed

# Android debug APK
npm run build:pwa
npm run android:sync
npm run android:build

# 已签名 Android release APK
npm run android:dist:signed

# 同时验证两个正式签名产物
npm run signing:verify

# PWA 静态文件和同步服务
npm run build:pwa

# Codex 个人插件，同时同步到 %USERPROFILE%\plugins\markdown-todolist
npm run plugin:build
```

同步服务的编译入口是 `out/server/server/index.js`，前端静态文件输出到 `out/renderer/`。

签名构建还需要 PowerShell 7（`pwsh.exe`）、Java/`keytool`，以及包含 `apksigner` 的 Android SDK Build Tools。

签名保险库默认位于 `%USERPROFILE%\Documents\MarkdownTodoList-signing`，私钥和 DPAPI 密码文件不会进入 Git。Windows 根信任命令会显示一次系统证书警告，只应确认脚本打印的 SHA-256 指纹。首次从旧的 debug APK 切换到 release 签名时，需要先确认云端同步和本地镜像完整，再卸载旧版并安装一次；之后只要保留同一份 keystore 就能正常覆盖升级。恢复密码只应在私人终端运行 `npm run signing:show-recovery -- -AcknowledgeSecretOutput`，随后保存到密码管理器。

## 技术栈

- Electron、React、Vite、TypeScript
- Capacitor、Android Local Notifications
- Node.js、WebSocket、Model Context Protocol
- Markdown 与 JSON 文件持久化
