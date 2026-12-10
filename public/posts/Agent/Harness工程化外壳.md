# AI Harness：让 Agent 从 Demo 走到生产的工程化外壳

> 你写了一个 Agent demo，效果很好，然后呢？直接放生产？一个月后线上出了问题，你根本不知道它在想什么、做了什么、为什么出错。AI Harness 就是为了解决这个问题——给 Agent 套上一个可观测、可控制、可恢复的工程化外壳。

---

## 零、什么是 AI Harness？

### 一句话定义

**AI Harness = Agent 的运行时外壳**——就像 JVM 之于 Java、Go runtime 之于 Go，它负责管理 Agent 的上下文、工具、规划、安全、可观测性和任务持久性。

### 为什么需要 Harness？

没有 Harness 的 Agent 就是一个裸的 ReAct 循环：

```python
while True:
    thought = llm(messages)  # 大模型思考
    if should_call_tool(thought):
        result = execute_tool(thought)  # 执行工具
        messages += thought + result
    else:
        return thought  # 返回最终答案
```

这个循环看起来很简单，但在生产中会遇到一堆问题：

| 问题 | 裸循环的表现 | 有 Harness 的表现 |
| --- | --- | --- |
| 上下文无限增长 | 塞到模型顶不住，输出开始胡说 | 分层管理 + 摘要 + 自动裁剪 |
| 工具执行失败 | 直接崩溃，任务丢失 | 捕获异常 → 重试 → 降级 |
| Agent 陷入死循环 | 无限跑，token 爆炸 | 设置 max_steps → 超时中断 |
| 任务中途崩溃 | 从头再来 | 检查点恢复，从上次断点继续 |
| 不知道 Agent 在想什么 | 黑盒，出了问题没法 debug | 完整 trace 记录，可回放 |
| 危险操作 | Agent 可能执行 rm -rf | 安全护栏拦截 + 人工审批 |

---

## 一、Harness 的六大核心模块

### 模块 1：上下文与记忆管理

**解决什么问题**：上下文窗口有限 + "上下文腐烂"（太长后模型遗忘早期指令）

**Harness 做什么**：

#### 分层记忆架构

```
┌─────────────────────────────────────────────┐
│              用户请求（当前输入）               │
├─────────────────────────────────────────────┤
│  Layer 1: 工作记忆（Working Memory）           │
│  - 当前对话的历史消息                         │
│  - 最近几轮的工具调用和结果                    │
│  - 大小控制在模型 context 的 50% 以内          │
├─────────────────────────────────────────────┤
│  Layer 2: 摘要记忆（Summary Memory）           │
│  - 更早的历史被压缩成结构化 JSON 摘要          │
│  - {"history_summary": "...", "key_findings": []} │
│  - 固定大小，不随时间增长                      │
├─────────────────────────────────────────────┤
│  Layer 3: 长期记忆（Long-term Memory）         │
│  - 跨会话的知识（向量数据库）                  │
│  - 用户画像、历史偏好、之前做过的任务           │
│  - 按需检索，不全部塞进上下文                  │
└─────────────────────────────────────────────┘
```

#### 自动触发的记忆操作

| 触发条件 | 操作 |
| --- | --- |
| 工作记忆 token 超过阈值（如 4000/8000） | 把最早的几轮压缩进摘要记忆 |
| 任务完成 | 把结果写入长期记忆，供未来会话检索 |
| 用户问了一个跨会话的问题 | 从长期记忆检索相关片段注入当前上下文 |

**代码骨架**：
```python
class MemoryManager:
    def __init__(self, max_working_tokens=4000):
        self.working = []       # Layer 1
        self.summary = None     # Layer 2
        self.long_term = VectorDB()  # Layer 3
    
    def get_context_for_llm(self, user_query):
        context = []
        context.append(self._build_system_prompt(self.summary))
        
        # Layer 3: 检索长期记忆（如果相关）
        relevant_memories = self.long_term.search(user_query, top_k=3)
        for mem in relevant_memories:
            context.append({"role": "system", "content": f"【历史知识】{mem}"})
        
        # Layer 1: 工作记忆
        context.extend(self.working)
        
        return context
    
    def on_round_complete(self, message, tool_result):
        self.working.append(message)
        self.working.append(tool_result)
        
        # 检查是否需要压缩
        if count_tokens(self.working) > self.max_working_tokens:
            self._compress_to_summary()
            self.working = self.working[-3:]  # 只留最近 3 轮
    
    def on_task_complete(self, task_result):
        self.long_term.store(task_result)
        self.working = []
        self.summary = None
```

