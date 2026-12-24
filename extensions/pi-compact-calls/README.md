# pi-compact-calls

把连续的内置工具调用（`read` / `bash` / `edit` / `write` / `find` / `grep` / `ls` / `codemode`）折叠成一个紧凑块。

一轮里连续的工具调用（中间没有可见正文）合成一块。折叠态最多 2 行 —— 块头 + 一条活动行：

```
 ⠋ 7 tool calls (4 read, 2 grep, 1 bash) · 3.2s · Ctrl+O to expand
 └ ⠋ bash: sleep 3 && echo one (3.0s)
```

这批调用**全部跑完**（块已封口、无调用在跑）后，活动行收掉，只剩块头那一行 —— 它是这一次批量调用在转录里的唯一痕迹：

```
 7 tool calls (4 read, 2 grep, 1 bash) · 3.2s · Ctrl+O to expand
```

块头只报「这批调用干了什么」（几个、哪些工具、纯工具耗时），**不报成败**：没有 `✓`/`✗`/`○` 图标，也没有 `M failed` 与失败错误末行 —— 成、败、中断在块头上一视同仁（活动行与工具行仍带结果状态，展开后每个调用各自的 `✓`/`✗` 也都在）。

（pi 还会在块前强制插一个空行，见「已知限制」。）

`Ctrl+O` 展开后逐个工具一行，每行下面带结果预览；非最后一个工具的预览行延续 `│` rail：

```
 4 tool calls (2 bash, 1 read, 1 edit) · 2.1s
 ├ ✓ bash: seq 1 200 (0.0s)
 │   … 195 earlier lines
 │   196
 │   …
 │   200
 ├ ✓ read: poem.txt:10-14 (0.0s)
 │   a patient eye the darkness had not fled.
 │   … 2 more lines
 ├ ✓ edit: poem.txt +2 −0 (0.0s)
 │     1 The Lantern by the Quiet Stream
 │   + 2 second line placeholder
 │   + 3 third line placeholder
 │     2 a vigil kept at the water's edge
 └ ✓ bash: for i in 1 2 3; do … (0.0s)
     1
     2
     3
```

原生渲染同样的三次调用要占约 24 行（每次：空行 / `$ cmd` / 空行 / 输出 / 空行 / `Took X.Xs` / 空行）。

## 行为

| 情况 | 渲染 |
|---|---|
| **一轮里连续**（中间没有可见正文）的工具调用 | 合成一块 —— 同一条消息里的并行批、跨多条消息的多步调用都算 |
| 块头（仅 ≥ 2 个调用） | `图标 N tool calls (类型分布) · 耗时 · Ctrl+O to expand`。类型分布只在块里混了 ≥ 2 种工具时出现；`Ctrl+O to expand` 只在折叠态出现 |
| 块封口后 | 活动行收掉，只留块头那一行（即上列的统计行）|
| 块头排版 | 宽度不够时按 提示 → 类型分布 → 耗时 的顺序丢弃，计数永远保留 |
| 块头图标 | 只表达「还在进行」：`⠋` 有调用在跑；`⠿`（muted，静态，不跑定时器）块还开着但没有调用在跑 = 模型正在生成下一个调用。**块封口后没有任何图标** —— 成功 / 有失败 / 有调用始终没执行在块头上一视同仁（这是 2026-09-22 的决定，成败信息只留在工具行与展开态） |
| 块头耗时 | 工具执行区间的**并集**（纯工具时间）：并行调用不重复计，消息之间模型生成的时间不计，在跑的调用计到当前时刻 |
| 工具行图标 | `○`（muted）queued：参数还在流式生成 / 排队中 / 最终没执行；`⠋` 执行中；`✓` / `✗` 已有结果 |
| 折叠态显示哪个调用 | **正在跑**的（多个取最新）> 最后一个调用。失败**不再**优先显示：那会让红色 `✗` + 错误末行钉在活动行上，直到块封口（2026-10-05 改）。所以失败只在「它恰好是最后一个调用」时露在活动行上，更早的靠 `Ctrl+O` 展开看 |
| 只有 1 个工具 | 不加块头，直接一行 `⠋ bash: sleep 25 && echo one (17.5s)` |
| 出现可见正文 / 新用户消息 / `agent_end` | 结束当前块，之后的工具调用另起一块 |
| 非内置工具 | 在它的位置断块：已执行的留在旧块，还在排队（queued）的内置调用移到新块，视觉顺序与 transcript 一致 |
| 折叠态 | 运行中：块头 + 1 条活动行（`└` rail）；块封口且无调用在跑：只剩块头 1 行 |
| 展开态（`Ctrl+O`） | 每个工具一行（带树杈）+ 结果预览，运行中也能看到流式输出。`bash` 取**末** 5 行（上方 `… N earlier lines`）；`read`/`grep`/`find`/`ls`/`write`/`codemode` 取前 5 行（下方 `… N more lines`）；`edit` 成功时渲染 diff（pi 原生 `renderDiff`，最多 20 行）而不是 `Successfully replaced…`；`codemode` 在输出上方列出脚本发起的嵌套工具调用（最多 5 条，上方 `… N earlier calls`），结果头（`Script completed / Wall time / Output:`）会被剥掉 |
| 工具行排版 | 按终端宽度：先保 rail + 图标 + 工具名 + 统计 + 耗时，剩余宽度给摘要，超出用 `…` 截断 —— 窄终端下耗时不会被截掉。失败行的错误末行与摘要分享剩余宽度（最多占一半，摘要短则更多；截断后不足 12 列就不显示） |
| 摘要内容 | `read` 带范围（`foo.ts:120-179` / 只有 offset 时 `:120+` / 只有 limit 时 `:1-50`）；`grep` 带 glob（`TODO in src [*.ts]`）；多行 `bash` 只显示首个非空行 + ` …`；`codemode` 显示脚本首个非空行（跳过 `// @options:` 指令行）+ ` …`；`edit` 追加 `+N −M`（按 `details.diff` 计数）；`write` / `codemode` 追加 `N lines`（参数流式生成时实时增长） |
| 失败行的错误末行 | 输出的最后一个非空行；bash 的 `Command exited with code N` 没有信息量，取它的上一行并追加 `(exit N)`，同时去掉 `/bin/bash: line 1: ` 前缀；无输出时只显示 `exit N` |
| 中断（Esc） | 没执行的调用不会显示 `✓`：pi 给出 `Operation aborted` 结果的显示 `✗`，没有任何结果的保持 `○`（只管工具行 —— 块头永远不带状态图标） |
| 恢复历史会话 / `/tree` / `/reload` / 压缩后重放 | **也折叠**：重放行没有实时事件，分组由**会话消息离线算出**（`format.ts` 的 `replayGroups`，规则与 live 一致），所以历史批次同样只留统计行（无耗时——存下来的转录没有执行计时），`Ctrl+O` 展开后照样看到每个工具与结果预览。分组在 `session_start` / `session_tree` / `session_compact` 重算 |
| thinking | **折进块**：pi 每条 assistant 消息渲染一个隐藏的 `Thinking...` 行，多步思考的轮次会堆成一串。只吸收「**同一条消息里，后面（中间隔着正文也算）跟着一个会被折叠的工具调用**」的那些 thinking run（`format.ts` 的 `foldThinking`），文本存在那个工具行上；**折叠态不计数**，`Ctrl+O` 展开后以 dim 斜体渲染在该工具行上方（前 5 行 + `… N more lines`）。尾部 run（后面没有工具调用，比如最终回答前的思考）与「后面只跟非内置工具」的 run 保留原生行；thinking 设为 visible（`app.thinking.toggle`）时完全不吸收 |

