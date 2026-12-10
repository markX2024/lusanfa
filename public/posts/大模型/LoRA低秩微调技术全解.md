# LoRA：大模型低秩微调技术全解

> 微调 70B 参数的 LLaMA 3 需要几张 A100？用 LoRA，**一张 24GB 的消费级显卡就够**。本文用数学推导 + 代码实现讲清楚 LoRA 的本质。

---

## 问题背景：全参数微调太贵了

### 为什么需要微调？

预训练大模型（比如 LLaMA 3、Mistral）学到了通用的语言能力、逻辑、常识。但在**垂直场景**下（法律、医疗、金融、特定代码库），它的知识不够专业，或者输出格式不稳定。这时候需要**微调**——用领域数据让模型"学会"这个场景的特殊能力。

### 全参数微调的代价

全参数微调（Full Fine-tuning）就是**把模型所有参数都重新训练一遍**。以 7B 的 LLaMA 2 为例：

| 项目 | FP16 | BF16 |
| --- | --- | --- |
| 模型参数 | 14GB | 14GB |
| 优化器状态（Adam） | 56GB | 28GB |
| 梯度 | 14GB | 7GB |
| **合计** | **84GB** | **49GB** |

7B 模型全参数微调就需要 ~50GB 显存。70B 模型呢？FP32 精度下需要 **1.4TB**——约 18 张 80GB 的 A100。

这对于绝大多数团队来说**完全不可行**。LoRA 就是为了解决这个问题。

---

## 一、LoRA 的核心思想

### 一句话本质

**冻结原始权重 W，只训练一个"低秩更新矩阵 ΔW = BA"，其中 B 是 r×d_low，A 是 d_low×r，r 远小于 d。**

### 数学形式

假设一个全连接层的原始权重是 W（形状 d×k）：

**全参数微调**：
```
W_new = W + ΔW
```
其中 ΔW 是完整的 d×k 矩阵，有 d×k 个参数要训练。

**LoRA**：
```
W_new = W + B·A
```
其中：
- B 的形状是 d × r
- A 的形状是 r × k
- r 是一个**很小的数**（通常 4-64）

**LoRA 新增的参数量**：`d×r + r×k = r × (d + k)`

以 LLaMA 2 7B 的注意力投影矩阵为例，d=k=4096：

| 方案 | 新增参数量 | r 的设置 |
| --- | --- | --- |
| 全参数 | 4096 × 4096 = **16,777,216** | - |
| LoRA (r=8) | 8 × (4096 + 4096) = **65,536** | 是全参数的 **0.39%** |
| LoRA (r=64) | 64 × (4096 + 4096) = **524,288** | 是全参数的 **3.1%** |

**节省了 97%-99% 的微调参数**。

### 直觉：为什么低秩就够了？

LoRA 论文《LoRA: Low-Rank Adaptation of Large Language Models》的核心观察：

> 在微调任务上，模型学到的权重更新量 ΔW 有**非常低的有效秩**。

什么意思？意思是微调时，模型真正要改的方向其实只有很少几个维度。打个比方：

- 预训练模型是一个**经验丰富的厨师**，会做各种菜
- 现在要让他**只做川菜**（微调），他需要改动的不是"重新学做饭"，而是只需要调整几个**关键参数**：辣度、麻度、油的用量
- LoRA 的低秩 r 就是这几个"关键参数"的数量

所以 LoRA 不是一种近似技巧，而是**它本身就是在利用微调数据的低秩特性**。

---

## 二、LoRA 具体怎么加在 Transformer 上？

### 加在哪？

LoRA 论文建议加在以下几个权重矩阵上：

| Transformer 组件 | 权重矩阵 | 是否加 LoRA | 理由 |
| --- | --- | --- | --- |
| Q 投影 | W_Q | ✅ | 注意力最敏感的部分 |
| K 投影 | W_K | ✅ | 同上 |
| V 投影 | W_V | ✅ | 同上 |
| O 投影 | W_O | ✅ | 同上 |
| FFN 的 W₁ | ✅ | 中等敏感 |
| FFN 的 W₂ | ✅ | 中等敏感 |
| 词嵌入矩阵 | W_embed | ❌ | 太大，且改动全局语义风险高 |
| LayerNorm | γ, β | ❌ | 参数太少，直接全参数微调 |
| 输出头 | W_output | ⚠️ | 可加，但有时直接微调效果更好 |

### 数学推导：Q 投影加上 LoRA

原始 Q 投影：
```
Q = X · W_Q
```

加上 LoRA 后：
```
Q = X · (W_Q + B_Q · A_Q)
```

训练时：
- W_Q **冻结**（不参与梯度计算）
- B_Q 和 A_Q **训练**

