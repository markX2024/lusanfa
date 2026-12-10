# Agent JSON 输出丢失：四大根因与完整解法

> 你在 System Prompt 里写了 3 遍"必须输出 JSON"，API 参数也设了 `response_format: json_object`，但 Agent 还是时不时给你返回一段自然语言。这不是模型不听话——是有更深层的原因。本文彻底讲透 Agent JSON 输出丢失的四大根因 + 对应解法。

---

## 问题现象

```python
# 你以为的（理想情况）
response = client.chat.completions.create(
    model="gpt-4",
    messages=messages,
    response_format={"type": "json_object"},
)
json_data = json.loads(response.choices[0].message.content)  # 成功！

# 实际的（生产中每隔 10-20 次就来一次）
try:
    json_data = json.loads(response.choices[0].message.content)
except json.JSONDecodeError as e:
    # 崩溃！Agent 返回了一段自然语言：
    # "好的，根据你的需求，我分析了以下内容..."
    print(f"JSON 解析失败: {e}")
```

**间隔性出现 + 设置了 response_format 但没用**——这两个特征基本锁定了：不是模型本身的问题，是 Agent 工作流的问题。

---

## 根因 1：上下文窗口的"隐形污染"（最常见，占 60%+）

### 现象

Agent 每轮都会把**所有历史消息**塞回上下文：

```python
# Agent 的 messages 列表会无限增长
messages = [
    {"role": "system", "content": "你必须输出 JSON..."},  # 第 1 轮
    {"role": "user", "content": "帮我分析 X"},
    {"role": "assistant", "content": "好的，我需要先查一下..."},  # 第 2 轮：自然语言！
    {"role": "tool", "content": "查询结果是..."},  # 工具返回也塞进去
    {"role": "assistant", "content": "根据查询结果..."},  # 第 3 轮：又是自然语言
    # ... 第 4、5、6 轮越来越长
]
```

当上下文累积到一定程度时：
- System Prompt 里关于"必须输出 JSON"的指令被**稀释**了
- 上下文里最近出现的是**自然语言格式**（工具报错、中间推理、之前的自然语言回复）
- 模型生成下一个 token 时，会**模仿上下文里最近的格式**——自然语言

### 验证方法

对比**成功请求**和**失败请求**的上下文长度：
```python
for trace in agent_traces:
    if trace.success:
        print(f"成功: context_len={trace.context_tokens}, rounds={trace.tool_calls}")
    else:
        print(f"失败: context_len={trace.context_tokens}, rounds={trace.tool_calls}")
```

大概率你会看到：**失败请求的上下文 token 数显著高于成功请求**。

### 解法

#### 方案 A：结构化记忆摘要（推荐）

不要无限堆砌原始对话，每 N 轮把历史压缩成固定格式的 JSON 摘要：

```python
# 每 3 轮做一次结构化摘要
def summarize_history(messages, round_count):
    if round_count % 3 != 0:
        return messages
    
    # 调用一次小模型做摘要，强制输出 JSON
    summary_prompt = f"""
    以下是 Agent 的历史对话，请总结为 JSON 格式：
    原始对话：{extract_recent_rounds(messages, 3)}
    
    请输出严格的 JSON：
    {{
      "history_summary": "用户的核心需求是什么，之前做了什么",
      "tool_results": [
        {{"tool_name": "xxx", "key_findings": ["发现1", "发现2"]}}
      ],
      "pending_tasks": ["还需要做什么"]
    }}
    """
    
    summary = call_small_llm(summary_prompt, force_json=True)
    return [
        messages[0],  # 保留 System Prompt
        {"role": "user", "content": summary},  # 用摘要替换历史
        messages[-1],  # 保留最新的工具返回
    ]
```

**关键**：摘要本身就是 JSON，让模型始终处于"格式正确的氛围"中。

#### 方案 B：上下文裁剪（简单但粗暴）