### 为什么跨消息合并、只在正文处断开

历史教训：第一版就是跨消息合并，但折叠态当时显示的是「最早的 3 个工具」，于是后来加入的工具渲染成 0 行、位置错位、活动被截断在计数里 —— 被当成 bug 报了回来。改成「一条 assistant 消息 = 一块」后合并不再发生，又不满足需求（要的是「一轮里连续的工具调用合为一条」）。

最终形态 = 跨消息合并 **+** 折叠态只显示「正在跑 / 最后一个调用」那一个：块变成一条随流程持续更新的活动行，当初「看不到当前在干什么」的根因消失。（块封口后活动行也收掉，只留块头那一行。2026-10-05 之前，无调用在跑时活动行优先显示「最近一次失败」，实测会让那条红 `✗` 钉住整轮——遂改回只跟最新调用。）

两个**不能**用来做断点的信号（若以后想改回去）：

- `message_end(assistant)` 在工具开始执行**之前**触发 → 会把同一批并行调用拆散；
- `message_start(tool_result)` 会插在批内工具执行之间 → 同样拆散并行批次。

## 实现要点

- **不 patch 其他任何 prototype**。分块靠「leader 行」：每组第一个工具行渲染整块，其他成员渲染 0 行。唯一例外是 thinking：pi 没有 per-message 钩子（`registerMessageRenderer` 只管 custom 消息；markdown transformer 只在 thinking 可见时跑），所以 `installThinkingFold()` 包裹了从包根导出的 `AssistantMessageComponent.prototype.updateContent`（详见下方「thinking 怎么折」）。
- 0 行必须配合 `renderShell: "self"`：默认 shell 下即使内容为空，`ToolExecutionComponent` 自带的 `Spacer(1)` 仍会留下一个空行。
- 工具渲染走 **`pi.registerToolRenderer()`**：内置工具（含 `codemode` 这个内置扩展）的**定义完全不动**（description / promptSnippet / promptGuidelines / constrainedSampling 与原生 execute 都还是 pi 自己那份），扩展只在 resolver 里给出 `{ renderShell: "self", renderCall, renderResult }`。因此 active set 也只是 `defaultTools` / `--tools` 的事，`-ls` 照样能关掉 `ls`（早先靠「重注册 + `defaultActive: false` + 转发 execute」模拟，已删）。resolver 只在**注册表里那份路径恰好是 `builtin:<name>`**（pi 内置定义的注册方式）时才接管，名字被别的扩展覆盖时 `next()` 让原 renderer 留任（MCP 工具即使叫 `read`，路径也是 `builtin:mcp`，不会被劫走）。（对照：pi-compact-ui 手写定义重注册，把描述退化成 `Built-in bash (rendering handled by compact-ui group)`，并丢掉 0.86.1 的 strict JSON-schema 采样。）
- pi 每帧全量重渲染整棵树、不做 dirty 跳过，所以 leader 会自动带上后加入的工具；重绘由 pi 自己的工具事件 + 我们的 spinner 定时器（100ms）驱动，定时器复用 `context.invalidate()`（内部已调 `ui.requestRender()`），因此**不需要通过 widget 去偷 TUI 实例**。
- 分块边界：`message_start(user)`（新的一轮 ⇒ 新块）、`tool_execution_start` 里非内置工具名（⇒ 在该处拆块）、出现可见正文（`text_*` 事件且对应块非空 ⇒ 断块）；`agent_end` 也封口。assistant 消息边界**不**断开。
- **重放分组**（`/reload`、`-c`、`/tree`、压缩后）：重放行没有任何 `tool_execution_*` 事件，所以分组不用事件推，而是把会话消息再折一遍——`ctx.sessionManager.buildContextEntries()` → `sessionEntryToContextMessages` → 纯函数 `replayGroups`（`tests/replay.test.ts`）得到「哪些 toolCallId 同块 + 转录顺序」，`renderCall` 按 id 挂组（幂等）。`session_start` / `session_tree` / `session_compact` 时 `regroupFromSession()` 重算它并清掉所有行的组。
- 折叠判定（`isFoldedCall`）对 live 与重放都成立：live 看 `entries[id].group`，重放看**离线分组表**（`replaySpec.has(id)`）——重建 chat 时消息组件先于工具行渲染，那一刻 `entries` 里还没有这个 id。
- 包裹体（`installThinkingFold`）是**接管式**的：新实例把 native 挂在包裹体上并替换掉上一个实例的包裹体。pi 在 `/reload` 时会新建扩展实例，若沿用「装过就 return」的守卫，之后的渲染会一直用**旧实例的闭包**（其 `entries`/分组表在 `session_shutdown` 里已被清空）⇒ 折叠判定永远拿不到分组，live 与重放的 thinking 都会重新冒出来。
- 重放历史在 `/reload` 下先建行、后分组：`regroupFromSession()` 算完分组后会 `refoldThinking()`（让已渲染的消息组件再跑一次 `updateContent`），否则那些 `Thinking...` 行会留下来。
- 挂组是**惰性 + 事件驱动**两条路：`renderCall` 里挂（重建时每行都会走一遍，顺序与转录一致），以及 `RowComponent.render()` 里兜底挂（`/reload` 是**先**建行后发 `session_start`，那时 spec 还没算好）—— 兜底挂上后调一次 `repaint()` 请 pi 再画一帧，让 leader 带上完整成员。
- **每个文本块只封口一次**（按 `contentIndex` 去重，`format.ts` 的 `shouldSealText`）。`text_start`/`text_delta`/`text_end` 携带的都是**累积**文本，所以「非空就封口」会反复触发。pi 对同一事件先调用扩展 handler、再由 interactive-mode 建工具行；较早事件建出的行可能已加入新组，若后来的 `text_end` 对同一文本块再封一次，就会把本消息的工具行关进单成员组，表现为几个调用各自独立一行。
- **晚到的可见正文与非内置工具**：封口按消息内容位置拆分已有组，而不只检查当前组。空文本块后面的 toolCall 若已建行入组，后续正文变为非空时只移动该正文之后且仍在排队的调用；较早文本块比后面的文本块晚到、或非内置工具在正文封口后才开始执行，也能拆开已关闭的旧组。纯规则由 `toolCallIdsAfterBoundary` / `partitionQueuedAfterBoundary` 单测覆盖。
- **入组时机**：`renderCall` 在参数还在流式生成时就会被调用，早于 `tool_execution_start`。用 `agent_start`/`agent_end` 记录 live 状态；live 期间 `renderCall` 见到新的 toolCallId 就立刻加入当前打开的块（没有则新建），所以不会先画成独立一行、执行开始后又塌成 0 行。`pending` / `startedAt` 仍然只由 `tool_execution_start` 设置。
- **中途自动压缩不结束 live 入组窗口**：`session_compact` 可发生在一个 agent run 的两轮工具调用之间，压缩后仍会继续生成下一条 assistant 消息且不会再发 `agent_start`。重建重放分组时只清当前组，不把 `live` 置为 false；否则下一条工具行先画成独立行，直到 `tool_execution_start` 才突然入组。
- **三态**：`pending` ⇒ running；`hasResult`（`tool_execution_end`，或非 partial 的 `renderResult` —— 重放行走这条）⇒ ok/failed；两者都没有 ⇒ queued（`○`）。
- 纯逻辑（时长格式化、摘要、折叠态选取、区间并集、diff 计数、预览头/尾选取、thinking 归属、块头与工具行的按宽度排版）都在 `format.ts`，不依赖 pi 运行时；`index.ts` 只管状态、事件和主题。宽度计算用 pi-tui 的 `visibleWidth` / `truncateToWidth`（字符串带 ANSI、可能有宽字符）。