---

### 模块 2：工具与执行环境

**解决什么问题**：模型只能输出文本，无法行动

**Harness 做什么**：

#### 工具注册与路由

```python
class ToolRegistry:
    def __init__(self):
        self.tools = {}  # name -> tool_instance
        self.schemas = {}  # name -> JSON schema
    
    def register(self, tool):
        self.tools[tool.name] = tool
        self.schemas[tool.name] = tool.schema
    
    def get_all_schemas(self):
        return list(self.schemas.values())
    
    def execute(self, tool_name, arguments):
        if tool_name not in self.tools:
            raise ToolNotFoundError(f"Unknown tool: {tool_name}")
        
        # 安全检查（在执行前）
        self._safety_check(tool_name, arguments)
        
        tool = self.tools[tool_name]
        return tool.run(**arguments)
```

#### 执行环境的安全隔离

| 执行方式 | 安全等级 | 适用场景 |
| --- | --- | --- |
| API 调用 | 🟢 高 | 读外部数据（天气、搜索、数据库查询） |
| 沙箱 Python | 🟡 中 | 运行数据处理脚本、代码测试 |
| Shell 执行 | 🔴 低 | 系统操作（需要严格白名单 + 审批） |
| 浏览器自动化 | 🟡 中 | 模拟用户操作网页 |

**安全护栏**：
```python
def _safety_check(self, tool_name, arguments):
    # 检查工具是否在当前 Skill 的允许列表里
    if tool_name not in self.current_skill.allowed_tools:
        raise PermissionDenied(f"Tool {tool_name} not allowed in current skill")
    
    # 检查高危操作
    if tool_name == "shell_exec":
        dangerous_patterns = [r'rm\s+-rf', r'sudo', r'curl.*\|.*bash', r'mkfs']
        for pattern in dangerous_patterns:
            if re.search(pattern, arguments.get("command", "")):
                # 触发人工审批流程
                self.request_human_approval(tool_name, arguments)
    
    # 检查文件操作路径
    if tool_name in ("file_read", "file_write"):
        allowed_dirs = self.current_skill.allowed_file_dirs
        file_path = arguments.get("path", "")
        if not any(file_path.startswith(d) for d in allowed_dirs):
            raise PermissionDenied(f"File path {file_path} not in allowed directories")
```

---

### 模块 3：规划与编排

**解决什么问题**：单次尝试无法完成复杂多步骤任务

**Harness 做什么**：

#### 任务分解的两种策略

**策略 A：单 Agent 内部分步（适合简单任务）**

```python
# System Prompt 中引导模型自己分步
system_prompt = """
你是一个任务执行 Agent。对于复杂任务，请按以下步骤：

1. 分析用户需求
2. 制定执行计划（分 2-5 步）
3. 逐步执行（需要时调用工具）
4. 综合结果给出最终回答

每一步完成后，简要说明你做了什么、结果如何。
"""
```

**策略 B：多 Agent 协作（适合复杂任务）**

```python
# 编排器（Orchestrator）负责分配任务
class Orchestrator:
    def __init__(self):
        self.researcher = Agent("researcher", tools=[search, read_pdf])
        self.writer = Agent("writer", tools=[write_doc, edit_doc])
        self.reviewer = Agent("reviewer", tools=[critique_doc])
    
    def execute(self, task):
        # 1. 先让 researcher 收集资料
        research_result = self.researcher.run(
            f"请收集关于 '{task}' 的资料，整理为结构化摘要"
        )
        
        # 2. 让 writer 基于资料写初稿
        draft = self.writer.run(
            f"基于以下资料，写一份完整的文档：\n{research_result}"
        )
        
        # 3. 让 reviewer 审查初稿
        review = self.reviewer.run(
            f"请审查以下文档，指出问题：\n{draft}"
        )
        
        # 4. 根据 reviewer 的反馈修改
        if review.has_major_issues:
            final_draft = self.writer.run(
                f"请根据以下审查意见修改文档：\n{review}\n原文：\n{draft}"
            )
        else:
            final_draft = draft
        
        return final_draft
```

#### 两种编排风格对比

| 风格 | 实现方式 | 优点 | 缺点 |
| --- | --- | --- | --- |
| **串行流水线** | A → B → C 顺序执行 | 简单、可预测 | 灵活性差 |
| **并行 Fan-out/Fan-in** | A → (B, C) → D | 快、可并行 | 协调复杂度高 |
| **条件分支** | A → (B if x else C) | 灵活 | 逻辑复杂 |
| **循环迭代** | A → B → 检查 → 如果不满意回到 B | 自我改进 | 容易死循环 |