```python
def trim_context(messages, max_tokens=6000):
    # 保留 System Prompt + 最近 N 轮
    total = count_tokens(messages[0]["content"])
    recent = []
    for msg in reversed(messages[1:]):
        total += count_tokens(msg["content"])
        if total > max_tokens:
            break
        recent.insert(0, msg)
    return [messages[0]] + recent
```

**注意**：裁剪时不能丢 System Prompt！否则模型会彻底忘记格式要求。

#### 方案 C：用 LLM 原生的 JSON Mode

GPT-3.5/4 的 JSON Mode 和 `response_format` 参数实际上是两层保障：
- `response_format`：API 层面约束，模型**被强制**输出 JSON
- `json_mode`：模型层面，训练时就对齐了"用户要 JSON 时就输出 JSON"

但注意：**JSON Mode 也会被上下文污染**——它只是"更倾向于输出 JSON"，不是 100% 保证。

---

## 根因 2：Function Call 与 JSON 输出的"协议冲突"

### 现象

主流模型在执行 Function Call（工具调用）时，**会覆盖你的格式要求**：

```
你设置了：response_format = json_object

但 Agent 判断需要调用工具时，模型实际输出的是：
{
  "tool_calls": [{
    "function": {
      "name": "get_weather",
      "arguments": "{\"city\": \"北京\"}"
    }
  }]
}

注意：arguments 里又套了一层 JSON 字符串！这就是"混合体"！
```

更糟的情况：模型**不确定**要不要调工具（比如"工具幻觉"），它会输出一个既不是 tool_call、也不是纯 JSON 的东西：
```
"根据天气情况...（后面跟着一段自然语言，中间可能夹了个 JSON 片段）"
```

### 解法

#### 方案 A：在 System Prompt 里明确"协议边界"

```
# System Prompt 的关键段落：

你是一个智能 Agent，有两种工作模式：

## 模式 1：需要调用工具
当任务需要外部信息时，输出 Function Call 格式：
{"tool_calls": [{"function": {"name": "xxx", "arguments": {...}}}]}

## 模式 2：任务已完成
当你可以直接回答用户时，输出纯 JSON：
{"final_answer": {...}}

## 关键规则
- 两种模式**绝对不能混合**
- 不能同时输出 tool_calls 和 final_answer
- 如果不确定该用哪种模式，**先输出 Function Call 确认一下**
```

#### 方案 B：解析失败时用"修复式重试"

**不要简单重试原始输入**——模型大概率还会犯同样的错。而是：

```python
def safe_json_response(agent_response, max_retries=2):
    content = agent_response.content
    try:
        return json.loads(content)
    except json.JSONDecodeError:
        pass  # 第一次失败
    
    # 修复式重试：把报错的内容喂回去，让模型修正
    for retry in range(max_retries):
        fixed_prompt = f"""
        你上一次的输出不是合法的 JSON。请仅输出一个纯 JSON 对象，
        不要包含任何其他文字（不要解释、不要 markdown、不要 ``` 标记）。
        
        以下是你刚才的输出，需要修正：
        {content}
        """
        
        new_response = call_llm(
            messages=[{"role": "user", "content": fixed_prompt}],
            response_format={"type": "json_object"},
        )
        content = new_response.content
        try:
            return json.loads(content)
        except json.JSONDecodeError:
            continue
    
    raise Exception(f"JSON 修复重试 {max_retries} 次后仍然失败")
```

**成功率极高**——因为模型其实知道正确答案是什么，只是格式错了。提示它"修一下格式"就行。

---

## 根因 3：复杂推理下的"自回归断裂"

### 现象

大模型是**逐 token 生成**的。在生成 JSON 时：

```
正常情况：  {"query": "帮我分析...", "result": {"a": 1, "b": 2}}
                                                         ↑ 第 100 个 token
                                                         ↑ 第 101 个 token（多打了一个逗号）
错误情况：  {"query": "帮我分析...", "result": {"a": 1, "b": 2,}}
                                                         ↑ 从此之后所有 token 都在错误的路径上
```

**一个微小的标点错误（漏引号、多逗号、少括号）会导致后续所有 token 沿着错误路径延续**——因为模型根据已生成的内容预测下一个 token，前面错了后面全错。

### 为什么是"间隔性"出现？

**失败的请求通常涉及更长、更复杂的推理链**——token 生成越长，出错概率越大。比如：
- 简单查询："今天天气" → JSON 生成 10 个 token 就结束了，很难错
- 复杂分析："帮我对比 3 个试验的入排、推荐方案、安全性，然后给出建议" → JSON 可能要生成 300-500 个 token，中间出错的概率大 10-50 倍

### 解法

#### 方案 A：两步走——推理和格式化解耦（最稳定）

```python
# 第一步：让模型自由推理，不管格式
thinking = call_llm(
    messages=messages,
    response_format=None,  # 不限制格式，让模型想清楚
    temperature=0.3,       # 低温度，保证推理稳定
)

# 第二步：用一个专门的"格式化器"把思考结果包成 JSON
json_prompt = f"""
请将以下内容整理为严格的 JSON 格式，不要添加任何额外内容：