### thinking 怎么折进块

背景：pi 的 `AssistantMessageComponent` 只在**单条消息内部**合并连续 thinking run，逐消息渲染一个隐藏的 `Thinking...` 行。多步轮次 = 一条消息一步，于是这些行在转录里堆成一串；而且它只要消息“有可见内容”（thinking 也算）就插一个 `Spacer(1)`，所以把 label 清空反而会变成一串空行（已试过，回滚了：`ec9efd3` → `e20b59e`）。

pi 没有 per-message 钩子：`registerMessageRenderer` 只对 `type: "custom"` 的消息生效，`registerMarkdownTransformer` 只在 thinking **可见**时参与渲染（`hideThinkingBlock` 下走的是 `Text(hiddenThinkingLabel)`）。唯一入手点是组件本身，所以：

1. `installThinkingFold()` 包裹包根导出的 `AssistantMessageComponent.prototype.updateContent`。包裹体只做一件事：把要被吸收的 thinking run 从交给原生实现的 message **副本**里去掉（`{...message, content}`，其余字段不变）。包裹体是**接管式**的：把被替换的 native 挂在自己的 `piCompactCallsNative` 上，后加载的实例（`/reload` 会新建实例）替换它而不是叠加——用「装过就 return」的守卫会让所有 `updateContent` 永远走旧实例的闭包，而旧实例的状态在 `session_shutdown` 里已被清空。
2. 哪些 run 能被吸收由 `format.ts` 的纯函数 `foldThinking(content, isFolded)` 决定，并被单测守住：
   - 一个 run 只要在**同一条消息里**后面（中间可以隔着正文）跟着一个会被折叠的工具调用就被吸收；正文留在原位；
   - 尾部 run（后面没有工具调用）留在原位；
   - 后面只跟非内置工具（subagent/MCP）的 run 也留在原位——它的文本该显示在那个原生行的上方，而不是被搬到后面的块里；
   - 判定「会被折叠」的 `isFoldedCall()` 两条来源：live 看 `entries[id].group`，重放看**会话离线分组表**（`replaySpec.has(id)`）。
3. 包裹体还有一个前置条件：`this.hideThinkingBlock === true`（read 不到则不吸收）。thinking 设成 visible 时那一行承载的是**全文**，吸进块里只剩 5 行预览反而是降级，而且那种模式下也没有“一堆相同单行标签”的问题。
3. 被吸收的文本按「归属给哪个 toolCallId」存到对应的 `ToolEntry.thinking`（`THINKING_TEXT_LIMIT=8000`，保留头部，行数另存），不另外维护状态。
4. 重建 chat 时消息组件先于工具行渲染，`/reload` 更是在会话分组算出来**之前**就把 chat 建好了：`regroupFromSession()` 算完分组后会 `refoldThinking()`（`WeakRef` 记录见过的消息组件），让那些组件再渲染一次，把 thinking 吸进块。

