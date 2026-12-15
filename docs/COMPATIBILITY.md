# 兼容性

本仓库插件围绕 **DeepSeek Harness Desktop 0.2.2** 开发：2026-11-07 的首次全链路验证在 `0.2.2-rc.1` 上完成，之后的插件与增量在 `0.2.2-rc.5` 上验证。DSH 仍处于快速迭代期，插件用到的服务、插槽与浏览器模块系统在不同版本间可能变化，因此升级 DSH 后建议重新跑一遍验证。

`dsh-selective-memory` 0.2.0 面向 DSH **0.3.0-rc.2** 开发并实测，与上面两个基于 0.2.2 API 的插件分开记录。

## 验证矩阵

下表对应当前仓库里的 3 个插件与它们的当前版本；每一项的详细记录见 [VERIFICATION.md](VERIFICATION.md)。

| 插件 | 版本 | 类型 | 实测 DSH | 结论 |
| --- | --- | --- | --- | --- |
| `dsh-completion-notify` | 2.0.0 | Host + 浏览器 | `0.2.2-rc.5` | ✅ 重写：29 个纯函数测试 + 15 个 Host 接线测试全绿；隔离 profile 的安装 / 组合 / 客户端 bundle 通过；Windows 通知通道实测（常驻助手单条 8–10 ms，空闲 3 分钟退出） |
| `dsh-sticky-wall` | 3.0.0 | 纯浏览器 | `0.2.2-rc.5` | ✅ 3.0.0 只做便签：隔离实例 E2E 69 项断言（含完成生命周期、编辑对话框与遮罩守卫、删除撤销跨面板 / 合并 / Ctrl+Z、吸顶工具条、草稿跨面板、跨窗口合并、深色卡对比度、旧书签键不动、浅/深色截图）全绿 |
| `dsh-selective-memory` | 0.2.0 | Host + 浏览器 | `0.3.0-rc.2` | ✅ 59 项自动测试全绿（含 3 项客户端注册 / 字典 / 主题令牌检查）；真实界面验证侧栏入口、四页签、审批 / 拒绝 / 置顶 / 争议 / 删除 / 搜索 / 新建空间 / 巩固、中英与浅深色 |

- 验证方式：在**隔离的临时 `DSH_HOME` + 临时 profile** 中，用 DSH 自带运行时（`resources/runtime/cli/bin/dsh.cmd`）逐个安装插件，检查依赖安装、组合包选择、`--dump-config` 组合结果、Host 半加载、Web 服务启动以及各插件 client bundle 是否由 `/plugins` 路由提供；需要界面的功能再用无头 Chrome / Edge 通过 CDP 断言真实 DOM。
- `dsh-completion-notify` **2.0.0 是按「检测 / 判断 / 投递 / 偏好」四层重写**：一个 `session/event` 订阅 + 一个 `user-questions/request` 瀑布观察者、一个回环路由、一份宿主侧 `prefs.json`。它是本仓库里唯一直接调用操作系统的插件：Windows 上改为**常驻 PowerShell 助手**（WinRT toast 类型只加载一次，之后每条通知一行 JSON），实测单条从 1.0.0 的约 613 ms 降到 8–10 ms，助手空闲 3 分钟后退出；同时去掉了 1.0.0 里那段实测不必要的 `Add-Type`。系统通知的真实弹出、`Tag`/`Group` 替换、`ToastNotifier.Setting` 判定「用户关掉了 DSH 的通知」均在本机实测。隔离 profile 覆盖安装、组合、Host 加载与客户端 bundle；弹窗行为需要在有真实会话的桌面端观察（测试记录见 `VERIFICATION.md`）。
- `dsh-sticky-wall` 1.2.0 把便签墙从等高网格改成按最短列落位的瀑布流：在隔离 profile 中由无头 Edge 做交互与几何断言（列宽 / 14px 间距 / 同列紧贴 / 无重叠 / 墙高 / 缩放重排 / 新增与编辑时的重排），并与 1.1.0 的网格布局对照，记录见 `VERIFICATION.md` 的增量记录。1.3.x / 1.4.x 曾加入**会话书签**（选中文字收藏、按会话索引、跳回原文字、归档清理），这套能力已在 3.0.0 完整移除。
- `dsh-sticky-wall` **2.0.0 是重建**（已被 3.0.0 取代）：布局从 JS 瀑布流改成 CSS 多列（不再逐张量高、不写内联坐标）；新增 `shell.overlay` 悬浮记录框与 `sticky-wall.capture` 快捷键（走宿主 `shortcuts` 服务，可在设置里改键）；书签去掉精确文字定位与黄色定位框，改为「打开会话并滚到那一轮」；编辑改为复用顶部输入框。验证由 `.verify-sticky-wall/` 重写后的契约完成：隔离实例 + `link:` 安装 + 无头 Edge 经 CDP 跑 54 项断言（列契约在 1400/800/520 三个视口、快捷键记录框的开 / 取消 / 保存、整页增删改查与搜索、书签索引与撤销、控制台无错、浅深色截图）。**D 之前的一次性脚本与 1.4.4 的 45 项瀑布流断言不再适用**。
- `dsh-sticky-wall` **3.0.0 是减法重建**：移除会话书签与整个 `conversation.chat.text-interaction` 注册，选中文字回到 DSH 原生的「引用文本」；插件不再注入 `sessions` / `workspaces` / `uiWorkspace` / `uiConversation`。编辑改为与记录共用同一个对话框（点卡片即预填、原地保存）；新增「完成 / 恢复」生命周期，墙只显示未完成项；排序改为创建时间，编辑不再把旧便签顶到最前；每次提交先重读 localStorage 再按 id 合并写入（两个窗口不互相覆盖）；整页草稿留在内存、切面板不丢。验证由 `.verify-sticky-wall/` 重写：隔离实例 + `link:` 安装 + 无头 Edge 经 CDP 跑 **69 项断言**（列契约在 1400/800/520 三个视口、记录对话框的开 / 取消 / 保存、编辑对话框的保存 / 取消 / 遮罩守卫、置顶与搜索、跨架搜索提示、完成 / 恢复、删除撤销的跨面板 / 合并 / Ctrl+Z、吸顶工具条、草稿跨面板保留、外部窗口写入的合并、深色便签正文与时间对比度、旧书签键逐字节不变、控制台无错、浅/深色截图）。深色便签不再把纸色混进黑底，而是每色一块 OKLCH 定值的深色纸；黄 `#685400` 与橙 `#602C1C` 色相拉开约 58°，实测最低正文对比度 7.03:1、时间 4.88:1。
- `dsh-selective-memory` 在 `package.json` 声明 `engines.dsh: >=0.3.0-alpha.1 <0.4.0-0`；`dsh-completion-notify` 与 `dsh-sticky-wall` 没有声明 `engines.dsh` 版本门槛，因此安装前请**自行确认 DSH 版本**。

