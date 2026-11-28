# dsh-side-chat · 侧边对话

**读到长回答里不懂的一段，就在侧栏追问那一段，主对话保持原样。**

对话式 agent 一次给你一大段总结，你对着其中一句发问，它就把那段总结埋进更长的回答里。这个插件把这类「支线疑问」挪到右侧栏：主对话里那篇最初写好的文字一直在，侧栏里怎么追问都不会动它。

- `@local/dsh-side-chat` · 1.1.0
- 纯 ESM，无第三方依赖，无构建步骤
- 实测环境：DSH Desktop `0.2.2-rc.5`，Windows 11

## 怎么用（推荐路径）

1. 让 agent 写完一长段。**在回答里选中你看不懂的那一段**。
2. 点该条答复下方的 **「侧边追问」**（分叉图标）。
3. 右侧栏打开一条支线，输入框里已经预填好：

   ```text
   「你选中的那一段」
   
   ```

4. 光标在引用下面，补上你的问题，回车。

主栏的那段回答没有被动过。再遇到不懂的地方，重复 1–4：**同一条支线会一直复用**，所有追问按顺序留在这里。

## 另一条路

会话标题栏右侧的 **「侧边对话」**：不选文字也能用，打开（或回到）当前会话的这条支线。如果点它时正好选着一段文字，那段同样会被引用进去。

## 行为边界

- **支线是真实会话。** 用 `ctx.sessions.fork` 在当前会话的最后一个已完成轮次上分叉，所以支线天然知道主对话在讲什么，不用你再解释一遍。代价也在这里：支线继承分叉点之前的上下文，每轮都要为它付出 Token。
- **不会重复分叉。** 同一个会话只有一条侧边对话；已打开时按钮只是把它调出来，然后把新的引用追加进输入框。
- **引用是纯文本引用。** 插件把选中内容连同上下的「」/“”写进支线输入框，你看到的就是将要发出的内容；它不是只读的快照，想改就改。
- **空白会话没有轮次可分。** 这时点击会改为在同一目录新开一条会话（`ctx.sessions.create`），侧栏照常可用，只是没有继承上下文。
- **关掉标签页即释放。** 支线会话本身留在工作区列表里（它是一条真实分支），随时能从主栏再打开。
- **关掉插件后**：不再分叉、不再显示入口；已经分叉出去的会话还在。

## 它是怎么接进去的

| DSH 扩展点 | 用来做什么 |
| --- | --- |
| `conversation.chat.assistant-actions` | 每条已完成答复下面的「侧边追问」 |
| `conversation.session.header.utilities` | 标题栏的「侧边对话」 |
| `ctx.sessions.fork` / `create` | 分叉（`increaseTitle: false`，不污染标题）或降级新建 |
| `ctx.sidebarRightTabs.register` | 声明标签页类型 `side-chat`，认领 `dsh-resource://sidechat/**` |
| `sidebar.right.pane.tab` + 自有子座 `side-chat.host` | 标签页正文：`SessionProvider` 指向支线，子座里用 DSH 自己的 `conversation.content` 工厂画会话 |
| `ctx.resources.register` | `sidechat` 资源：标签页活着就 retain 支线，关掉就 release |
| `ctx.conversation.input.requestDraftInitialization` | 把引用预填进**支线**的输入框（不碰主栏那个） |

地址即身份：

```text
dsh-resource://sidechat/session/<支线会话 id>?parent=<来的会话 id>
```

同一条支线反复打开会命中同一地址，所以右侧栏不会堆出第二条。

> 为什么正文要多一层自己的子座 `side-chat.host`：`renderFactorySlot` 画哪个会话，取的是**渲染作用域**里的绑定。把工厂放在 `SessionProvider` 里的独立座席上，它拿到的是支线的绑定；直接放在标签页正文里，拿到的是右栏当前那个会话（主对话）。子座键名归本插件所有，也不会和别的插件声明的座席撞名。

## 安装

```text
DSH Desktop → 左侧栏「插件」→ 右上角「添加插件」→ 填本目录绝对路径
D:\GitHub\dsh-plugins\dsh-side-chat
```

安装后点「立即启用」，然后刷新页面（客户端模块是新的一份代码，刷新后才会加载）。

命令行：

```powershell
dsh plugin --profile <profile> add "link:D:\GitHub\dsh-plugins\dsh-side-chat"
```

## 权限与隐私

- 不联网、不写文件、不读会话日志。
- 外部动作只有两个，都由 DSH 自己在 Host 上完成：`ctx.sessions.fork`（分叉）与 `ctx.sessions.create`（空会话降级）。
- 不收集遥测。

## 卸载

插件页关掉开关或卸载即可。已分叉的会话留在工作区里，不会被删除。

## License

MIT