5. 展开态（`Ctrl+O`）在工具行**上方**渲染它：`thinkingText` 色 + 斜体（同 pi 原生 thinking 文本的配色）、`EXPANDED_RESULT_LINES` 行 + `… N more lines`、lead 与该行结果的预览一致（`│   ` / 四空格）。折叠态什么都不加。

幂等性：包裹体传给原生的是副本，原生会把它存为 `lastMessage`；之后的 `invalidate()` 拿副本重进包裹体，副本里已经没有 thinking，`foldThinking` 返回 `undefined`，原样交给原生 —— 归属过的文本不会被清空（只有真吸到东西时才写）。

## 测试

```bash
cd extensions/pi-compact-calls
node --test tests/*.test.ts
```

## 已知限制

- 重放的统计行**不显示耗时**（存下来的转录没有执行计时），其余与 live 一致。
- 重放分组由会话消息离线算出（`format.ts` 的 `replayGroups`）：只在「正文 / 新用户消息 / 非内置工具」处断开（与 live 同规则），不重建 live 当时的排队细节（反正都执行完了）。分组在 `session_start` / `session_tree` / `session_compact` 重算；`/reload` 是「先恢复 chat 再发 `session_start`」，所以那次的分组是事后补的（见「实现要点」）。
- 重放组记录自己的 `order`（转录里的 id 顺序）：行加入组的顺序并不保证（一次 repaint 可能先把最后一行弄成 leader），leader 必须按转录顺序定。
- 块上**点击**展开依赖该行的 result 已经存在（pi 的 `createResultRegion` 先判 `this.result`），所以第一个工具还在跑时点击无效；`Ctrl+O` 任何时候都好用。
- 非内置工具不参与分块。`registerToolRenderer` 对任意工具名都生效，技术上可以把 subagent / MCP 的行也接管过来，但那要把人家的 renderer 嵌进我们的块里渲染，本期没做；这些名字 `next()` 原样放行。`powershell` 同样不在名单里，于是它在自己的位置断块。`codemode` 是内置扩展（注册路径 `builtin:codemode`，`sourceInfo.source` 同样是 builtin），按 `builtin:<name>` 路径收纳进折叠名单，原生 renderer（脚本 + 嵌套调用列表）被替换成上面的紧凑行。
- 需要 **pi ≥ 1.0.1**（`pi.registerToolRenderer` 的引入版本）；仓库 `devDependencies` 已跟到 `^1.0.0`。
- 每个块前面都有一个 pi 强制的空行：`ToolExecutionComponent.render()` 在 `renderShell: "self"` 下硬编码 `lines.push("")`（仅内容非空时），扩展内去不掉；所以块与上面的正文/上一块之间总隔一个空行。
- **thinking 的吸收范围**：一条消息里，只要后面跟着一个会被折叠的工具调用，它前面的 thinking run 就被拿走——**中间隔着正文也算**（正文与块属于同一步）。保留原生 `Thinking...` 行的只有：尾部 run（后面没有工具调用，通常就是最终回答前的思考）与「后面只跟非内置工具（subagent/MCP）」的 run。live 与重放（含 `/reload`、`/tree`）行为一致。
- 流式阶段 thinking 行会先出现再被吸走：工具行是在消息更新之后的 renderCall 里建的，所以参数还在流式生成时可能先看到 `Thinking...`，最晚到 `message_end` 被吸收。
- thinking 在块里只显示前 `EXPANDED_RESULT_LINES` 行（+ `… N more lines`）；展开态不显示计数（块头不做 thinking 计数）。
- 包裹 `updateContent` 是内部 API 依赖：导出不存在、或包裹内部抛错时都回退到原生渲染（扩展照常工作，只是 thinking 不折）。pi 升级后要重跑一次实机验证。
- 单工具块没有块头，所以第一个调用的参数刚开始流式生成时是 1 行（`○ bash: …`），第二个调用出现后变成 2 行（块头 + 活动行）—— 这 1 → 2 的增长是设计使然，不是闪烁。
- 单工具块的工具行在执行完后就显示 `✓`（那个调用确实成功了）；块头**永远**不显示`✓`/`✗`/`○`（成败不在块头上表达）。
- 块头不报失败，折叠态的活动行也只跟最新调用 → **块内早期失败在折叠态没有任何文字痕迹**：只有它恰好是最后一个调用时活动行才带 `✗` + 错误末行，否则要 `Ctrl+O` 展开。唯一的残留提示是底色：pi 按 leader 行（= 块里第一个调用）的 `isError` 给整个块上 `toolErrorBg`/`toolSuccessBg`，扩展控制不了 —— 失败的恰好是第一个调用时整块泛红、否则整块泛绿，与块内其他调用无关。若想要回明确的失败信息，最小改法是在 `renderGroupBlock` 的封口分支重新传一个尾串（`format.ts` 的 `errorTail()` 与 `MIN_ERROR_TAIL_WIDTH` 都还在，工具行仍在用）。
- 常量（都在 `index.ts` 顶部，没有配置文件）：结果预览 `EXPANDED_RESULT_LINES = 5`、diff 预览 `EXPANDED_DIFF_LINES = 20`、结果保留 `RESULT_TEXT_LIMIT = 4000`（bash 留尾部，其他留头部，按整行裁；完整行数另存，所以 `… N` 行数是真实的）、diff 保留 `DIFF_TEXT_LIMIT = 8000`。摘要没有固定字符上限（`format.ts` 的 `SUMMARY_HARD_LIMIT = 240` 只是防御性上限，实际长度由终端宽度决定）。折叠态固定只显示 1 条活动行，没有对应常量。
- `Ctrl+O to expand` 是写死的文案，不跟随 `app.tools.expand` 的改键。
- 主题从 renderer 参数里取最新值（pi 没有主题切换事件），切换主题后需等一次重绘才刷新。
- 未实现 pi-compact-ui 的 `worked for Xs` 分隔线、compaction 行紧凑化、代码围栏面板美化 —— 这些要么需要额外 patch，要么与折叠无关。