反向传播时，梯度只流过 B_Q 和 A_Q：
```
∂L/∂B_Q = ∂L/∂Q · A_Qᵀ
∂L/∂A_Q = B_Qᵀ · ∂L/∂Q
```

**注意**：前向传播中 LoRA 是 `X · W_Q + X · B_Q · A_Q = X · W_Q + (X · B_Q) · A_Q`。为了高效计算，可以先算 `X · B_Q`（d → r），再算 `(X · B_Q) · A_Q`（r → d）——中间的 r 很小，所以这个乘法很快。

### QKV 的 LoRA 可以进一步合并

很多实现中，为了效率，会把 QKV 的 LoRA 合并成一个大矩阵：

```
原始：
  W_qkv = concat(W_Q, W_K, W_V)   # 形状 [d, 3d]

LoRA 版：
  W_qkv_lora = W_qkv + B_qkv · A_qkv   # B_qkv: [d, r], A_qkv: [r, 3d]
```

这样一次矩阵乘法就把 Q、K、V 都算完了。

---

## 三、LoRA 的代码实现

### 核心类（PyTorch）

```python
import torch
import torch.nn as nn
import torch.nn.functional as F

class LoRALayer(nn.Module):
    def __init__(self, in_features, out_features, rank=4, alpha=1.0):
        super().__init__()
        self.original_layer = None
        self.original_weight = None
        
        self.B = nn.Parameter(torch.zeros(out_features, rank))
        self.A = nn.Parameter(torch.randn(rank, in_features) * 0.01)
        self.scaling = alpha / rank
    
    def forward(self, x):
        return F.linear(x, self.original_weight) + F.linear(x, self.B @ self.A) * self.scaling


def apply_lora_to_model(model, rank=8, target_modules=["q_proj", "k_proj", "v_proj", "o_proj"]):
    for name, module in model.named_modules():
        for target in target_modules:
            if name.endswith(target) and isinstance(module, nn.Linear):
                lora = LoRALayer(module.in_features, module.out_features, rank=rank)
                lora.original_weight = module.weight.data.clone()
                lora = lora.to(module.weight.device)
                
                parent_name = ".".join(name.split(".")[:-1])
                parent = model.get_submodule(parent_name)
                setattr(parent, name.split(".")[-1], lora)
                
                print(f"Applied LoRA to {name} (rank={rank})")
                break
```

### 使用 peft 库（实际生产用这个）

实际上没有人手写 LoRA，都用 HuggingFace 出的 **peft** 库：

```python
from transformers import AutoModelForCausalLM, AutoTokenizer
from peft import LoraConfig, get_peft_model

model = AutoModelForCausalLM.from_pretrained("meta-llama/Llama-2-7b-hf")

lora_config = LoraConfig(
    r=8,                      # LoRA 秩
    lora_alpha=16,            # 缩放系数
    target_modules=["q_proj", "v_proj"],  # 加在哪些层
    lora_dropout=0.05,
    bias="none",
    task_type="CAUSAL_LM",
)

model = get_peft_model(model, lora_config)

model.print_trainable_parameters()
# trainable params: 4,194,304 || all params: 6,742,609,920 || 
# trainable%: 0.0622
```

**只有 0.06% 的参数需要训练**！

### 显存对比

| 方案 | 7B LLaMA 2 微调显存 | 可运行硬件 |
| --- | --- | --- |
| 全参数 FP32 | ~56GB | 2×A100 80GB + ZeRO |
| 全参数 BF16 | ~28GB | 1×A100 80GB |
| LoRA (r=8) BF16 | **~4GB** | **1×RTX 3090/4090 24GB** |

**一张消费级显卡就能微调 70B 模型（量化后 + LoRA）**——这在 LoRA 出现之前是不可想象的。

---

## 四、LoRA 的推理：怎么合并权重？

### 两种方式

LoRA 训练出来了，推理时怎么办？

#### 方式 1：动态加载 LoRA 权重

推理时把原始模型和 LoRA 的 B、A 矩阵分别加载，前向传播时加上去。

**优点**：可以同时加载多个 LoRA adapter，根据需要切换（比如一个法律 adapter、一个医疗 adapter）
**缺点**：需要 LoRA 框架支持，有少量额外计算开销

#### 方式 2：合并到原始权重（fuse）

推理前把 LoRA 权重合并进原始权重：

```
W_fused = W + B·A
```

然后把原来的 LoRA 层去掉，直接用合并后的权重。

**优点**：推理速度和原始模型完全一样，没有任何额外开销
**缺点**：一旦合并就没法拆了（除非重新加载原始权重 + LoRA 权重）

