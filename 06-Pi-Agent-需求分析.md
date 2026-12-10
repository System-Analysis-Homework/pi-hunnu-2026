# 实践课6：Pi Agent 已有功能分析与需求设计

> 基线提交：`c3cc91632d0a1950fb122605b190233f2aa0006e`（小组仓库 main，与实践课 3~5 使用同一基线）

## 一、现状分析（任务一）

### 现状记录表

| # | 用户想做什么 | 原版怎么操作 / 实测结果 | 哪些需求做不到 |
|---|-------------|------------------------|---------------|
| 1 | 接入第三方/自部署模型（企业中转、OpenRouter、本地 vLLM 等），只需填 base_url + apikey | `/login` 的 "Sign in with an API key" 仅覆盖 43 个内置提供商（选择器实现见 `interactive-mode.ts:6087-6126`）。自定义端点需手工编辑 `~/.pi/agent/models.json`（schema 见 `packages/coding-agent/src/core/model-config.ts`，支持 `baseUrl` 覆盖），api key 需另设环境变量，无任何交互式引导 | `/login` 列表里没有"自定义 API"入口；没有"选接口格式 → 输入 base_url → 输入 api key → 自动写入配置"的向导；填错 JSON 格式或 key 存放位置只会得到难以理解的报错；自定义模型的思考支持（`reasoning`）与上下文窗口（`contextWindow`）同样只能手工写 JSON，TUI 无任何入口 |
| 2 | 让 Pi 改文件后能撤销本次会话中的修改 | 实测：让 Pi 用 edit 工具改 `pi-test-demo.txt` 后输入 `/undo`，该消息被当作普通提问发给模型，模型回答"我没有 /undo 这个能力，工具集里只有 read/bash/edit/write"（截图 `assets/E23-undo-todo-exp.png`）；`/help` 命令列表中无文件撤销/检查点类命令，仅有编辑器输入框撤销 | 文件级修改不可回滚；用户想反悔只能人工描述"帮我删掉/改回去"，再消耗一轮模型调用且依赖模型自觉 |
| 3 | 多步任务时看到执行进度（待办清单式勾选）；随时了解上下文还剩多少 | 实测三步小任务（建 a.txt、建 b.txt、各写一行数字）：Pi 仅按顺序调用工具，全程无任何清单式 UI（截图同上）；底部状态栏只显示模型名与思考级别。工具清单共 10 个（bash/edit/find/grep/ls/powershell/read/write 等，见 `src/core/tools/`），无 todo 类工具；但 `/compact` 斜杠命令已存在（`interactive-mode.ts` 中注册），可手动压缩历史 | 模型没有"亮出计划"的原语，用户无法一眼看到全局进度与剩余步骤；状态栏无 token/上下文占用，用户只能在上下文爆掉报错后才知道该 `/compact` |

### 等价能力核对结论

- 功能 1：**部分已有**。`models.json` 自定义 provider + `baseUrl` 覆盖已支持（`model-config.ts:53`），扩展 API 也可注册 provider（`extensions/types.ts:1859-1896`）。因此本需求**重新定义**为"交互式配置向导"，填补"能用但不可用（对手工党以外的人群）"的差距，而非从零新增。
- 功能 2：**无等价能力**。斜杠命令表与工具集均无文件检查点/回滚。
- 功能 3：**无等价能力**（todo 工具与水位显示均无）；`/compact` 已存在，故水位显示设计为它的"前置提示"，二者互补而非重复。

## 二、需求分析（任务二）

### F1 自定义模型配置向导（/login 新增"自定义 API"入口）

**谁在什么场景需要什么**：企业内网用户、第三方中转（OpenRouter/OneAPI 类）用户、本地部署开源模型（vLLM/Ollama）的用户——他们第一次接入时不想读 models.json 的 schema 文档，只想像 `/login` 一样逐步填入 base_url、api key、模型 ID，并能立刻验证连通性。

**实现思路**（复用 `/login` 流程，不新增斜杠命令）：

- 交互层：在 `/login` 的 provider 列表（现有 43 个内置提供商）**最顶部新增"自定义 API"选项**。选择后进入四步引导向导：① 选择接口格式（OpenAI Chat Completions / Anthropic Messages 两个主流格式）② 输入 base_url ③ 输入 api key（并可继续录入模型 ID）④ 输入上下文窗口大小（`contextWindow`，输入 0 视为使用默认值 128000）并勾选"该模型是否支持思考"（`reasoning`，支持思考则 TUI 中思考档位选择器对该模型可用）。插入点在 `interactive-mode.ts` 的 `showLoginAuthTypeSelector` / provider 选择器（约 6087-6126 行），复用现有 TUI 表单组件。
- 校验：向导收集完成后向 `<base_url>/models`（openai 格式）或 `<base_url>/v1/messages`（anthropic 格式）发一次最小请求验证连通性与鉴权，即时回显成功/失败原因。
- 持久化：通过 `model-config.ts` 现有 schema 写入用户级 `~/.pi/agent/models.json`（自定义 provider + baseUrl 覆盖，见 `model-config.ts:53`；`contextWindow` 写入模型定义，见 `model-config.ts:60-62`；`reasoning` 见 `model-config.ts:54`），api key 写入 auth 存储而非明文 JSON，完成后模型选择器立即可见。
- 组内分工：`/login` 入口改造 + 四步向导表单（成员 A）；连通性校验与错误提示（成员 B）；models.json/auth 写入与模型选择器联动（成员 C）。