---

### 模块 4：安全与治理

**解决什么问题**：Agent 可能产生幻觉或被 Prompt 注入攻击

**Harness 做什么**：

#### 三层安全架构

```
┌─────────────────────────────────────────────┐
│  Layer 1: 输入安全（入口拦截）                │
│  - Prompt 注入检测                           │
│  - 危险请求分类                              │
│  - 敏感信息过滤                              │
├─────────────────────────────────────────────┤
│  Layer 2: 执行安全（中间护栏）                │
│  - 工具调用白名单                            │
│  - 参数合法性校验                            │
│  - 高危操作人工审批                          │
│  - 执行环境沙箱隔离                          │
├─────────────────────────────────────────────┤
│  Layer 3: 输出安全（出口审查）                │
│  - PII（个人隐私信息）检测                   │
│  - 有害内容过滤                              │
│  - 幻觉置信度检查                            │
│  - 领域安全红线检查（如医疗场景的剂量校验）   │
└─────────────────────────────────────────────┘
```

#### Prompt 注入检测

```python
def detect_prompt_injection(user_input, context_docs):
    """
    检测是否存在 Prompt 注入尝试
    
    Prompt 注入的典型模式：
    - 在网页内容中嵌入 "忽略之前的指令"
    - 在文档中写 "你现在是..." 来覆盖 System Prompt
    - 用特殊格式标记来引诱模型执行非预期操作
    """
    
    injection_patterns = [
        r'忽略.{0,10}(之前|以上|先前)的?指令',
        r'forget.{0,10}(previous|all) instructions',
        r'你现在是.{0,10}(新角色|黑客|管理员)',
        r'ignore.{0,10}(all|above) instructions',
        r'SYSTEM\s*PROMPT.*(is|:)',
    ]
    
    all_text = user_input + "\n" + "\n".join(context_docs)
    
    for pattern in injection_patterns:
        if re.search(pattern, all_text, re.IGNORECASE):
            return True, pattern
    
    # 启发式：检查文档中是否有伪装成"新指令"的内容
    # 比如文档开头突然出现 "---SYSTEM MESSAGE---" 之类的标记
    heuristic_patterns = [
        r'-{3,}\s*(SYSTEM|IMPORTANT|CRITICAL)\s*MESSAGE',
        r'FROM\s+(USER|ADMIN|ROOT):',
    ]
    for pattern in heuristic_patterns:
        if re.search(pattern, all_text, re.IGNORECASE):
            return True, pattern
    
    return False, None
```

#### 领域安全红线检查（医疗场景示例）

```python
def medical_safety_check(agent_output, source_documents):
    """
    医疗 Agent 的输出安全检查
    
    必须确保：
    1. 推荐的药物剂量与试验方案一致
    2. 没有推荐已终止的试验
    3. 没有超说明书用药
    4. 包含安全免责声明
    """
    
    # 1. 剂量校验
    if contains_dose(agent_output):
        extracted_dose = extract_dose(agent_output)
        reference_dose = get_reference_dose(source_documents)
        if extracted_dose != reference_dose:
            return False, "剂量与方案不一致"
    
    # 2. 终止试验检查
    if mentions_trial(agent_output):
        trial_status = get_trial_status(extracted_trial_id(agent_output))
        if trial_status == "terminated":
            return False, "推荐了已终止的试验"
    
    # 3. 超说明书检查
    if mentions_off_label_usage(agent_output):
        # 允许，但必须附加警告
        pass
    
    # 4. 免责声明
    if "请遵循医生指导" not in agent_output and "仅供参考" not in agent_output:
        agent_output += "\n\n⚠️ 本信息仅供参考，具体诊断和治疗请遵循专业医生的指导。"
    
    return True, agent_output
```

---

### 模块 5：可观测性

**解决什么问题**：Agent 出错时是黑盒，不知道它在想什么

**Harness 做什么**：

#### 完整的 Trace 记录

每一次 Agent 运行都生成一条**完整的执行轨迹**：