## 验证记录（2026-11-09 第十二轮，收纳 codemode）

`codemode`（内置扩展，注册路径 `builtin:codemode`）原先不在折叠名单里 → 每个调用按非内置工具处理、在原位断块，还走它自己的大块 renderer。改动：`format.ts` 加 `summaryOf("codemode")`（脚本首个非空行，跳过 `// @options:` 指令行，多行加 ` …`）、`stripCodemodeHeader()`（剥掉 `Script completed / Wall time / Output:` 头）、`codemodeCallLine()`（嵌套工具调用一行一条，镜像原生 renderer 的图标与耗时）；`index.ts` 把名单扩为 `FOLDED_TOOLS`（含 `codemode`，`ownsTool` 的 `builtin:<name>` 规则无需改）、`codemode` 工具行带 `N lines` 统计、展开态在输出上方列出最近 5 条嵌套调用（`… N earlier calls`）。

验证：本扩展单测 `node --test tests/*.test.ts` 45 项全过；`npm run typecheck` 只剩 pi-execution-time(5) + pi-shots(2) 既有报错。未做 tmux 抓屏：界面由用户 `/reload` 自行确认。

## 验证记录（2026-10-05 第十一轮，活动行不再优先显示失败）

现象（用户实机报的）：`@extensions/pi-compact-calls/ bash tool 失败的红 ✗ 好像不会消失`。从 `~/.pi/agent/sessions/--home-sjet-repo-pi-setup--/2026-10-05T09-16-49-234Z_*.jsonl` 里复现到触发场景：那一轮第一步两条并行 bash，其中 `ls …/pi-compact-calls/src` 因目录不存在 exit 2，之后 29 次调用全部成功；于是从第 2 步到第 30 步（中间出现正文之前）只要模型在生成、没有调用在跑，折叠块的活动行就一直是那条最早的 `✗` + 错误末行。

用户决定：**活动行只跟最新调用**。改动：`format.ts` 的 `pickCollapsedTool` 删掉「最近失败优先」那一趟循环（两条循环并在一条：倒着找第一个 `pending`，否则取最后一个），注释与 `index.ts` 顶部文档同步；`tests/format.test.ts` 的用例改名为 `newest running > last call`，加了「旧失败不让位」与「失败恰是最后一个调用时仍显示」两条断言。

验证：本扩展单测 `node --test tests/*.test.ts` 42 项全过；`npm run typecheck` 只剩 pi-execution-time(5) + pi-shots(2) 既有报错。本轮是纯选取逻辑改动，未做 tmux 抓屏：界面的活动行切回最新调用由用户 `/reload` 自行确认。

## 验证记录（2026-10-05 第十轮，改用 `registerToolRenderer`，pi 1.0.3）

pi 1.0.1 新增 `pi.registerToolRenderer((toolName, next) => renderers)`（对未注册的工具、MCP、重放行同样生效），把「重注册 7 个内置工具以换渲染器」那套脏手脚换掉：删除 `pi.registerTool` 循环、`nativeTools(cwd)` 缓存、`execute` 转发、`defaultActive: false`，以及 7 个 `createXTool` 导入；新增 `renderersFor(name)` 工厂 + 一个 resolver。resolver 只在 `pi.getAllTools()` 里那份定义的 `sourceInfo.path` 恰好是 `builtin:<name>` 时接管（不能用 `sourceInfo.source === "builtin"`：内置 mcp 扩展注册的 MCP 工具来源也是 builtin），`getAllTools()` 不可用（注册表未就绪）或该名字根本没注册（`--tools` 排除、历史重放）时也按内置处理 —— 与改造前行为一致；被别的扩展覆盖的名字 `next()` 放行。

核对过 pi 1.0.3 的三条建行路径都走 resolver（`interactive-mode.js` 的流式 / `tool_execution_start` / 重放，以及 `agent-session.js` 的 HTML 导出），所以分组、leader/0 行、重放、thinking 折叠一行未改。

`devDependencies` 的 4 个 `@earendil-works/*` 从 `^0.85.0` 升到 `^1.0.0`：仓库本地原先装的是 0.85.0 类型，没有这个 API，`npm run typecheck` 会报 5 个「没有 `registerToolRenderer` / `ToolRenderers`」的错。升级前先在临时 tsconfig 里把类型指向 1.0.3 实测过：全仓报错数与升级前完全一致（pi-execution-time 5 + pi-shots 2 个既有报错），零新增。

验证：本扩展单测 `node --test tests/*.test.ts` 42 项全过（纯逻辑未动）；`npm run typecheck` 只剩那 7 个既有报错；`npm test`（wakatime / cache-graph / wordle / note / recap / footer）全过，`better-sqlite3` 重装后可加载。本轮是渲染器挂载方式的改动，未做 tmux 抓屏：分组行为由「逻辑一行未改 + 单测」守住，界面由用户 `/reload` 确认。

## 验证记录（2026-09-22 第九轮，块头去掉成败状态）

用户定的规则：块头的 tool call 总结不再区分成功 / 失败 / 中断，**只保留「还在进行」的 progress indicator**。改动：`HeaderState` 从 `running | idle | ok | failed | incomplete` 收敛为 `running | idle | settled`（成败判定整段删掉），`HeaderParts` 去掉 `failed` 与 `errorTail`，封口头不再带图标与颜色区分（统一 muted），`collapsedErrorTail()` 删除；工具行与展开态一行未动。

单测 `node --test tests/*.test.ts` 39 项全过（重写 `headerState` / `composeHeader` 用例：新增「封口头不含 `✓`/`✗`/`○`/`failed`/`—`」与「running/idle 保留 `⠋`/`⠿`」；因少了 ` · 1 failed` 那 11 列，提示的进位点前移，宽度用例如实更新）；本扩展 typecheck 0 报错（仓库里 pi-execution-time / pi-shots 的 7 个既有报错与本次无关，未动）。

