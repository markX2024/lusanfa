# Agent 技术脉络：从 Function Calling 到智能体生态

> Agent 不是"一个模型加一个 for 循环"那么简单。本文梳理 Agent 的技术全景：工具调用流程、Skills 规范、Harness 工程化外壳，以及 Agent 的核心设计哲学。

---

## 一、Agent 到底是什么？

### 一句话定义

**Agent = 大模型 + 可以行动的能力**。

纯大模型只能"生成文字"，不能"做事情"。而 Agent 可以：
- 调一个 API 查天气
- 读一个 PDF 文档
- 写一段代码并执行
- 在操作系统里移动文件

这个"行动能力"就是 Agent 和纯聊天机器人的本质区别。

### Agent 的核心循环

几乎所有 Agent 都是一个 **ReAct（Reason + Act）循环**：

```
用户给一个任务
        │
        ▼
┌─────────────────────┐
│  思考（Reason）       │  ← 大模型根据任务和上下文，决定下一步做什么
└──────────┬──────────┘
           │
           ▼
┌─────────────────────┐
│  行动（Act）         │  ← 调工具/调用 API/执行代码
└──────────┬──────────┘
           │
           ▼
┌─────────────────────┐
│  观察（Observe）      │  ← 拿到工具返回的结果
└──────────┬──────────┘
           │
           ▼
           └────→ 回到"思考"，直到任务完成
```

**这个循环会跑 N 轮**（通常 5-20 轮，每轮一个 Tool Call），直到模型判断"任务做完了"并输出最终答案。

---

## 二、Function Calling：Agent 的基石

### 什么是 Function Calling？

Function Calling 是大模型的一种特殊输出能力——**不是输出自由文本，而是输出一个结构化的 JSON，里面写清楚要调哪个函数、传什么参数**。

**示例**：
```json
{
  "name": "get_weather",
  "arguments": {
    "city": "北京",
    "date": "2025-01-15"
  }
}
```

### Function Calling 的完整流程

```
用户："明天北京天气怎么样？"
           │
           ▼
     大模型（根据 system prompt 里的工具列表）
     判断需要调 get_weather 工具
           │
           ▼
     模型输出 Function Call JSON：
     {"name": "get_weather", "arguments": {"city": "北京", "date": "2025-01-16"}}
           │
           ▼
     框架解析这个 JSON，找到对应的 Python 函数
           │
           ▼
     执行：get_weather(city="北京", date="2025-01-16")
           │
           ▼
     返回结果："北京明天晴，温度 -5~3°C"
           │
           ▼
     把结果塞回对话上下文
           │
           ▼
     大模型继续，这次它可以回答了：
     "北京明天晴，温度 -5~3°C，出门记得戴帽子哦"
```

### 工具定义的规范

给大模型"看"的工具定义，通常是这样的格式：

```json
{
  "type": "function",
  "function": {
    "name": "get_weather",
    "description": "获取指定城市指定日期的天气预报",
    "parameters": {
      "type": "object",
      "properties": {
        "city": {
          "type": "string",
          "description": "城市名称，如'北京'、'上海'"
        },
        "date": {
          "type": "string",
          "description": "日期，格式 YYYY-MM-DD"
        }
      },
      "required": ["city", "date"]
    }
  }
}
```

**关键在于 description**——大模型就是靠 description 来理解这个工具"能做什么、什么时候该用"。写不好 description，Agent 就不会正确调用工具。

### 主流模型的 Function Calling 支持

| 模型 | 原生支持 | 备注 |
| --- | --- | --- |
| GPT-4 / GPT-3.5 | ✅ | 定义清晰，JSON 输出稳定 |
| Claude 3 | ✅ | Tool Use 功能，效果好 |
| LLaMA 3 / LLaMA 3.1 | ✅ | 需用 chat template 里的 tool format |
| Mistral | ✅ | Function Calling API |
| qwen2 | ✅ | Function Call 格式 |
| 文心一言 | ✅ | 百度格式略不同 |
| 其他开源模型 | ⚠️ | 需要用特定 prompt 技巧，或用 LangChain 的 function call helper |

---

## 三、Agent 工具的分类体系

按功能分，Agent 工具可以归为几大类：

### 类别 1：信息获取类

| 工具 | 功能 | 典型实现 |
| --- | --- | --- |
| Web Search | 搜互联网 | SerpAPI、Tavily、Google Custom Search |
| RAG 检索 | 搜内部知识库 | 向量数据库 + Embedding |
| API 调用 | 调外部服务 | REST API / GraphQL |
| 数据库查询 | SQL 查数据库 | Text-to-SQL |
| 文件读取 | 读 PDF/Word/Excel | 文档解析库 + Embedding |

### 类别 2：执行操作类