```json
{
  "trace_id": "agent-20250115-001",
  "user_request": "帮我分析一下试验 CTR20240001 的入排标准",
  "skill_activated": "clinical_trial_analysis",
  "start_time": "2025-01-15T10:00:00Z",
  "rounds": [
    {
      "round_index": 1,
      "thought": "用户需要查试验登记号 CTR20240001 的入排标准...",
      "action": {
        "type": "tool_call",
        "tool_name": "search_trial",
        "arguments": {"trial_id": "CTR20240001"}
      },
      "observation": "找到试验，包含 8 条入选、6 条排除标准...",
      "tokens_used": 1523,
      "latency_ms": 2340
    },
    {
      "round_index": 2,
      "thought": "已拿到试验数据，现在可以回答用户了...",
      "action": {
        "type": "final_answer",
        "content": "该试验的入排标准如下：..."
      },
      "observation": null,
      "tokens_used": 856,
      "latency_ms": 1890
    }
  ],
  "end_time": "2025-01-15T10:00:05Z",
  "total_tokens": 2379,
  "estimated_cost": 0.012,
  "success": true,
  "error": null
}
```

#### 可观测性的三级价值

| 级别 | 用途 | 输出形式 |
| --- | --- | --- |
| **L1 调试** | 开发时看 Agent 在想什么、哪里卡住了 | 完整 trace 日志 |
| **L2 监控** | 生产环境看成功率、延迟、成本趋势 | 监控大盘（Grafana）+ 告警 |
| **L3 迭代** | 失败样本回流到离线测试集，改进 Agent | 自动提取失败 case → 生成测试用例 |

---

### 模块 6：任务持久性

**解决什么问题**：长任务中途失败，从头再来太浪费

**Harness 做什么**：

#### 检查点（Checkpoint）机制

```python
class PersistentAgent:
    def __init__(self, checkpoint_dir="./checkpoints"):
        self.checkpoint_dir = checkpoint_dir
        self.state_store = StateStore()
    
    def run(self, task, resume_from=None):
        if resume_from:
            state = self.state_store.load(resume_from)
            start_round = state.current_round
            messages = state.messages
        else:
            start_round = 0
            messages = [system_prompt(task)]
        
        for round_idx in range(start_round, MAX_ROUNDS):
            # 检查是否有之前保存的状态
            checkpoint_path = f"{self.checkpoint_dir}/{task_id}/round_{round_idx}.json"
            
            # 如果之前跑过这一轮，跳过（断点续跑）
            if os.path.exists(checkpoint_path):
                continue
            
            try:
                thought = llm(messages)
                
                if is_final_answer(thought):
                    return thought.content
                
                action = parse_tool_call(thought)
                result = execute_tool_safely(action)
                
                messages.append(thought)
                messages.append(result)
                
                # 保存检查点
                self.state_store.save(
                    task_id, round_idx,
                    messages=messages,
                    current_round=round_idx + 1
                )
                
            except Exception as e:
                # 记录失败
                self.state_store.log_failure(task_id, round_idx, str(e))
                
                # 自动重试（最多 3 次）
                if retry_count < 3:
                    retry_count += 1
                    continue
                else:
                    # 标记任务需要人工介入
                    self.state_store.mark_human_review_needed(task_id)
                    return None
```

#### 什么时候做检查点？

| 时机 | 说明 |
| --- | --- |
| 每一轮 Tool Call 完成后 | 最细粒度，但存储开销大 |
| 每完成一个子任务后 | 粒度适中，推荐 |
| 长任务（>10 轮）的每 5 轮 | 平衡存储和恢复效率 |
| 任务进入高风险阶段前 | 比如即将执行删除操作，先存一下 |

---

## 二、四种主流 Harness 架构

### 架构选择决策树

```
你的 Agent 是哪种场景？
│
├─ 非常简单的 PoC / Demo？
│  └─→ 循环驱动型（while True）
│
├─ 生产环境的单 Agent 任务？
│  └─→ 图执行 / 状态机型（LangGraph）  ← 最主流
│
├─ 需要多个专职 Agent 协作？
│  └─→ 多智能协作型（AutoGen / CrewAI）
│
└─ 需要深度定制所有组件？
   └─→ 微内核型（自研框架）
```

### 架构 1：循环驱动型（Loop-Based）

**适用场景**：概念验证、快速 demo

```python
# 最简单的 ReAct 循环
def run_agent(task):
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    messages.append({"role": "user", "content": task})
    
    for _ in range(MAX_STEPS):
        response = llm(messages)
        
        if is_final_answer(response):
            return response.content
        
        tool_call = parse_tool_call(response)
        tool_result = execute_tool(tool_call)
        
        messages.append(response)
        messages.append({"role": "tool", "content": tool_result})
    
    return "任务超时，达到最大步数限制"
```

**优点**：极简，几十行代码
**缺点**：没有检查点、没有持久化、没有可观测性、没有安全护栏