本轮是纯排版改动，未做 tmux 抓屏：宽度守恒与降级顺序由单测守住，界面在真实会话里由用户 `/reload` 自行确认。

## 验证记录（2026-09-21 第一轮，pi 0.86.1）

> 历史记录：其中的 3 行折叠样式（`… N more calls` 行）已被下方第二轮的 2 行样式取代，分块行为的结论仍然有效。

tmux 实机跑 `pi -ne -e extensions/pi-compact-calls/index.ts`：

- 一条消息内并行 4 次 bash → 单块 5 行（块头 + 4 行，全部显示）✓（旧版行为，现折叠态只留最新 1 行）
- 3 步各占一条消息、中间无可见正文 → **合成为一块**（`✓ 3 tool calls · 1.8s` + 正在跑/最新一行 + `2 more calls`）✓
- 中间插入可见正文 → 断成两块（`echo K1` / 正文 / `echo K2`）✓
- 并行批里有一个 `sleep 20` 且不是最后一个 → 运行中显示仍在跑的那一个；全部完成后回落到最后一个 ✓
- 一条消息内并行 5 次 bash → 运行中 `⠋ 5 tool calls · 15.1s` + `✓ bash: echo N5` + `… 4 more calls (Ctrl+O to expand)`；完成后 `✓ 5 tool calls · …` 稳定不消失；`Ctrl+O` 展开显示全部 5 个 ✓
- 两条消息各 1 次 bash（中间无可见正文）→ **两行**，各自成块，无块头 ✓
- 两批各 4 个并行调用（中间无可见正文）→ **两个独立的 4 次块**（修复前会并成一块 8 次）✓
- 文本 → 工具 → 文本 → 工具（同一轮）→ 两个块，位置正确 ✓
- 失败命令（`cd /nonexistent-dir-xyz`）→ 块头与工具行显示 `✗`，展开可见 `Command exited with code 1` ✓
- 64 列窄终端 → 截断正常 ✓
- `-c` 恢复历史会话 → 历史行退化成单行紧凑行，无跨轮巨型块 ✓
- 中间夹 `dummy_echo`（非内置）→ 断成两块，dummy 保持原生渲染 ✓
- 新会话的系统提示里 `- bash: Execute bash commands (ls, grep, find, etc.)` 仍是原生描述；reload 时 pi 记录的 `toolsAdded` 里带 `constrainedSampling` ✓

## 验证记录（2026-09-21 第二轮，UI/UX 改进批次，pi 0.86.1）

单测：`node --test tests/*.test.ts` 18 项全过。`npm run typecheck`：本扩展 0 报错（仓库里 `pi-execution-time/tests` 与 `pi-shots` 有 7 个既有报错，与本次无关，未动）。

tmux 实机跑 `pi -ne -e extensions/pi-compact-calls/index.ts`（0.1s 间隔连续 `capture-pane`）：

- **A3**：`write` 一个长文件，参数流式生成的 ~5s 内工具行始终是 `○ write: long.txt N lines`（行数实时增长），从未出现 `✓`；并行 4 次 bash 的参数流式阶段依次为 `○ bash: …` → `⠿ 2 tool calls` + `└ ○ bash: cd` → `⠿ 3 tool calls` → 执行开始后 `⠏ 4 tool calls`，没有「独立行 → 消失」的跳动 ✓
- **A3 中断**：流式生成 `write` 参数时按 Esc → `✗ write: long.txt 43 lines — Operation aborted`，块头 `✗ 2 tool calls … · 1 failed`，没有 `✓` ✓
- 并行批 `sleep 3` / `cd /nonexistent-dir-xyz` / `sleep 5` / `echo four` → 运行中 `⠏ 4 tool calls · 1 failed · 0.1s · Ctrl+O to expand` + 正在跑的 `sleep 5`；全部结束、模型生成回复期间块头 `⠿`、活动行落到失败的 `cd` 并带错误末行；正文出现后块头落定 `✗`。块头耗时 5.0s（并集，不是 3+5）✓
- 5 步各占一条消息、中间无正文 → 合成一块 `5 tool calls (3 bash, 1 read, 1 grep) · 2.1s`；步与步之间块头为 `⠿`，耗时不随模型生成时间增长（0.1s → 0.1s → 2.1s）✓
- 摘要：`read: poem.txt:10-14`、`grep: river in . [*.txt]`、多行 bash `for i in 1 2 3; do …` ✓
- 展开：`seq 1 200` 显示 `… 195 earlier lines` + 196–200；read 显示前 5 行 + `… 2 more lines`；非最后工具的预览行带 `│`，最后一个用空格 ✓
- `edit`：折叠/工具行 `edit: poem.txt +2 −0`，展开渲染带行号的彩色 diff ✓
- 去掉 shell 前缀的修复后复测：`└ ✗ bash: cd /nonexistent-dir-xyz (0.0s) — cd: /nonexistent-dir-xyz: No such file or directory (exit 1)` ✓
- 64 列：块头丢掉 `Ctrl+O` 提示后仍完整，工具行耗时保留、错误末行被截断；44 列：块头再丢类型分布 → `✗ 4 tool calls · 1 failed · 5.0s`，工具行 `└ ✗ bash: cd /nonexist… (0.0s) — /bin/bas…`（该次截图早于去掉 `/bin/bash: line 1:` 前缀的修复）✓
- `-c` 恢复会话 → 历史行为单行 `✓`/`✗`（不是 `○`），`edit` 仍带 `+2 −0`，失败行带错误末行 ✓
- 一条消息内 `bash` / `dummy_echo`（非内置）/ `bash` → 三行顺序与 transcript 一致，第二个 bash 在 dummy 之后另起一块 ✓

未在实机验证（仅单测覆盖）：`formatDuration` 进位、`≥ 1m` 的耗时显示、宽字符路径的截断、结果超过 `RESULT_TEXT_LIMIT` 时的头/尾裁剪。