| 工具 | 功能 | 典型实现 |
| --- | --- | --- |
| Python REPL | 执行 Python 代码 | subprocess + 沙箱环境 |
| Shell 执行 | 跑 Linux 命令 | subprocess（需安全沙箱） |
| 浏览器 | 模拟用户点网页 | Playwright / Selenium |
| 文件写入 | 保存代码/文档 | 直接写磁盘 |
| API 写入 | 修改外部系统数据 | REST API POST/PUT |

### 类别 3：Agent 内部协作类

| 工具 | 功能 | 典型实现 |
| --- | --- | --- |
| Task Decomposition | 把子任务分给其他 Agent | 多 Agent 框架（AutoGen / CrewAI） |
| Memory 读写 | Agent 的短期/长期记忆 | 向量数据库 + 摘要机制 |
| Human-in-the-loop | 向人类求助 | 暂停流程，等人类确认 |

### 好工具 vs 差工具

| 维度 | 好工具 | 差工具 |
| --- | --- | --- |
| 输入输出 | 清晰的结构化 JSON | 自由文本 |
| description | 具体、有边界条件 | 模糊、什么都能做 |
| 参数 | 数量少、类型明确 | 20 个可选参数 |
| 错误处理 | 返回错误码 + 可读信息 | 直接 throw exception |
| 幂等性 | 多次调用结果一致 | 调用一次产生副作用 |

---

## 四、Agent Skills：动态提示词 + 工具包

### 什么是 Skill？

**Skill = 一组工具 + 一段系统提示词 + 一个触发条件**。

打个比方：
- 大模型是你大脑的"通用智力"
- Skill 是你的"专业技能包"——比如"写论文 skill"、"做数据分析 skill"、"写代码 skill"

### Skill 的典型结构

```
Skill 名称：clinical_trial_analysis
├── 触发条件：检测到用户询问临床试验相关内容
├── 系统提示词：
│   "你是临床试验数据分析专家。用户提供的是某个 Ⅲ 期..."
├── 工具列表：
│   ├── read_excel_data  → 读 Excel 数据
│   ├── run_statistical_test → 跑统计检验
│   ├── generate_forest_plot → 生成森林图
│   └── compare_with_historical → 与历史试验对比
├── 输出模板：
│   "请按照以下结构输出：1. 基线特征 2. 主要终点 3. 安全性..."
└── 示例：(few-shot examples)
```

### Skill 为什么重要？

一个"裸"Agent（大模型 + 10 个工具）在大多数场景下表现很一般。因为：
- 大模型不知道什么时候用哪个工具
- 大模型不知道输出格式是什么
- 大模型不知道这个领域的特殊规则

加上 Skill 后：
- **触发条件**决定"什么时候激活这个 Skill"
- **系统提示词**给模型注入领域知识和角色
- **工具列表**限定了可用范围（减少选错工具的概率）
- **输出模板**保证输出格式稳定
- **few-shot examples**给模型看"正确的做法是什么"

### Skill 的加载方式

| 方式 | 说明 |
| --- | --- |
| 全部加载 | 把所有 Skill 的 prompt 和工具一次性塞给模型。简单但 context window 可能装不下 |
| 路由加载 | 先让一个"路由器"模型判断用户意图，然后只加载相关的 Skill。节省 context |
| 渐进加载 | 模型自己在思考过程中"发现"需要某个 Skill，动态加载 |

**绝大多数生产系统用路由加载**——便宜、可控、效果好。

---

## 五、Harness：Agent 的工程化外壳

### 什么是 Harness？

Harness 就是把 Agent 包装成一个可运行、可监控、可调试的工程系统的**外壳**。

你可以把它理解为大模型的"运行时"——就像 JVM 对于 Java、Go runtime 对于 Go。

### Harness 解决什么问题？

| 问题 | 没有 Harness | 有 Harness |
| --- | --- | --- |
| 工具调用异常 | 直接崩溃，任务失败 | 捕获异常 → 重试 → 降级 |
| 输出不稳定 | JSON 格式乱掉 | 解析失败 → 让模型重试 → 加格式提示 |
| 任务超时 | Agent 跑无限循环 | 设置 max_steps → 超时中断 |
| 可观测性 | 黑盒，不知道 Agent 在干什么 | 每轮思考、行动、观察都有日志 |
| 成本控制 | 不知道花了多少钱 | 每轮 token 计数 + 成本统计 |
| 回放/调试 | 出错了不知道怎么复现 | 完整 trace 记录，可以回放 |

### Harness 的典型实现

目前业界有几种主流实现路径：

#### 1. LangChain / LangGraph

LangChain 是最早的 Agent 框架之一，但早期的版本被很多人吐槽"抽象泄漏太多"。后来推出的 **LangGraph** 用图结构（节点 + 边）来描述 Agent 流程，更加可控。