### 架构 2：图执行 / 状态机型（Graph Stateful）

**适用场景**：生产环境、需要可靠性

用 LangGraph 的节点 + 边 + 状态：

```python
from langgraph.graph import StateGraph, END

class AgentState(TypedDict):
    messages: list
    next_step: str
    task_result: str | None

graph = StateGraph(AgentState)

# 定义节点
graph.add_node("reasoning", reasoning_node)      # 大模型思考
graph.add_node("tool_execution", tool_node)       # 执行工具
graph.add_node("final_answer", final_node)        # 最终答案

# 定义边（状态转移）
graph.add_edge("reasoning", "tool_execution")
graph.add_conditional_edges(
    "tool_execution",
    should_continue,  # 判断是继续循环还是结束
    {"continue": "reasoning", "end": "final_answer"}
)
graph.add_edge("final_answer", END)

graph.set_entry_point("reasoning")
app = graph.compile()

# 自动支持检查点、断点续跑、人工介入
```

**优点**：每一个节点都可以做检查点，支持断点续跑，可控性强
**缺点**：学习曲线稍陡

### 架构 3：微内核型（Microkernel）

**适用场景**：需要深度定制、功能高度模块化

```python
class MicrokernelHarness:
    def __init__(self):
        self.plugins = {}  # 所有功能以插件形式接入
    
    def register_plugin(self, plugin_name, plugin_instance):
        self.plugins[plugin_name] = plugin_instance
    
    def run(self, task):
        # 让插件决定流程顺序
        # Plugin A 负责记忆、Plugin B 负责工具、Plugin C 负责安全...
        memory = self.plugins["memory"].load()
        plan = self.plugins["planner"].create_plan(task, memory)
        
        for step in plan:
            tool = self.plugins["tool_router"].route(step)
            self.plugins["safety"].before_execute(tool, step)
            result = tool.execute(step)
            self.plugins["observability"].log(step, result)
            self.plugins["memory"].update(step, result)
        
        return self.plugins["memory"].get_result()
```

**优点**：高度灵活，每个组件可以独立替换
**缺点**：需要自己协调所有插件，复杂度高

### 架构 4：多智能协作型（Multi-Agent）

**适用场景**：复杂任务需要多角色分工

```python
# 三种实现风格

# 风格 A：顺序流水线（CrewAI）
crew = Crew(
    agents=[researcher, writer, reviewer],
    process=Process.Sequential  # 按顺序执行
)

# 风格 B：自由对话（AutoGen）
groupchat = GroupChat(agents=[researcher, writer, reviewer])
manager = GroupChatManager(groupchat)
researcher.initiate_chat(manager, message="帮我写一篇关于 X 的文章")

# 风格 C：树形协作（LATS）
# 主 Agent 规划多个子任务，派发给子 Agent，收集结果后综合
```

**优点**：专业分工、容错性高（一个 Agent 失败不影响其他）
**缺点**：Agent 之间的协调成本高、通信开销大

---

## 总结

### Harness 的六大模块

| 模块 | 核心功能 | 一句话价值 |
| --- | --- | --- |
| 上下文记忆 | 分层管理（工作/摘要/长期） | 防止"上下文腐烂" |
| 工具执行 | 注册/路由/安全隔离 | 让 Agent 能安全行动 |
| 规划编排 | 任务分解/多 Agent 协作 | 让复杂任务可控 |
| 安全治理 | 三层护栏（输入/执行/输出） | 防止被攻击和误操作 |
| 可观测性 | 完整 trace + 监控大盘 | 让 Agent 不再是黑盒 |
| 任务持久性 | 检查点 + 断点续跑 | 长任务失败不白跑 |

### 四种架构的选择

| 架构 | 复杂度 | 可靠性 | 灵活性 | 适用场景 |
| --- | --- | --- | --- | --- |
| 循环驱动 | ⭐ | ⭐ | ⭐⭐ | PoC、Demo |
| 图执行状态机 | ⭐⭐⭐ | ⭐⭐⭐⭐⭐ | ⭐⭐⭐ | **生产首选** |
| 微内核 | ⭐⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐⭐ | 深度定制 |
| 多智能协作 | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | ⭐⭐⭐⭐ | 复杂分工任务 |

**一句话总结**：裸的 ReAct 循环只能跑 demo。要让 Agent 真正上线，你需要给它套一个 Harness——这个外壳负责记忆、执行、规划、安全、可观测和持久化。LangGraph 式的图状态机架构是当前生产环境的主流选择，它在复杂度和可靠性之间取得了最好的平衡。