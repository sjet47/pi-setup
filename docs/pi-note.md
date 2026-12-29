# pi-note PRD

> 状态：记忆与 `/memory` 部分已迁出至 [`agent-mem`](https://github.com/sjet47/agent-mem)；本扩展已更名为 `extensions/pi-scratchpad/`（`$PI_SCRATCHPAD_DIR`），仅保留 per-session scratchpad 能力。下方为历史 PRD 归档。
>
> 本文只定义**行为与验收标准**。pi 插件 API 的用法请查阅 `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md`，本文提到的 API 名称仅作可行性提示。

## 1. 背景

pi 每次 `/new` 或重启都从零开始：用户的偏好、踩过的坑、项目约定全部丢失，只能靠用户反复重述或手写进 `AGENTS.md`（但 `AGENTS.md` 属于版本控制内容，不适合放个人事实）。

同时 pi 没有约定的临时文件工作区。agent 产出中间脚本、调试输出时，要么污染项目目录，要么散落在 `/tmp` 根下互相覆盖。

pi-note 把 Claude Code 的两个机制移植到 pi：**文件式记忆**（每条记忆一个文件 + 一份索引）和**会话级 scratchpad 目录**。记忆目录不复刻一份，而是直接用 Claude Code 的 auto-memory 目录——Claude Code 和 pi / dsh 写着同一批文件，三家共用一套记忆（D4）。

**非目标**：

- 不做语义召回 / 向量检索。索引进 system prompt + agent 按需自读，就是全部召回机制。
- 不做记忆的自动抽取或后台总结。写什么、什么时候写，由规则约束 agent 自行判断。
- 不替代 `AGENTS.md`。`AGENTS.md` 是团队共享的项目约定，记忆是本机私有的个人化事实。
- 不做全局记忆层。记忆仅项目级。
- 不接管 `~/dotfiles/pi-agent/pi-hermes-memory/` 的数据（另一个插件的存储，本插件不读不写不迁移）。
- 不提供记忆目录的搬迁/镜像配置。目录由 Claude Code 的规则算出来（D4），跟着它走才不会分裂；要禁用从 `package.json` 里移除入口。
- 不做 scratchpad 过期清理。本机 `/tmp` 是 tmpfs，且 `tmpfiles.d/tmp.conf` 配置了 10 天自动清理。

## 2. 插件职责

三个钩子 + 一个**只读**命令，**不注册任何工具**（另有两个钩子只服务 D2.1 的轮间补报，见下）：

| 钩子 / 命令 | 做什么 |
|---|---|
| `session_start` | 建目录；设 `process.env.PI_NOTE_SCRATCHPAD_DIR`；读一次 `MEMORY.md` 存为快照，同时作为轮间补报的基线 |
| `before_agent_start` | 把规则文本 + 索引快照追加到 `event.systemPrompt`；轮间 `MEMORY.md` 有变化时额外注入一条隐藏 message |
| `agent_end` | 一轮结束：取收盘基线，并确认上一轮注入的补报是否真的进了运行 |
| `tool_call` | 非 shell 工具参数里的 `$PI_NOTE_SCRATCHPAD_DIR` 前缀替换为真实路径 |
| `/memory` | 打开两层浮层浏览本项目记忆：一级列 `MEMORY.md` 的 topic（标题 + 钩子，支持模糊搜索），回车进二级看该文件（markdown 渲染、可滚动），ESC 回退一级 |

记忆的增删改查全部由 agent 用自带的 read/write/edit/bash 工具完成。插件不解析记忆文件、不维护索引、不做去重。`/memory` 是唯一的例外：它**只读**，每次调用都从磁盘重新读取（不受 D2 的快照限制），从不写文件。

## 3. 关键设计决策

### D1：memory 走绝对路径进 prompt，scratchpad 走环境变量

| | 隔离粒度 | 注入方式 |
|---|---|---|
| memory | 项目级，同项目所有 session 共享 | 规则文本里写**绝对路径** |
| scratchpad | session 级，每个 session 一个目录 | 规则文本里只出现 `$PI_NOTE_SCRATCHPAD_DIR`，真实路径通过环境变量给出 |

理由：memory 路径在同一项目内恒定，进 prompt 不影响缓存。scratchpad 路径每个 session 不同，`/fork`、`/clone` 会换目录；若写死在 prompt 里，fork 后 prompt 从第一个字节起就变了，继承的整段历史缓存作废。用变量则 prompt 保持不变，隔离由环境变量透明完成。

环境变量注入方式：`session_start` 里直接赋值 `process.env`。已核对 `bash.ts` 的 `resolveSpawnContext`，每次 spawn 都展开 `process.env`，`!` 用户命令走同一路径。**不要**覆盖 bash 工具或使用 `spawnHook`。

### D2：索引以内存快照进 system prompt，session 内不变

`session_start` 时读一次 `MEMORY.md` 存在内存里，之后每轮 `before_agent_start` 拼的都是这份快照，**session 内不重读磁盘**。

- 快照恒定，所以 agent 写新记忆不改 system prompt，已有前缀缓存全部保住。
- session 内新写的记忆不进快照没关系：那是 agent 自己刚写的，工具调用记录就在上下文里。
- 不用 `before_agent_start` 的 `message` 注入。那种消息会持久化进 session（`agent-session.js` 约 916 行），fork/resume/CLI 恢复时会堆积副本，且 compaction 可能吞掉它。system prompt 没有这些问题。

已知代价：`/fork`、`/resume`、`/reload`、CLI 恢复都会触发 `session_start`，重读索引。若期间 `MEMORY.md` 变了，继承的历史缓存作废一次，即一次 prefill。低频，接受。

#### D2.1：轮次之间的外部写入用一条隐藏 message 补报

快照冻结的副作用：别的 agent（dsh、另一个 pi session、编辑器）在**本 session 空闲期间**写入的记忆永远不可见。补丁不改快照，只补报（`extensions/pi-note/refresh.ts`）：

| 时机 | 动作 |
|---|---|
| `session_start` | 基线 = 进 prompt 的那份快照本身（`prepare.ts` 读取前后各 stat 一次，稳定才带回 stat） |
| `agent_end` | 本轮结束，取收盘基线；这样本 session 自己这一轮的写入天然进入基线，不需要 tool 钩子 |
| `before_agent_start`（下一轮） | 探测：mtime+size 快路径 → 变了才读内容算 SHA-1，digest 相同不报 |

真变了就返回 `BeforeAgentStartEventResult.message`（`customType: note-memory-refresh`、`display: false`）。已核对：`runner.js` 的 `emitBeforeAgentStart` 同时接受 `systemPrompt` 与 `message`；`agent-session.js` `_prepareRun` 把它排在用户输入之后作为本轮起始消息；`interactive-mode.js` 只渲染 `entry.display` 为真的 custom_message，所以 `display: false` 在 TUI 不可见；`convertToLlm` 不看 `display`，模型照样能读到（user 角色）。

D2 里「不用 message 注入」的顾虑仍然成立（消息会持久化、可能被 compaction 吞），所以只用于这个**增量补报**，不进 system prompt；代价是历史里可能出现多条补报，可接受。

基线推进条件是**消息真的进了本轮运行**（`AgentEndEvent.messages` 里能找到该 `refreshId`），因此注入后被 abort/失败不会丢变更，下一轮再报一次。窗口从「上一轮结束」开始，所以本 session 自己这一轮里的写入（write/edit/bash 都算）天然落在收盘基线里、不会被报；反过来，**一轮进行中**才发生的写入（本 session、子 agent、另一个 agent 的）会被收盘基线吞掉而不报，因为无法与自身写入区分。只监视 `MEMORY.md`：只改 topic 文件不加索引行不报。开关 `memoryRefresh`（默认 true）与上限 `memoryRefreshMaxChars`（默认 16000）读 `settings.json`，读取失败一律用默认值。

### D3：规则驱动，不提供专用工具

不注册 `memory_write` 之类的工具。多一个工具就多一份 schema 常驻上下文，且格式演进要改代码。规则文本改一行字就能调整行为。代价是格式一致性靠模型自觉，规则文本里给出模板来降低漂移。

### D4：记忆目录就是 Claude Code 的 auto-memory 目录

记忆不再是 pi-note 自有目录，而是 Claude Code 的 auto-memory 目录：

```
<CLAUDE_CONFIG_DIR 或 ~/.claude>/projects/<claude-slug>/memory/
```

规则来自 Claude Code 2.1.319 的实现（`paths.ts` 复刻，逐条对齐）：

1. 基目录 `$CLAUDE_CONFIG_DIR`，未设时 `~/.claude`（`claude-memory.ts`）。
2. `claude-slug` = 工作目录里所有 `[A-Za-z0-9]` 之外的字符替换成 `-`，**保留大小写、不折叠连续 `-`**；超过 200 字符时截断并追加 `-<base36>`，哈希是 Java 风格 `hashCode` 取绝对值。
3. 用户设置里的 `autoMemoryDirectory` 一旦设置，Claude Code 就不再按项目分目录，那个目录对所有项目生效；此时 pi-note 也直接用那一个目录（只认 `<configDir>/settings.json` 里的用户级设置，`~/` 前缀展开）。

为什么不反过来让 Claude Code 指向 pi 的目录：`autoMemoryDirectory` 是**单一静态路径**，`projectSettings` 里明确被忽略，也无法按项目模板化，做不到「每个项目指向自己的目录」。所以只能 pi/dsh 跟着 Claude Code 的默认路径走。

### D4.1：slug 的输入是 git 主 worktree，不是裸 cwd

`git worktree add` 让一个仓库有多个工作目录。若直接用裸 cwd 算 slug，每个 worktree 各得一个记忆目录，同一项目的事实被拆散且互相不可见。因此 `session_start` 先用 `memoryRootFor(cwd)`（`extensions/pi-note/git-root.ts`）把 cwd 归一到仓库根：

```
git rev-parse --path-format=absolute --git-common-dir
```

- 结果 basename 为 `.git` 时取 `dirname`：主 worktree 与它所有 linked worktree 共享这一个目录。
- 其余形态（submodule 的 gitdir、`--separate-git-dir`、bare repo）无法安全反推根，返回 cwd 原值，退化为「一个目录一个记忆」，而不是把不相关的项目合并到一起。
- 任何失败（git 不存在、cwd 不在仓库里、git < 2.31 不认 `--path-format`）同样退化为 cwd，不抛错、不中断 `session_start`。

这与 Claude Code 的键一致：它内存目录用的也是 git canonical root（`defaultKey = canonicalWcRootForProject ?? gitRoot ?? project`），实测 `~/.claude/projects/` 下每个 linked worktree 的项目目录都只有 transcript、没有 `memory/`，`memory/` 只挂在主 checkout 的目录里。

### D4.2：哪些 Claude Code 开关**不**镜像

| 开关 | 处理 | 理由 |
|---|---|---|
| `CLAUDE_CONFIG_DIR` | 镜像 | 不跟就会写到 Claude Code 不读的地方 |
| `autoMemoryDirectory`（userSettings） | 镜像 | 同上；设了它就等于全局单目录 |
| `CLAUDE_COWORK_MEMORY_PATH_OVERRIDE`、`CLAUDE_CODE_REMOTE_MEMORY_DIR` | 不镜像 | cowork / 云 session 模式，pi 不跑在那里 |
| `autoMemoryEnabled: false`、会话内「暂停记忆」 | 不镜像 | Claude Code 的开关不该静默关掉 pi 的记忆 |

残余风险：若哪天设了上表后半段的开关，Claude Code 会停止读写该目录，而 pi 继续写——两边静默分裂。`/memory` 二级底部显示文件绝对路径，是发现这类分裂最快的入口。

### D4.3：迁移（一次性，2026-11-09）

旧目录 `~/.pi/agent/pi-note/<pi-slug>/` 保留不动（不删任何一侧），由 Claude Code 会话读旧的 `MEMORY.md` 与文件，把仍然有用的结论按本规范重新写进 Claude Code 的 memory 目录（不脚本批量复制：旧数据没有 frontmatter/description，机械搬运会把没有 description 的记忆带进来，召回质量反而变差）。pi-slug 反推真实路径不唯一（`_` 与 `-` 都保留在 pi-slug 里而 Claude Code 会压平），迁移脚本靠磁盘上真实存在的路径反查。

### D5：scratchpad 每 session 一个目录

sessionId 由 `ctx.sessionManager.getSessionId()` 给出，任何 session（含 `--no-session`）都有，是全局唯一 UUID，不需要 slug 层级和兜底分支。

## 4. 目录布局

```
~/.claude/projects/-home-sjet-repo-pi-setup/memory/   # 记忆目录（Claude Code 的 auto-memory 目录，见 D4）
├── MEMORY.md                                        # 索引，每条记忆一行
├── cli-preferences.md
└── two-clone-workflow.md

/tmp/pi-note-<uid>/<session-id>/                     # scratchpad，权限 0700
```

## 5. 记忆文件格式

### 5.1 单条记忆

一个文件一个可独立更新的主题，文件名是 frontmatter `name` 的 kebab-case slug + `.md`。格式与 Claude Code 一致（同一批文件两边都读），frontmatter 里的字段就是 Claude Code 召回时匹配的字段：

```markdown
---
name: cli-preferences
description: 命令行任务默认工具：jq 解析 JSON、glab 处理 GitLab，不做前置检查
metadata:
  type: feedback
---
用 `jq` 解析 JSON，用 `glab` 处理 GitLab 任务（不预检版本/登录态，直接执行，报错再处理）。

**Why:** 前置检查反复消耗一轮往返，真正的问题在命令输出里就能看到。
**How to apply:** 任何 GitLab / JSON 相关命令都直接执行。
```

规则（`prompt.ts` 的 §7 文本）：

1. `name`：kebab-case，与文件名去掉 `.md` 一致。
2. `description`：一行、说明这个文件回答什么问题；缺失或含糊会让记忆召不回来。
3. `metadata.type`：`user` / `feedback` / `project` / `reference` 之一；`feedback` 与 `project` 的正文写成「结论 → **Why:** → **How to apply:**」。
4. `metadata.modified`：有 ISO 时间就写，没有就省（召回退回文件 mtime）。
5. 正文里用 `[[name]]` 链相关记忆；单个文件控制在 4 KB 以内（召回只读文件开头）。

记忆只放跨会话仍成立的事实与决策；生命周期更短的内容（进行中状态、草稿、中间结果、一次性脚本、命令输出、日志）一律写 scratchpad，不写进记忆目录。

### 5.2 索引 MEMORY.md

每条记忆一行，格式 `- [标题](文件名.md) — 钩子`。钩子是一句极短的提示，帮 agent 判断要不要展开读全文。**绝不在索引里放记忆正文。**

```markdown
- [命令行工具偏好](cli-preferences.md) — jq/glab，不做前置检查
- [双 clone 提交流程](two-clone-workflow.md) — 改完要同步运行时 clone
```

## 6. 功能需求

### F0 — 记忆浏览（`/memory` 命令，按需）

一级：每行一条 topic（`MEMORY.md` 顺序），`metadata.type` 标签 + 标题 + 暗色钩子行，右侧为 `大小 · 年龄` 列（如 `623 B · 9mo`）；输入即模糊过滤（匹配标题 / 文件名 / 钩子 / 类型 / `description`）。索引未提到的 `.md` 文件追加在 `unindexed` 分组里——这种文件对未来 session 不可见，得能看见；索引提到但文件不存在的行，元信息列位置显示 `missing`（说明索引已过期）。回车进二级。

类型标签列固定 9 列宽（最长类型名 `reference`），这样有没有类型的行标题都对齐；钩子行缩进到标题起始列而不是标签列。标签用 `dim`，不与标题争视觉权重。整列在两种情况下让位：目录里没有任何一条带类型（老版本 agent 写的无 frontmatter 目录不该白占一列），或浮层过窄（内容宽 < 48）。

`大小 · 年龄` 列的设计意图是「一眼发现长期没维护的记忆」：年龄用相对值（`now` / `5m` / `3h` / `12d` / `8mo` / `2y`）而不是绝对日期，`8mo` 略过一眼就能抓住，`2025-01-07` 要停下来换算。`size` 来自 `statSync`，`mtimeMs` 即最后一次编辑时间。嵌套 target（`sub/x.md`）不取统计信息，该列为空；浮层过窄（留给标题不足 `MIN_TITLE_WIDTH`）时整列让位给标题。

二级：标题行下方先是绝对路径行，然后是元信息行——`type · modified <YYYY-MM-DD HH:MM> (<相对年龄>)`，以及折行后的 frontmatter `description`（最多 2 行，超出用 `…`）。没有 frontmatter 的文件在类型位置显示 `no frontmatter`（warning 色）：这种文件在 Claude Code 侧召不回来，是值得看见的缺陷。元信息行属于 chrome，会压缩正文高度；终端太矮时先丢 description 行、再丢整块元信息，绝不让正文小于 1 行。

正文：该文件用 markdown 渲染（frontmatter 块在渲染时剥掉——它是召回元数据，不是正文；头部字节数仍按整文件算），`↑↓` / `PgUp` / `PgDn` / `Home` / `End` 滚动，页脚显示行区间；ESC 回一级（搜索词保留），一级 ESC 关浮层，`Ctrl+C` 任意层级直接关。

浮层自身高度固定（按终端行数算出，内容在内部滚动）：pi 的 overlay 是**从顶部截断**到 `maxHeight`，`ScrollView` 也只在布局系统驱动下才滚动，所以组件自己算高度、自己切片。每次打开重新读盘，session 内新建的记忆立刻可见。

### F1 — 目录准备（`session_start`，所有 reason）

1. 计算 slug 与 sessionId，`mkdir -p` 记忆目录和 scratchpad 目录（scratchpad 0700）。
2. `MEMORY.md` 不存在则创建为空文件。
3. 设 `process.env.PI_NOTE_SCRATCHPAD_DIR`。
4. 读 `MEMORY.md` 存为快照（空文件视为无索引）。
5. 任一步失败：`ctx.ui.notify(..., "error")`，并把插件置为 **未就绪**：`before_agent_start` 不注入任何文本，`tool_call` 不做展开。不做 memory / scratchpad 分开的降级。

`session_start` 里抛出的异常会被 pi 的扩展 runner 捕获（`runner.js` 约 640 行），**不会**让 pi 退出，所以不能靠抛错来阻止后续注入，必须用就绪标志。

**目录必须由插件预创建**，因为规则文本会告诉 agent "目录已存在，直接写，不要 mkdir，不要检查存在性"，省掉每次写记忆前的一轮工具调用。

### F2 — 规则与索引注入（`before_agent_start`，每轮）

追加到 `event.systemPrompt` 尾部：§7 规则文本（`<MEMORY_DIR>` 替换为绝对路径，`$PI_NOTE_SCRATCHPAD_DIR` 保留字面量），然后若快照非空，再追加：

```
## Memory index

<快照原文>
```

快照为空时**不追加索引段**，不发"当前没有记忆"这类噪音。

pi 的 system prompt 每轮从 base 重建、扩展修改不累积，所以必须每轮追加。同一 session 内追加的内容逐字节相同。

### F3 — scratchpad 变量在非 shell 工具中的展开（`tool_call`）

read / write / edit / grep / find / ls 等工具不经过 shell。插件在 `tool_call` 里原地修改 `event.input`：

- `toolName` 为 `bash` 时跳过，那里靠真实环境变量。
- 只扫描 `event.input` 顶层字符串值，不递归。
- 只认 `$PI_NOTE_SCRATCHPAD_DIR` 与 `${PI_NOTE_SCRATCHPAD_DIR}` 两种写法，只匹配字符串**开头**，且变量名后必须是 `/` 或字符串结尾（`$PI_NOTE_SCRATCHPAD_DIR_BACKUP` 不匹配）。出现在中间（如文件内容）不动。
- 不做反向替换，工具结果里出现绝对路径是正常的。

## 7. 注入的规则文本

英文，面向模型。实现时原样使用，只替换 `<MEMORY_DIR>`。

````
# Memory

You have a persistent file-based memory for this project at `<MEMORY_DIR>`. This directory already exists — write to it directly. Do not run mkdir and do not check whether it exists.

Claude Code reads and writes the same directory in the same format, and so do other pi and dsh sessions on this machine: another agent may have created, edited or deleted a memory since you last looked. Re-read a file before rewriting it, and never rewrite `MEMORY.md` from memory — read it, change your line, and write the whole file back.

Memory is what a future session on this project needs so it does not repeat a mistake, redo work, or work out again what has already been found. Each memory is one markdown file holding one topic that can be updated on its own, named after its frontmatter `name`: a kebab-case slug, so `ask-behavior-not-tech.md`.

Every memory file starts with frontmatter — recall selects on these fields, so do not skip them:

```
---
name: ask-behavior-not-tech
description: Ask frontend decisions as visible behavior, never as implementation choices
metadata:
  type: feedback
---
```

1. `name` — the kebab-case slug, identical to the file name without `.md`.
2. `description` — one specific line (well under 150 characters) saying what question this file answers. Recall matches on it: a missing or vague description makes the memory unfindable.
3. `metadata.type` — exactly one of:
   1. `user` — who the user is: role, expertise, preferences.
   2. `feedback` — guidance about how to work, both corrections and approaches the user confirmed. Body: the rule or fact first, then `**Why:**` (the reason or the incident behind it) and `**How to apply:**` (when it kicks in).
   3. `project` — ongoing work, goals, constraints, decisions that neither the code nor git history shows. Same `**Why:**` / `**How to apply:**` body. Convert relative dates ("last Thursday") to absolute ones.
   4. `reference` — pointers to external resources: URLs, dashboards, tickets.
4. `metadata.modified` — an ISO timestamp, only when you have one; recall falls back to the file's mtime.

Link related memories in the body with `[[name]]`; a link to a `name` that does not exist yet is fine, it marks something worth writing later. Keep each memory file well under 4 KB including frontmatter — recall reads only the head of a file, so split or summarize a memory that outgrows that rather than letting it grow.

After writing the file, add a one-line pointer in `<MEMORY_DIR>/MEMORY.md`: `- [Title](file.md) — hook`, where the hook is a short phrase (under ~150 characters) saying when the memory is relevant. One line per memory, never put memory content there, and no frontmatter in the index.

Writing a memory file and updating this index are one atomic step: never create, rename, or delete a memory file without adding, fixing, or removing its `MEMORY.md` line in the same turn. A memory file with no index line is invisible to future sessions — the index snapshot is the only recall path.

Write a memory as the conclusion — what is true, what to do or avoid, and why — not as a record of what happened. Memory is not a log: no running records, per-run results, progress notes or timelines. When a topic changes, rewrite its conclusion in place instead of appending entries. Work state that a later session has to pick up (progress, next steps) belongs in the project's own files, such as a handoff or plan document, not in memory; this session's artifacts belong in the scratchpad.

The index is included below as a snapshot taken at session start. When a line looks relevant to the task at hand, read that file before acting on the topic; do not guess at its contents from the hook. Memories you write during this session will not appear in the snapshot; read `<MEMORY_DIR>/MEMORY.md` directly when you need the authoritative current list, and after context compaction before acting on past agreements.

Changes to `<MEMORY_DIR>/MEMORY.md` made while this session is idle are announced at the start of your next turn, with the file's new content. Writes this session makes itself are not announced. Treat an announced change as a fresh read of the index: it supersedes the snapshot above.

Before saving, check the index for an existing entry that already covers it. Update that file rather than creating a duplicate; delete memories that turn out to be wrong. Don't save what the repo already records (code structure, past fixes, git history, AGENTS.md) or what only matters to the current conversation; if asked to remember one of those, ask what was non-obvious about it and save that instead. Never save secrets or credentials. Memories reflect what was true when written — if one names a file, function, or flag, verify it still exists before recommending it.

# Scratchpad

`$PI_NOTE_SCRATCHPAD_DIR` is this session's workspace for the artifacts it produces and reuses but that do not belong in the project — scripts, temporary files, intermediate results, debug output. Put any script longer than a one-liner, or one you may run more than once, in a file there instead of inline (heredoc, `python -c`, long command lines): when it needs a tweak, edit the file and run it again rather than rewriting it from scratch. Use it instead of `/tmp`, the working directory, or the memory directory. It already exists and is session-specific; it does not carry over to later sessions. Write the path literally as `$PI_NOTE_SCRATCHPAD_DIR/<file>` in any tool; it is expanded for you. Only use `/tmp` if the user explicitly asks.
````

## 8. User Story

### US-1：第一次在新项目里用 pi

**Given** 项目从未用过 pi-note
**When** session 开始
**Then** 记忆目录与空 `MEMORY.md`、scratchpad 目录被创建；规则文本进 system prompt，**不含索引段**；用户感知不到插件存在，没有 notify、没有 footer 状态。

### US-2：agent 记下一条用户偏好

**Given** 用户说"以后用 jq 解析 JSON"
**When** agent 判断这是跨会话有效的偏好
**Then** agent 查 system prompt 里的索引确认无重复，写 `<MEMORY_DIR>/cli-preferences.md`，往 `MEMORY.md` 追加一行。
**And** system prompt **完全不变**，已有前缀缓存全部保住。

### US-3：下次 session 用上记忆

**Given** 记忆目录里已有 3 条记忆
**When** 用户在同一项目里 `/new` 或重启 pi
**Then** system prompt 含 3 行索引，不含正文；任务与其中一条相关时 agent 主动读那个文件；无关任务不读任何记忆文件。

### US-4：记忆过时了

**Given** 记忆里写着"部署走 `deploy.sh`"，但项目已改用 CI
**When** 用户纠正 agent
**Then** agent 修改**已有那个文件**并同步索引行，而不是新建一条；若彻底错误则删文件并删索引行。

### US-5：拒绝记没价值的东西

**Given** 用户说"记住这个函数在 `src/foo.ts:42`"
**Then** agent 不直接落盘，反问"这里有什么是从代码里看不出来的？"，只记真正非显然的部分。

### US-6：用 scratchpad 装中间产物

**Given** agent 需要写脚本分析日志，之后可能还要微调重跑
**Then** 脚本以文件形式落在 `$PI_NOTE_SCRATCHPAD_DIR/` 而不是项目目录或 heredoc 内联，`git status` 干净；需要微调时 edit 该文件再跑，而不是整段重写；bash 里 `ls "$PI_NOTE_SCRATCHPAD_DIR"` 可用，write 工具里 `$PI_NOTE_SCRATCHPAD_DIR/analyze.py` 可用。

### US-7：并行 session 互不干扰

**Given** 同一项目开了两个 pi 窗口，都往 scratchpad 写 `output.json`
**Then** 两份文件在各自 `<session-id>/` 下互不覆盖；两个 session 共享同一份项目记忆。

### US-8：fork 后自动隔离 scratchpad

**Given** 用户 `/fork` 出新 session
**Then** `$PI_NOTE_SCRATCHPAD_DIR` 指向新目录，agent 无需感知；若 fork 期间 `MEMORY.md` 未变，pi-note 注入的 system prompt 片段与 fork 前逐字节相同。

### US-9：初始化失败

**Given** 记忆根目录建不出来（磁盘只读、路径被占为普通文件）
**When** session 开始
**Then** 一条 error notify；system prompt 不含任何 pi-note 文本，`$PI_NOTE_SCRATCHPAD_DIR` 不展开；session 其余功能不受影响。

### US-10：快速查看已有记忆

**Given** 用户想看一眼这个项目记了哪些东西
**When** 输入 `/memory`
**Then** 浮层一级列出索引里的 topic（标题 + 钩子）；输入字符即模糊过滤；回车进二级看该文件全文（markdown 渲染、可滚动）；ESC 回一级（搜索词保留），再 ESC 关闭。索引未提到的 `.md` 文件列在 `unindexed` 分组里。

### US-11：流水账不进记忆

**Given** agent 手头有本 session 的产物（脚本、中间结果、调试输出），或需要跨 session 接续的工作状态（进度、下一步、逐轮运行记录）
**When** 它想把这些落盘
**Then** session 产物写到 `$PI_NOTE_SCRATCHPAD_DIR/`；跨 session 的工作状态写进项目自己的文件（如 handoff / plan 文档）；都不写进记忆目录——记忆只收能让未来 session 少踩坑、少返工、免于重复探索的结论（踩过的坑、费力得到的 findings、重要决策及理由），按结论原地改写而非追加条目。

## 9. 验收标准

- [x] 新项目首次启动后，记忆目录、空 `MEMORY.md`、scratchpad 目录均存在，scratchpad 权限 0700
- [x] `MEMORY.md` 为空时 system prompt 无索引段，规则文本照常
- [x] `MEMORY.md` 非空时 system prompt 含索引段，内容与 session 开始时的磁盘内容一致
- [ ] **同一 session 内** agent 写完新记忆后，pi-note 注入的 system prompt 片段逐字节不变（核心收益，必须验证；不承诺 provider 缓存一定命中）
- [ ] `--no-session` 启动时，不同 cwd 的记忆目录不同
- [ ] 初始化失败时 system prompt 不含 pi-note 文本
- [x] bash 工具里 `echo $PI_NOTE_SCRATCHPAD_DIR` 输出正确绝对路径；`!` 命令同样
- [x] write 工具传 `$PI_NOTE_SCRATCHPAD_DIR/a.txt` 落盘到 scratchpad
- [ ] `/fork` 后 `$PI_NOTE_SCRATCHPAD_DIR` 指向与父 session 不同的目录
- [x] system prompt 里不含任何 `/tmp/` 开头的 pi-note 路径
- [ ] 正常路径下没有 notify、没有 footer 状态项
- [x] `/memory` 一级列出索引 topic 与未索引文件；输入字符即时模糊过滤；索引指向缺失文件时元信息列显示 `missing`
- [x] `/memory` 一级右侧显示 `大小 · 相对年龄`；过窄时该列让位给标题；嵌套 target 与缺失文件不显示统计信息
- [x] `/memory` 二级 ESC 只回退一级（搜索词保留），一级 ESC 关闭，`Ctrl+C` 任意层级关闭
- [x] `/memory` 在 session 内新建记忆后立刻可见（每次打开重新读盘，不读快照）
- [x] `/memory` 任意层级渲染行数恒等于 `overlayHeight(终端行数)`，内容在内部滚动

## 10. 测试要点

按 `AGENTS.md` 的测试原则（纯逻辑层单测，mock pi 事件层，临时目录用 `mkdtempSync`）：

- **路径解析**（`test/paths.test.ts`）：`claudeSlugFor` 与 `~/.claude/projects/` 下真实目录名一致（`_` 压成 `-`、`--` 包裹不存在）、200 字符截断加 base36 后缀、`autoMemoryDirectory` 覆盖项目分目录、给定 cwd 与 sessionId 产出的记忆目录 / scratchpad 目录正确
- **Claude Code 配置**（`test/claude-memory.test.ts`）：`$CLAUDE_CONFIG_DIR` 优先级、`settings.json` 缺失/坏 JSON/错误类型都退默认、`~/` 展开
- **git 根归一**：真仓库 + `git worktree add` 的临时仓库里，worktree 及其子目录都归一到主 checkout，slug 等于主 checkout 的 slug；非仓库目录、相对路径、`..` 路径各自退化正确（`test/git-root.test.ts`）
- **变量展开**：`$PI_NOTE_SCRATCHPAD_DIR/x` 与 `${PI_NOTE_SCRATCHPAD_DIR}/x` 被展开；`$PI_NOTE_SCRATCHPAD_DIR_BACKUP` 不展开；出现在字符串中间不展开；bash 工具参数不展开；无变量的参数原样返回
- **规则文本组装**：`<MEMORY_DIR>` 被替换、`$PI_NOTE_SCRATCHPAD_DIR` 保留字面量；快照为空时无索引段；未就绪时返回原 system prompt；快照测试锁死规则文本
- **索引解析**（`test/memory-index.test.ts`）：各种列表写法的解析、去重、外部链接忽略、`.md` 之外的未索引文件不列、缺失文件标记、嵌套 target 不误报；`splitFrontmatter` 读 `metadata.type` 与旧式顶层 `type`、无 frontmatter / 未闭合的文件原样放行
- **读盘**（`test/memory-store.test.ts`）：临时目录下 `MEMORY.md` + 磁盘文件的合并；目录/索引缺失不抛；`..`、绝对路径被拒；`listMemoryFiles` 的 size/mtime、跳过目录、跟随符号链接、断链不计入（从而读作 missing）
- **元信息展示**（`test/memory-index.test.ts` / `test/memory-store.test.ts` / `test/browser.test.ts`）：类型标签列的显示与让位、钩子对齐、`metadata.modified` 优先于 mtime、无 frontmatter 的告警、description 折行与 2 行截断、矮终端下元信息行逐级让位且不撑破浮层
- **浮层**（`test/browser.test.ts`）：桩 theme/keybindings/时钟驱动，断言渲染行数恒等于 `overlayHeight`、每行宽度恒等于面板宽度（含 CJK 与元信息列）、搜索过滤、回车开二级、ESC 分层、缺失文件错误态、滚动到底 clamp、超窄宽度不抛、元信息列的显示与让位边界、`formatAge` 各档位（含 360-364 天必须是 `12mo` 而非 `0y`、时钟偏移到未来不得出现负年龄）
- **轮间补报**（`test/refresh.test.ts`）：外部写入被报、无变化不报、`touch` 不报、本轮自身写入下一轮不报、注入未送达时基线不推进且下一轮重报、索引删除/重建、行数/行长/内容三档预算、读取不稳定跳过（注入假 `probe`）、`deliveredRefreshIds` 只认本插件的 custom message
- **设置**（`test/settings.test.ts`）：文件缺失/JSON 坏/非对象均用默认值；只有显式 `false` 关刷新；上限类型不对回落默认

## 11. 落地清单

按 `AGENTS.md` 的「从头写新插件」流程：

- [x] `extensions/pi-note/` 目录与源码
- [x] 顶层 `package.json` 的 `pi.extensions` 加入口
- [x] 顶层 `tsconfig.json` 的 `include` 加 `extensions/pi-note`
- [x] `README.md` 插件表格加一行
- [x] `extensions/pi-note/README.md`：目录布局（Claude Code auto-memory 目录）
- [x] `npm run typecheck` 通过、测试通过
- [x] 按双 clone 流程同步到 `~/.pi/agent/git/.../pi-setup` 后 `/reload` 实测（2026-09-08 通过：env 正确、0700、write 工具变量展开落盘、无 /tmp 路径泄漏）
- [x] `/memory` 源码（`memory-index.ts` / `memory-store.ts` / `browser.ts`）+ 三个测试文件
- [x] README（插件级 `/memory` 章节 + 顶层插件表格）
- [ ] 同步运行时 clone 后 `/reload`，真机实测 `/memory`（浮层显示、模糊搜索、ESC 分层、真 markdown 主题下的换行与截断）