```python
# LangGraph 的 Agent 定义（伪代码）
graph = StateGraph(AgentState)
graph.add_node("reason", reason_node)   # 大模型思考
graph.add_node("act", tool_node)        # 工具执行
graph.add_edge("reason", "act")         # 思考完必须行动
graph.add_conditional_edges("act", should_continue)  # 行动后判断继续还是结束
graph.set_entry_point("reason")
app = graph.compile()
```

#### 2. AutoGen（微软）

AutoGen 走的是**多 Agent 对话**路线——多个 Agent 像人类开会一样互相讨论：

```python
user_proxy = AutoGen.UserProxyAgent("user_proxy")
coder = AutoGen.AssistantAgent("coder", system_message="你是代码专家...")
reviewer = AutoGen.AssistantAgent("reviewer", system_message="你是代码审查专家...")

groupchat = GroupChat(agents=[user_proxy, coder, reviewer], max_round=10)
manager = GroupChatManager(groupchat)

# 启动对话
user_proxy.initiate_chat(manager, message="帮我写一个冒泡排序")
```

#### 3. CrewAI

CrewAI 用**角色定义**来搭建多 Agent 系统：

```python
crew = Crew(
    agents=[
        Agent(name="researcher", role="研究员", tools=[search_api]),
        Agent(name="writer", role="写作者", tools=[write_doc]),
        Agent(name="reviewer", role="审稿人", tools=[critique_doc]),
    ],
    tasks=[...],
    process=Process.Sequential  # 按顺序执行
)
```

#### 4. LATS / 自研框架

LATS（Language Agent Tree Search）用**蒙特卡洛树搜索**来替代简单的 ReAct 循环——让 Agent 能"往回退"，尝试多个不同的行动路径。

很多团队也选择自研——因为 Agent 的核心逻辑其实就是一个状态机，复杂度并不高，自研的好处是完全可控，没有框架的抽象泄漏。

---

## 六、Agent 的设计哲学总结

### 设计原则 1：让模型做它擅长的事

| 模型擅长 | 模型不擅长 |
| --- | --- |
| 自然语言理解 | 精确数学计算 |
| 模式匹配和分类 | 长时间精确记忆 |
| 生成结构化 JSON | 复杂嵌套逻辑 |
| 从 few-shot 例子学习 | 处理长逻辑链 |

**不要让 Agent 做精确计算**——让它调用 Python 工具。不要让 Agent 处理 10 步以上的逻辑链——拆成多个小步骤。

### 设计原则 2：Prompt 比工具更重要

一个写得好的 Prompt，可以让一个普通模型做出不错的 Agent；一个写得差的 Prompt，再好的工具框架也白搭。

Prompt 的关键要素：
- **角色设定**：你是谁
- **任务目标**：要做什么
- **工具使用规则**：什么时候用什么工具，怎么用
- **输出格式**：最后输出应该长什么样
- **错误处理**：工具失败时怎么办

### 设计原则 3：容错设计

Agent 一定会犯错误。好的 Agent 系统**预期错误、处理错误、从错误中恢复**：

- 工具调用失败 → 重试（加个 retry decorator）
- JSON 解析失败 → 加格式提示让模型再输出一次
- Agent 陷入循环 → 设置 max_steps，超过就强制结束
- 输出不确定 → 让模型自己做一次"自查"

### 设计原则 4：可观测性

Agent 的每一步都要记录。不仅是 debug 需要，训练也需要——**好的 trace 数据 = 好的 SFT 训练数据**。

生产系统里，每一轮 ReAct 循环应该记录：
- 思考过程（reasoning）
- Action（工具名 + 参数）
- Observation（工具返回值）
- Token 用量
- 耗时
- 是否成功

---

## 总结

Agent 技术的完整地图：

```
┌─────────────────────────────────────────────────────────┐
│                    Agent 技术全景                         │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  ┌─────────┐    ┌───────────┐    ┌───────────┐        │
│  │大模型    │───▶│Function   │───▶│工具执行    │        │
│  │(LLM)    │    │Calling     │    │(Tools)     │        │
│  └────┬────┘    └───────────┘    └─────┬─────┘        │
│       │                                │                │
│       ▼                                ▼                │
│  ┌─────────┐    ┌───────────┐    ┌───────────┐        │
│  │ReAct    │    │Skills     │    │Harness     │        │
│  │循环     │    │(Prompt +  │    │(工程化外壳) │        │
│  │         │    │ Tool包)   │    │             │        │
│  └─────────┘    └───────────┘    └───────────┘        │
│                                                         │
│  ┌─────────────────────────────────────────────────┐   │
│  │                多 Agent 协作                       │   │
│  │     AutoGen / CrewAI / 自研多 Agent 框架          │   │
│  └─────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────┘
```

**一句话总结**：Agent = 大模型（大脑）+ Function Calling（和外界交互的方式）+ ReAct 循环（工作模式）+ Tools（行动能力）+ Skills（专业技能）+ Harness（工程化外壳）。每一层都很重要，缺了任何一层，Agent 要么做不了事，要么做不稳。