## 验证记录（2026-09-21 第三轮，分块边界修复）

`node --test tests/*.test.ts` 20 项全过（新增 `tests/boundary.test.ts` 覆盖 `shouldSealText`）；本扩展 typecheck 0 报错。

tmux 实机（`pi -ne -e extensions/pi-compact-calls/index.ts`）：

- 一句正文 + 并行 `echo F1` / `echo F2`，下一条消息无正文再 `echo F3` → **合成一块** `✓ 3 tool calls · 0.0s · Ctrl+O to expand` ✓
- 再输出一句正文后调用 `echo F4` → 另起单行 `✓ bash: echo F4 (0.0s)` ✓
- 触发原始 bug 的场景（正文 + 同一条消息里 read/grep 或 write/edit，正文较长时 `text_end` 会在工具行建好后到达）在新代码下不再劈成多个单成员块 ✓

## 验证记录（2026-09-21 第四轮，thinking 折进块）

单测：`node --test tests/*.test.ts` 28 项全过（新增 `tests/thinking.test.ts` 8 项守住 `foldThinking`）；本扩展 typecheck 0 报错。

先试过（已回滚）的错误方案：`session_start` 里 `ctx.ui.setHiddenThinkingLabel("")` 全局清空 label。两个后果：**每条带 thinking 的消息留一个空行**（pi 的 `Spacer(1)` 还在，label 渲染 0 行），以及重放历史看起来“不折叠”（那是重放本来就有的限制：没有实时事件就没有块，与 label 无关）。回滚提交 `e20b59e`。

tmux 实机（`pi -ne -e extensions/pi-compact-calls/index.ts`，110 列；排查 `deploy.sh` 场景，模型在一条消息里带 thinking + 4 次并行工具调用）：

- 折叠态：`✓ 4 tool calls (2 read, 1 bash, 1 ls) · 0.0s · Ctrl+O to expand` + `└ ✓ ls: app (0.0s)`，**没有 `Thinking...` 行、也没有多余空行** ✓
- 会话 JSONL 核对（证明这条消息真的产出了 thinking，不是无效验证）：`['thinking','toolCall','toolCall','toolCall','toolCall']`，thinking 203 字符 ✓
- `Ctrl+O` 展开：被吸收的 thinking 以 dim 斜体渲染在对应工具行上方（实测最后一步的 `Note: bash -n deploy.sh gave no output → syntax OK. …` 出现在 `└ ✓ bash: …` 之前，同层 lead）✓
- `/reload` 重放：历史恢复原生 `Thinking...` 行（工具行也是单行紧凑行，不折叠，行为一致）✓
- 带可见正文的消息里的 thinking 保留原生标签（纯函数单测覆盖，未单独实机复跑）✓

注意：流式阶段 `Thinking...` 会先出现再被吸走 —— 工具行是消息更新之后的 `renderCall` 里建的，最晚到 `message_end` 吸收。

补充验证（门控 + 展开态，2026-09-21）：

- **门控可读性**（确定性验证，不依赖模型是否产出 thinking）：把 `index.ts` 临时复制成扩展目录内的 `fold-dbg.ts`，在包裹体里 `appendFileSync` 打 `this.hideThinkingBlock` 与每个 toolCallId 的 `folded` 结果，跑一小段会话后看日志：`{"hide":true,…}`（真实运行下门控为 true）、`…:true`（行建好后 id 即在块内）；首帧出现过一次 `…:false`，与「行是在消息更新之后的 renderCall 里建的」一致。副本放在扩展目录内是必需的（`./format.ts` 相对导入），验证后删除，不入库。
- **吸收（端到端）**：排查 `deploy.sh` 场景，工具消息 `['thinking','toolCall']`（1004 字符 thinking）→ 折叠态只有 `✓ 4 tool calls (2 read, 1 bash, 1 ls) · 0.1s` + `└ ✓ ls: app`，**无 `Thinking...`、无多余空行**；最终回答那条消息（thinking + 正文）保留原生 `Thinking...` 行 ✓
- **展开态**：`Ctrl+O` 后吸收的 thinking 带 `│   ` rail 渲染在第一个工具行上方，5 行 + `… 10 more lines` ✓
- **门控为 false 时不吸收**（thinking visible）：仅由代码路径保证（门控在进入 fold 前返回），未实机切换 thinking 验证。

## 验证记录（2026-09-21 第五轮，块封口后只留统计行）

单测：`node --test tests/*.test.ts` 30 项全过（`composeHeader` 的错误末行排版：完整尾串优先于展开提示、超半屏宽截断、站不下 12 列就整段丢掉、窄到连 `1 failed` 都放不下时先丢它）；本扩展 typecheck 0 报错。

tmux 实机（`pi -ne -e extensions/pi-compact-calls/index.ts`，110 列 / 60 列各跑一遍，1s 间隔 `capture-pane`）：

- **运行中**：4 个并行 bash（含一个 5s 的）→ `⠋ 4 tool calls · 0.7s · Ctrl+O to expand` + `└ ⠋ bash: sleep 5 && echo five (3.1s)`；并行批里失败的 `cd` 先出结果后，块头转 `⠿`、活动行落到失败的 `cd` 并带错误末行 ✓
- **封口后**：同一批跑完只剩 1 行 `✓ 4 tool calls · 5.0s · Ctrl+O to expand`（活动行收掉，块头保留图标/耗时/提示）✓
- **失败批次**：`✗ 3 tool calls · 1 failed · 3.0s — cd: /nonexistent-dir-xyz: No such file or directory (exit 1)`（为放下完整错误末行，`Ctrl+O to expand` 被丢掉）✓
- **60 列**：同批同一行降级为 `✗ 3 tool calls · 1 failed — cd: /nonexistent-dir-xyz: No…`（耗时/提示丢掉、错误末行截断，仍不超宽）✓
- **单工具块**：不加块头，一行 `✓ bash: echo solo (0.0s)`，封口前后不变 ✓
- **`Ctrl+O`**：展开为块头 + 全部工具行与结果预览，再按一次收起 ✓
> 历史记录：本条（重放行退化成单行紧凑行）已被第六轮的重放压缩取代（现在 `/reload` 后历史批次也只剩统计行）。当时的行为：`✓ bash: echo solo`、`✗ bash: cd /nonexistent-dir-xyz — cd: …`，没有崩、没有空块 ✓