{thinking.content}

要求：
- 输出必须是合法的 JSON，字符串用双引号包裹
- 不要包含 markdown 标记（不要 ``` 或 ```json）
- 不要有注释
"""

json_result = call_llm(
    messages=[{"role": "user", "content": json_prompt}],
    response_format={"type": "json_object"},
)
final_data = json.loads(json_result.content)
```

**代价**：多一次 API 调用。但换来的是近乎 100% 的 JSON 正确率。

#### 方案 B：客户端容错修复（兜底）

即使模型输出了残缺的 JSON，客户端也可以尝试"救一下"：

```python
import json
import re

def safe_json_loads(raw_text):
    try:
        return json.loads(raw_text)
    except json.JSONDecodeError:
        pass
    
    # 尝试提取文本中第一个合法 JSON
    # 策略：找 { 和 }，尝试配对
    for match in re.finditer(r'\{.*?\}', raw_text, re.DOTALL):
        candidate = match.group()
        try:
            return json.loads(candidate)
        except json.JSONDecodeError:
            continue
    
    # 尝试修复常见错误
    fixed = raw_text
    # 去掉尾部多余的逗号
    fixed = re.sub(r',\s*([}\]])', r'\1', fixed)
    # 给缺失的引号补上
    fixed = re.sub(r'([{,]\s*)(\w+)(\s*:)', r'\1"\2"\3', fixed)
    
    try:
        return json.loads(fixed)
    except json.JSONDecodeError:
        pass
    
    raise ValueError("无法从文本中提取有效 JSON")
```

#### 方案 C：约束解码（最彻底但成本高）

从工程上修改模型的解码过程——生成 JSON 时，**只允许生成合法的 JSON token 序列**：

```python
# 使用 llama.cpp 或 vLLM 的约束解码
from vllm import LLM, SamplingParams
from vllm.sampling_params import GuidedSamplingParams

sampling_params = GuidedSamplingParams(
    max_tokens=1000,
    json_schema={
        "type": "object",
        "properties": {
            "final_answer": {"type": "string"},
            "confidence": {"type": "number"}
        },
        "required": ["final_answer", "confidence"]
    }
)
```

**约束解码**：模型在每个解码位置只能选择符合 JSON 语法的 token，从根本上杜绝非法输出。但需要：
- 自己部署模型（不能用 OpenAI API）
- 定义完整的 JSON Schema
- 推理速度略慢（每个 token 都要检查是否合法）

---

## 根因 4：流式传输（Stream）的截断问题

### 现象

```python
# 你用了流式模式
stream = client.chat.completions.create(
    model="gpt-4",
    messages=messages,
    stream=True,
    response_format={"type": "json_object"},
)

full_content = ""
for chunk in stream:
    full_content += chunk.choices[0].delta.content

# 网络抖动导致最后一个 chunk 丢失
# full_content 可能变成：
# '{"query": "...", "result": ...'  ← 少了最后的 }
# 或者：
# '{"query": "...", "result": ..., "confidence": 0.95'  ← 同样少了闭合
```

### 解法

#### 方案 A：流式拼接时做完整性检查

```python
class JsonStreamCollector:
    def __init__(self):
        self.buffer = ""
        self.brace_count = 0
    
    def append(self, delta):
        if delta is None:
            return
        self.buffer += delta
        for ch in delta:
            if ch == '{':
                self.brace_count += 1
            elif ch == '}':
                self.brace_count -= 1
    
    def is_complete(self):
        return self.brace_count == 0 and self.buffer.strip().startswith('{')
    
    def get_result(self, timeout=2):
        import time
        start = time.time()
        while not self.is_complete() and time.time() - start < timeout:
            pass  # 等待更多 chunk
        return self.buffer

# 使用
collector = JsonStreamCollector()
for chunk in stream:
    collector.append(chunk.choices[0].delta.content)

if collector.is_complete():
    data = json.loads(collector.buffer)
else:
    # 超时了，重试非流式模式
    full_response = call_llm(..., stream=False)
    data = json.loads(full_response)
```

#### 方案 B：重试时清除流式缓存

如果流式失败了，**绝对不能在同一个 buffer 上继续**——必须从头再来：

```python
def safe_streaming_call(messages, max_retries=2):
    for retry in range(max_retries + 1):
        full_content = ""  # 每次重试清空！
        stream = client.chat.completions.create(
            model="gpt-4",
            messages=messages,
            stream=True,
            response_format={"type": "json_object"},
        )
        for chunk in stream:
            if chunk.choices[0].delta.content:
                full_content += chunk.choices[0].delta.content
        
        try:
            return json.loads(full_content)
        except json.JSONDecodeError:
            if retry < max_retries:
                continue
            raise
```

---

## 终极兜底策略：修复式重试

不管哪种根因导致的 JSON 丢失，**修复式重试**都是最高性价比的解法：

```python
def robust_agent_call(messages, force_json=True, max_repair_attempts=2):
    """
    生产环境标准 Agent 调用
    """
    # 第一次调用
    response = call_llm(
        messages=messages,
        response_format={"type": "json_object"} if force_json else None,
    )
    
    content = response.content
    
    # 尝试直接解析
    try:
        return json.loads(content)
    except json.JSONDecodeError:
        pass
    
    # 修复式重试
    for attempt in range(max_repair_attempts):
        repair_prompt = f"""
        你上一次的输出不是合法的 JSON。请将其修正为严格合法的 JSON。
        
        规则：
        1. 仅输出 JSON 对象，不要有 markdown 标记、解释或注释
        2. 所有字符串用双引号包裹
        3. 最后一个键值对后面不能有逗号
        4. 确保 {{ 和 }} 数量匹配
        
        待修正内容：
        ---
        {content}
        ---
        """
        
        repair_response = call_llm(
            messages=[{"role": "user", "content": repair_prompt}],
            response_format={"type": "json_object"},
        )
        
        content = repair_response.content
        try:
            return json.loads(content)
        except json.JSONDecodeError:
            continue
    
    # 最终失败，把原始内容返回让上层决定
    return {"raw_output": content, "parse_error": True}
```

---

## 总结

| 根因 | 占比 | 解法优先级 | 推荐方案 |
| --- | --- | --- | --- |
| 上下文隐形污染 | ~60% | 高 | 结构化摘要 + 上下文裁剪 |
| Function Call 协议冲突 | ~20% | 中 | System Prompt 明确边界 + 修复式重试 |
| 复杂推理自回归断裂 | ~15% | 中 | 两步走（推理 + 格式化解耦） |
| 流式传输截断 | ~5% | 低（但容易被忽略） | 完整性检查 + 重试清缓存 |

**一句话总结**：JSON 输出丢失不是"模型不听话"，而是 Agent 工作流设计有漏洞。最核心的修复是**控制上下文长度**和**解耦推理与格式化**，再加一个**修复式重试**兜底——这三件事做了，JSON 稳定性从 ~90% 能提升到 ~99%+。