peft 库用一行代码就能切换：
```python
model.merge_and_unload()  # 合并到权重里
model.unload_and_merge()  # 把 LoRA 权重卸下来（用于切换 adapter）
```

### LoRA adapter 的大小

一个 LoRA adapter 通常只有几 MB 到几十 MB：

| 模型 | LoRA 配置 | adapter 文件大小 |
| --- | --- | --- |
| LLaMA 2 7B, r=8 | q_proj, v_proj | ~4MB |
| LLaMA 2 70B, r=8 | q_proj, k_proj, v_proj, o_proj | ~80MB |

**可以存几百个 adapter 在硬盘上，按需加载**。这就是为什么 LoRA 在生产中如此流行——你可以维护一个通用基座模型，然后为每个垂直场景做一个几百 MB 的小 adapter，成本极低。

---

## 五、LoRA 的变体

LoRA 论文发表后，出现了很多变体，解决各种特定问题：

### QLoRA：量化 + LoRA

**问题**：LoRA 已经把训练显存从 56GB 降到 4GB 了，但加载原始模型还是要 14GB（FP16）。如果是 70B 模型，FP16 加载就要 140GB。

**解法**：把原始模型权重量化到 4-bit（用 NF4 量化），这样 7B 模型只需要 ~4GB 显存加载原始权重，加上 LoRA 训练的开销，**一张 24GB 的卡就能微调 70B 模型**。

QLoRA 2023 年发表，直接引爆了消费级微调市场。

### DoRA：Weight-Decomposed Low-Rank Adaptation

**问题**：LoRA 是对权重的加法更新，但实际发现很多场景下，权重的**方向变化**比**幅度变化**更重要。

**解法**：把原始权重分解成"方向"和"幅度"两部分，LoRA 分别更新它们。实验显示 DoRA 在很多任务上比 LoRA 效果略好，但训练速度稍慢。

### LoRA-GA：Gradient-based Adaptive rank Allocation

**问题**：所有层用同一个 rank r 不一定最优——有的层对微调更敏感，需要更大的 rank；有的层不太敏感，小 rank 就够。

**解法**：根据梯度大小自动分配每层的 rank——梯度大的层给更大的 rank。效果等价于手动调 rank，但省了手动调的时间。

### AdaLoRA

类似 LoRA-GA，也是自动分配 rank。核心思想：先用大 rank 跑，然后根据重要性剪枝，剪掉不重要的维度，最终得到一个更小但同样有效的 LoRA adapter。

---

## 六、LoRA 的边界：什么时候 LoRA 不够用？

LoRA 虽然好，但不是万能的。以下场景可能需要考虑其他方案：

### 场景 1：模型能力需要大幅提升

LoRA 的本质是**小幅调整**——低秩更新的表达能力有限。如果你的微调目标是让模型学会一项全新的、预训练时完全没见过的能力，可能需要用 **SFT（监督微调）全参数** 或者至少用更大的 rank（比如 r=256+）。

### 场景 2：需要多任务联合微调

如果同时在 5 个以上不同任务上微调，LoRA 可能无法同时学好所有任务的特征——毕竟它的容量有限。此时可能需要 **DoRA** 或者**多 LoRA adapter + 路由**的方案。

### 场景 3：需要对齐（RLHF / DPO）

LoRA 可以配合 RLHF/DPO 用（peft 库支持），但**对齐任务**通常需要更多参数来学习人类偏好的复杂分布。实际中常用的方案是：**LoRA 做 SFT，然后 LoRA + PPO 做 RLHF**。

### 场景 4：蒸馏

如果你想把 70B 的模型能力压缩到 7B，LoRA 做不到——蒸馏是一个复杂的损失函数设计问题，通常需要全参数微调或者配合 LoRA 的蒸馏方案（Distil-LoRA）。

---

## 总结

| 维度 | LoRA 的答案 |
| --- | --- |
| 解决什么问题 | 全参数微调太贵 |
| 核心思路 | 冻结原始权重，只训练低秩更新 B·A |
| 新增参数量 | r × (d + k)，通常是全参数的 1%-3% |
| 显存节省 | 训练显存降 90%+，一张消费级卡就能微调 70B |
| 推理开销 | 可合并到原始权重，零开销 |
| 生产优势 | 一个基座 + 多个几百 MB 的 adapter，按需切换 |
| 边界 | 需要大幅提升模型能力时不够用 |

**一句话**：LoRA 让微调从"只有大公司玩得起"变成了"每个开发者都能上手"。peft 库 + QLoRA 量化，一张 3090 就能微调 70B 模型——这在 2022 年之前是不可想象的。

如果你的任务不需要改变模型的核心能力结构，只是让它**在已有能力的基础上更适应某个场景**，LoRA 几乎是你唯一需要考虑的方案。