**验收条件**：

1. 【正常】运行 `/login`，选择顶部"自定义 API"，依次选 `OpenAI Chat Completions`、输入 `https://models.hunnu.edu.cn/v1/`、有效 key、模型 ID 、上下文窗口、勾选"支持思考"，完成后模型选择器出现模型ID，选中后思考档位选择器可用（可切 off/low/high 等），并正常完成一轮对话。
2. 【边界】输入不可达的 base_url 或错误 key 时，校验步骤在 10 秒内给出明确失败原因（超时/401），且不写入任何配置文件；上下文窗口输入 `0` 时按默认值 128000 写入，输入非数字或负数时提示重输；重复添加同名自定义模型时提示冲突并允许覆盖确认。
3. 【回归】43 个内置 provider 的 `/login` 原有流程（OAuth 与 API Key）行为不变；手工编辑 models.json 的旧路径仍然生效（含手工指定 `contextWindow`/`reasoning`）；`pi auth check` 输出格式不变。

### F2 文件检查点 + /undo

**谁在什么场景需要什么**：让 Pi 批量改代码的开发者——模型改错文件后希望像 Git 一样一键回滚最近一步，而不是口头指挥模型"改回去"。

**实现思路**：

- 快照：在 `core/tools/edit.ts`、`write.ts` 的 `execute` 入口处，写文件前把原内容（含新建文件标记）存入 `.pi/checkpoints/<sessionId>/<序号>/`，记录文件相对路径。
- 回滚：新增斜杠命令 `/undo`（同表注册），读取最近一份快照恢复内容并从栈中弹出；`/redo` 可选。会话通过 `-c` 恢复后检查点栈随会话 JSONL 一并可用。
- 组内分工：快照写入与存储布局（成员 A）；`/undo` 命令与恢复逻辑（成员 B）；会话恢复联动与渲染提示（成员 C）。

**验收条件**：

1. 【正常】让 Pi edit 一个已有文件，`/undo` 后该文件内容与修改前逐字节一致，Pi 给出"已回滚 X 文件"提示。
2. 【边界】对连续 3 次修改连按 3 次 `/undo`，逐步回滚且第 4 次提示"没有可撤销的操作"；回滚新建文件时直接删除该文件；快照目录含二进制文件时不损坏原文件。
3. 【回归】关闭会话重启（`-c` 恢复）后 `/undo` 仍按原会话顺序回滚；不触发 `/undo` 时 edit/write 行为与基线完全一致；检查点目录可安全删除而不影响正常使用。

### F3 可视任务清单 + 上下文水位显示

**谁在什么场景需要什么**：给 Pi 派多步任务的用户——希望像 Claude Code 的 TodoWrite 一样实时看到"计划了哪几步、完成了哪几步"；同时希望状态栏随时显示上下文占用，在接近上限时被提醒去 `/compact`。

**实现思路**：

- todo 工具：在 `core/tools/` 新增内置工具 `todo`（参数：`action: create/update`、`items: [{text, status}]`），模型在多步任务开始时建清单、每完成一步更新状态；渲染器在 TUI 中渲染勾选框列表（`- [ ]` → `- [x]`），参照现有 renderers 目录模式。
- 水位显示：状态栏（`interactive-mode` 底部组件）追加 `ctx xx%`，数据源取当前会话 token 累计 / 模型上下文窗口；超过 80% 时状态栏变色并提示"运行 /compact 压缩历史"。
- 组内分工：todo 工具定义与模型提示词接入（成员 A）；渲染器与 UI（成员 B）；水位计算与状态栏改造（成员 C）。

**验收条件**：

1. 【正常】给 Pi 一个明确的 3 步任务，会话中出现 3 项清单，随执行逐项变为已完成，结束状态与实际产物一致。
2. 【边界】单步/闲聊任务不产生清单（避免噪音）；模型尝试把某项标为"已完成"但对应产物不存在时（人工核查），清单允许回退为未完成。
3. 【回归】`/compact`、`-c` 会话恢复、模型切换等功能行为不变；水位百分比在会话进行中单调更新，不阻塞消息渲染；无 todo 调用时 UI 与基线一致。

## 三、演示计划（三项均可现场演示）

- F1：现场接入一个第三方中转端点，全程不碰配置文件。
- F2：让 Pi 改坏一个文件 → `/undo` 秒回滚。
- F3：三步任务实时勾选 + 状态栏水位到 80% 变色提醒。

## 附：实测证据

- 实验 E2/E3 截图：`assets/E23-undo-todo-exp.png`（`/undo` 不存在 + 多步任务无清单，Pi 亲述"没有 todo 工具"）。
- 源码位置：`src/core/tools/`（10 个内置工具无 todo）、`model-config.ts`（models.json schema 含 baseUrl）、`interactive-mode.ts`（/compact 已注册、/undo 未注册）。