未在实机验证（仅单测覆盖）：更窄终端下统计行的丢弃顺序、宽字符错误末行的截断。

## 验证记录（2026-09-21 第六轮，重放压缩）

单测：`node --test tests/*.test.ts` 38 项全过（新增 `tests/replay.test.ts` 8 项守住 `replayGroups`：跨消息合并、正文/新用户轮/非内置工具断块、同消息里正文之后的调用另起一块、thinking 与 toolResult 不断块、空正文不断块、自定义消息与摘要断块）；本扩展 typecheck 0 报错。

tmux 实机（`pi -ne -e extensions/pi-compact-calls/index.ts --session <本轮的测试会话>`，110 列）：

- **恢复会话（`-c`/`--session`）**：历史批次全部只留统计行，`✗ 3 tool calls · 1 failed — cd: /nonexistent-dir-xyz: No such file or directory (exit 1) · Ctrl+O to expand`、`✗ 2 tool calls · 1 failed — … · Ctrl+O to expand`、单工具 `✓ bash: echo solo`（**都不带耗时**）✓；没有任何批次丢行
- **`/reload`**：重放行重新分组后仍只留统计行（`✓ 2 tool calls · Ctrl+O to expand`），验证了「先建行、后算 spec」的兜底挂组路径 ✓
- **`Ctrl+O`**：重放块展开为块头 + 每个工具一行 + 结果预览（`├ ✓ bash: echo a1` / `└ ✓ bash: echo a2`），顺序与转录一致 ✓
- **`/tree`**：导航到更早节点后重建转录，各批次仍是统计行、单工具仍是单行，没有丢块 ✓
- **live 不受影响**：同一会话里新跑一轮仍是 `⠋ 3 tool calls · 0.0s · Ctrl+O to expand` → 封口后 `✓ 3 tool calls · 0.0s · Ctrl+O to expand` ✓
- **`/compact` 未单独实机触发**（该会话太小，pi 直接拒绝：`Nothing to compact`），但它走的是 `/tree` 同一个 `regroupFromSession()`；两种时序（先重算后重建 / 先重建后重算）分别由 `/tree` 与 `/reload` 覆盖 ✓
- 排查中用带日志的副本（`extensions/pi-compact-calls/replay-dbg.ts`，验证后删除）确认：重放行全部走 `joinReplay`（`live:false`），只有真正新跑的调用走 `joinLive` ✓

## 验证记录（2026-09-21 第七轮，重放 thinking 折叠修复）

用户反馈：`/reload` 后 `Thinking...` 又冒出来（live 明明是吸走的）。实测确认两条独立的 bug：

1. **折叠判定拿不到分组**：重建 chat 时 `AssistantMessageComponent` 先于工具行渲染，那一刻 `entries` 里还没有该 toolCallId ⇒ 判定失败；而且之后没人再让消息组件重渲染。修法：判定同时认**会话离线分组表**的 id，并在 `regroupFromSession()` 里 `refoldThinking()`。
2. **包裹体被旧实例占住**：`installThinkingFold()` 原来「装过就 return」，`/reload` 新建的实例不再安装 ⇒ 后续所有 `updateContent` 仍走**旧实例的闭包**，而它的状态已被 `session_shutdown` 的 `resetState()` 清空 ⇒ 连 live 的折叠也在 `/reload` 后失效。修法：包裹体把 native 挂在自身属性上，新实例**接管**（替换而非叠加）。

tmux 实机（同一会话含「thinking + 3 工具调用、无正文」与「thinking + 正文 + 2 工具调用」两轮）：

> 历史记录：本轮之后又改了规则——「带正文的消息」也吸收（见第八轮），所以「有正文那轮保留」已不再成立。

- 启动（`--session` 恢复）：无正文那轮**没有** `Thinking...` ✓
- `/reload`：同上，无正文那轮不再冒 `Thinking...` ✓（修复前必现）
- `Ctrl+O` 展开重放块：被吸收的 thinking 以 dim 斜体渲染在对应工具行上方（`│   The user asks: …`），说明文本确实存到了 entry ✓
- `/reload` 之后**新跑一轮**（无正文 + 2 工具）：live 照常折叠 ✓（修复前该路径同样失效）
- `/tree` 导航后重建：仍是折叠态 ✓

## 验证记录（2026-09-21 第八轮，带正文的消息也吸收 thinking）

用户定的规则变更：**只要后面跟着一个会被折叠的工具调用就吸**，不管中间有没有正文（Claude Code 那样干净）。

单测：`node --test tests/*.test.ts` 39 项全过（`tests/thinking.test.ts` 改了 1 项、新增 1 项：正文夹在中间也吸收、正文留在原位、中间隔着非内置工具则不吸收）；本扩展 typecheck 0 报错。

tmux 实机（会话含 `[thinking, toolCall×3]`、`[thinking, text, toolCall×2]` 两种消息）：

- 启动（`--session` 恢复）：**整个转录 0 个 `Thinking...` 行**（两种消息都被吸收）✓
- `/reload`：同样 0 个 ✓（scrollback 全量 grep）
- `Ctrl+O` 展开那块：吸走的 thinking 以 dim 斜体渲染在对应工具行上方（`│   So I should output the text first, then make tool calls in the same turn.`）✓
- live 新跑一轮（正文 + thinking + 一个工具）：正文下面直接是 `✓ bash: echo ab (0.0s)`，没有 `Thinking...` ✓
- 未覆盖：尾部 run（最终回答前的思考）保留原生行——仅单测覆盖，本轮模型的回答没有再产出 thinking