## 运行时环境

| 项目 | 值 |
| --- | --- |
| DSH 形态 | Desktop（Electron），profile `desktop` |
| DSH 版本 | `0.2.2-rc.1`（2026-11-07 全链路）、`0.2.2-rc.5`（2026-11-17 之后的插件与增量，Electron 44）、`0.3.0-rc.2`（`dsh-selective-memory` 0.2.0） |
| 内嵌 Node | `24.21.0` |
| 内嵌 pnpm | `11.28.5` |
| 操作系统 | Windows 11（x64） |
| 浏览器内核 | DSH Desktop 内嵌 Chromium（`rc.5` 为 Electron 44） |

## 插件依赖的 DSH 能力

各插件只使用 DSH 的公开 Service / 插槽。若未来版本重命名或改签名，对应插件需要适配。

| 插件 | 依赖的 DSH 能力 |
| --- | --- |
| `dsh-completion-notify` | `session/event` 会话事件（`turn/end`、`approval/asked`）、`user-questions/request` 观察、Host→浏览器循环路由、`settings.general.item` 插槽、`dsh-client-locale`；系统通知命令（Windows PowerShell / macOS `osascript` / Linux `notify-send`） |
| `dsh-sticky-wall` | 纯浏览器：`sidebar.panellist`、`main`、`shell.overlay` 插槽、`locale` 与可选的 `shortcuts` 客户端服务、`localStorage`、`--dsw-*` 主题 token；**不依赖** `sessions` / `workspaces` / `uiWorkspace` / `uiConversation` 或 `conversation.chat.text-interaction` |
| `dsh-selective-memory` | Host：`tools`、`commands`、`llm`（可选）与 `webServer`（回环管理 API）；`session/event`、`session/disposed`、`agent/pre-step`、`node:sqlite`。浏览器：`sidebar.panellist`、`main`、`shell.overlay`、`locale`、`--dsw-*` 主题 token，以及同源 fetch 到本机 Host 管理 API |

## 平台说明

- **Windows 11**：全部功能已在本机实测。
- **macOS / Linux**：代码里为系统通知准备了 `osascript` / `notify-send` 分支，但**没有在真实 macOS/Linux 上跑过**。DSH Desktop 本身的多平台行为也可能不同，使用前请自行验证。
- **外部浏览器（`dsh web`）**：插件只依赖 Web 平台，理论上可用；字体度量与渲染仍可能与内嵌 Chromium 有差异，未做实测。

## 插件市场索引兼容性

- 仓库根目录 `index.json` 使用 **Plugin market index format 1**，由 DSH 0.2.x 的 `@deepseek-ai/dsh-plugin-market-index` 校验。索引声明的每个版本都是 Git 来源：固定 40 位 commit + `path`（仓库子目录）。
- 该格式对应 DSH 的「自定义插件索引 / 发现」功能；需要 DSH 启用对应的实验性组合包，且能访问 GitHub。
- 索引中的版本号、发布时间等展示信息由仓库脚本生成；实际安装内容以固定 commit 的文件为准。

## 升级 DSH 之后

1. 先看本页与 [VERIFICATION.md](VERIFICATION.md) 是否已更新到新版本。
2. 在插件页确认各插件的行状态均为运行中；若有异常，打开详情看 Host 给出的原因。
3. 如果 DSH 更新了浏览器模块系统或插槽 API，需要按 [DEVELOPMENT.md](DEVELOPMENT.md) 升级插件代码，然后重新生成 `index.json` 并发布。
4. 升级后如遇崩溃或界面异常，先在插件页禁用可疑插件，再定位问题。
