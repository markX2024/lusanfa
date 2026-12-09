const fs = require('fs');

const content = `# 从 CRUD 到领域建模：让代码说业务的语言

业务跑了两年，系统越来越重。订单服务里塞了评价、发票、保险、优惠券核销；仓储模块里混着拣货、打包、面单打印和售后补寄。改一个 \`order_status\` 的枚举值，测试同学要回归八个页面，开发要合并五个分支，上线前夜战战兢兢地等灰度数据。

这不是谁写得不好——团队从第一天起就用上了分层架构、单元测试和 CI 流水线。问题出在：**我们的代码在说技术的语言，不是在说业务的语言。**

本文记录我们在一个中型电商履约系统中的一次重构实践，以及重构后遇到的一个意外问题——如何精确记录用户对领域对象的每一次操作。

## 最初的样子：CRUD 的便利与代价

系统的骨架很典型：Controller 接收 HTTP 请求 -> Service 串起几步业务 -> DAO 直接操作数据库。每一层分工明确，职责单一。

订单对象长这样：

\`\`\`java
class Order {
    Long id;
    Long userId;
    BigDecimal amount;
    Integer status;
    Integer paymentType;
    Long addressId;
    String remark;
    // ... 还有十几个字段
}
\`\`\`

字段加了就加了，Service 方法里 \`updateOrderStatus(id, newStatus)\` 改起来也快。直到有一天，运营问：退款中的订单还能改地址吗？于是你在 Service 里加了一个 \`if (status != REFUNDING)\`。接着又有人问：那已发货的订单呢？——再补一个 \`|| status == SHIPPED\`。

三个月后，\`orderService.java\` 有 2000 行，任何一段判断都可能影响到另一条业务线。新同学接手时，翻遍代码也搞不清楚：究竟什么状态才能做什么事。

这就是 Eric Evans 在 2003 年就说过的**贫血模型**：对象只装数据，不装行为。业务规则散落在各个 Service 方法里，随着迭代不断腐化。

## 问题的本质：两个层面的错配

我们后来总结，症状背后其实有两个层面的问题：

**一是模块划分的维度错了。** 我们按技术分层（Controller / Service / DAO），而不是按业务能力切分。订单、支付、履约、售后本是四个不同的业务关注点，却因为共享一张 \`order\` 表被拧在一起。

**二是模型表达力不够。** \`Integer status\` 无法告诉你退款中和已关闭有什么区别；\`List<OrderItem>\` 里的每件商品是独立的、还是和订单整体有某种一致性约束，代码里没有体现——只能靠 Service 层的 if-else 默默守护。

而这两件事，DDD 恰好提供了一套完整的答案。

## DDD 的两层武器

领域驱动设计的工具箱可以粗略分成两层。

### 战略层：怎么切分业务

DDD 中最核心的概念可能是**限界上下文（Bounded Context）**。你可以把它理解为一个业务上的"细胞膜"——膜内的概念有精确定义，膜外的东西要进膜，得通过某种显式的适配。

我们的履约系统最终切出了七个上下文：

- **订单上下文**：负责订单生命周期、状态流转、金额计算
- **库存上下文**：负责 SKU 维度的预占和核销
- **履约上下文**：负责波次、拣货、打包、出库
- **售后上下文**：负责退款、换货、补寄
- **地址上下文**：负责地址校验、区域划分、合流规则
- **消息上下文**：负责给用户和内部系统发通知
- **凭证上下文**：负责各种券和积分

每个上下文独立部署为一个服务，拥有独立的数据库，通过事件或开放接口与其他上下文交互。

划上下文的过程没有教科书，但我们实践下来觉得有效的几个启发式：

1. 从产品经理嘴里听他们怎么讲业务——他们的术语就是你的通用语言
2. 找"强变点"——变化频繁的逻辑集中在一起，天然适合成为上下文
3. 用一句话说清这个上下文是干什么的——说不清就说明边界还没找准

### 战术层：上下文内部怎么组织

在一个上下文内部，DDD 提供了一套建模工具：

- **实体（Entity）**：有唯一标识的对象，比如一个订单
- **值对象（Value Object）**：没有标识、只关心值的对象，比如地址、金额区间、配送方式
- **聚合根（Aggregate Root）**：对外唯一入口，负责保证聚合内部的一致性
- **领域服务（Domain Service）**：跨实体或值对象的业务逻辑
- **领域事件（Domain Event）**：领域里发生了一件有业务意义的事

关键在于：**业务规则应该内嵌在领域对象里，而不是写在 Service 的 if-else 里。**

重构后的订单对象大概是这样的：

\`\`\`java
class Order {
    OrderId id;
    Money totalAmount;
    OrderStatus status;
    List<OrderItem> items;
    Address deliveryAddress;
    PaymentInfo payment;

    void pay(PaymentInfo payment) {
        if (status != OrderStatus.CREATED) {
            throw new DomainException("只有待支付订单可以发起支付");
        }
        this.payment = payment;
        this.status = OrderStatus.PAID;
        registerEvent(new OrderPaidEvent(id, totalAmount));
    }

    void refund(RefundReason reason) {
        if (!status.canRefund()) {
            throw new DomainException("当前状态不支持退款");
        }
        this.status = OrderStatus.REFUNDING;
        registerEvent(new OrderRefundingEvent(id, reason));
    }
}
\`\`\`

状态流转的合法性不再散落在 Service 的各处，而是集中在领域对象本身。新同学翻开 \`Order.refund()\` 就知道退款需要满足什么条件。

## 微服务与 DDD 的关系

聊到这里你可能已经意识到：限界上下文和微服务的边界天然对齐。一个限界上下文可以直接部署为一个微服务。

但两者并不是一回事。微服务是技术形态，限界上下文是业务切分。你完全可以用一个单体应用承载多个限界上下文（通过模块隔离），也可能不小心把一个限界上下文拆成了多个互相扯皮的微服务。

康威定律在这里起作用：**系统设计的结构，等于设计它的组织的沟通结构。** 如果你的团队是按订单、库存、履约三个方向分工的，那你的限界上下文也应该是这三个方向；如果你让做订单的同学还要管售后退款，那这两个上下文的边界迟早会模糊。

我们的做法是反过来：先定好限界上下文，再看团队怎么编排。这让我们在两次业务大调整中，系统架构没有经历颠覆性的重构。

## 重构之后：一个意想不到的问题

模型干净了，代码能说业务语言了。但上线两周后，客服同学跑过来问：

> 这个订单上午十点的时候状态还是已发货，现在怎么突然变成退款中了？到底是谁操作的？是系统自动流转还是有人手动点了？

重构前，所有操作都走同一个 Service，日志打在一起。重构后，领域对象的行为藏在聚合根里，应用服务层只做事务和协调，**反而更难追踪一次操作到底改了哪些字段**。

这不是 DDD 特有的问题，但在 DDD 架构里它变得更尖锐了。领域对象被设计为一个封闭的黑盒，外部通过命令调用它，内部状态的变化对外不可见。我们需要一种机制，让每次状态变化都留下完整的、可理解的痕迹。

## 基于 Snapshot 的变更追踪：完整技术方案

我们最终采用的方案思路是：**在每次对聚合根执行写操作前后，各拍一张快照（Snapshot），然后做结构化差异对比，生成有业务含义的操作记录。**

这个方案借鉴了 Hibernate 的脏检查思路，但我们从 ORM 层提升到了 DDD 的聚合根层，并且输出的差异直接面向审计而非面向 SQL 生成。

### 整体架构

变更追踪框架由五个组件协同工作：

| 组件 | 职责 |
|------|------|
| **AggregateTracingManager** | 快照的生命周期管理器，基于 ThreadLocal 绑定当前事务中的聚合根 |
| **SnapshotSerializer** | 把聚合根序列化为可比较的 Snapshot 结构 |
| **DiffEngine** | 逐层对比两份 Snapshot，输出结构化差异 |
| **ChangeInterpreter** | 把字段路径和 diff 类型翻译成业务可读描述 |
| **ChangeRecordRepository** | 持久化变更记录 |

在调用链上的集成点：

\`\`\`
Repository.find()
    └─> AggregateTracingManager.attach(aggregate)
         └─> SnapshotSerializer.serialize(aggregate) → 存入 ThreadLocal

Repository.save(aggregate)
    └─> AggregateTracingManager.different(aggregate)
         ├─> 从 ThreadLocal 取 before snapshot
         ├─> SnapshotSerializer.serialize(aggregate) → after snapshot
         └─> DiffEngine.compare(before, after) → List<FieldChange>
    └─> ChangeInterpreter.interpret(diff) → 业务描述
    └─> ChangeRecordRepository.save(record)
    └─> AggregateTracingManager.merge(aggregate) 更新快照

Repository.remove(aggregate)
    └─> AggregateTracingManager.detach(aggregate)
\`\`\`

### SnapshotSerializer：把领域对象拍平

Snapshot 的序列化不是简单的 JSON 序列化。领域对象里可能有懒加载代理、循环引用、不可序列化的 transient 字段，直接 JSON 会出问题。我们的做法：

1. 用反射遍历聚合根所有声明了的字段（含父类）
2. 用字段类型分派到不同的序列化策略
3. 输出一个纯数据结构（Map / List / 基础类型），无任何领域对象痕迹

\`\`\`java
public class SnapshotSerializer {

    public Object serialize(Object obj) {
        if (obj == null) return null;
        Class<?> type = obj.getClass();

        // 基础类型直接返回
        if (isBasicType(type)) return obj;

        // 枚举返回 name()
        if (type.isEnum()) return ((Enum<?>) obj).name();

        // String / CharSequence 返回 toString()
        if (obj instanceof CharSequence) return obj.toString();

        // Map 递归处理
        if (obj instanceof Map) return serializeMap((Map<?, ?>) obj);

        // Collection 递归处理
        if (obj instanceof Collection) return serializeCollection((Collection<?>) obj);

        // 数组递归处理
        if (type.isArray()) return serializeArray(obj);

        // 普通 Java Bean：反射取所有字段
        return serializeBean(obj, type);
    }

    private Map<String, Object> serializeBean(Object obj, Class<?> type) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (Field field : collectFields(type)) {
            if (Modifier.isStatic(field.getModifiers())) continue;
            if (field.isAnnotationPresent(TrackingIgnore.class)) continue;
            field.setAccessible(true);
            try {
                Object val = field.get(obj);
                result.put(field.getName(), serialize(val));
            } catch (IllegalAccessException e) {
                throw new RuntimeException(e);
            }
        }
        return result;
    }
}
\`\`\`

### DiffEngine：处理八种类型的差异

这是整个方案的核心难点。不同的字段类型需要不同的对比策略，不能一律用 \`equals\`。我们按类型分成了八类：

#### 1. 基础类型（String / Integer / Long / Boolean / BigDecimal / Enum ...）

值类型，直接用 \`Objects.equals(before, after)\`。

\`\`\`java
// 路径 "status"：PAID → REFUNDING
{ type: "changed", field: "status", oldValue: "PAID", newValue: "REFUNDING" }
\`\`\`

#### 2. Map<String, V>

按 key 逐项对比：

\`\`\`java
// before: { "A": 1, "B": 2 }
// after:  { "A": 1, "C": 3 }
// 输出：
//   { type: "removed", field: "tags.B", oldValue: 2 }
//   { type: "added",   field: "tags.C", newValue: 3 }
\`\`\`

#### 3. List<T>（有序列表）

**关键问题：** 列表元素是按位置对比，还是按元素标识对比？

我们按元素类型分两种情况：

- **元素有标识（实现了 Identifiable）**：按 id 匹配 before 和 after 中对应的元素，再递归对比。顺序变化单独记录。
- **元素无标识（纯值对象）**：按位置逐项对比。如果列表整体变化大（长度差 > 阈值），直接标记为整体 replaced。

\`\`\`java
// List<OrderItem> items
// before: [{id:"i1",sku:"A",qty:1}, {id:"i2",sku:"B",qty:2}]
// after:  [{id:"i1",sku:"A",qty:3}, {id:"i3",sku:"C",qty:1}]

// 输出：
//   { type: "changed", field: "items[i1].qty", oldValue: 1, newValue: 3 }
//   { type: "removed", field: "items[i2]", oldValue: {sku:"B",qty:2} }
//   { type: "added",   field: "items[i3]", newValue: {sku:"C",qty:1} }
\`\`\`

#### 4. List<List<T>>（嵌套列表）

递归处理。外层列表的每个元素视为一个独立的可比较单元，元素本身又是 List，继续按 List 策略比对。

\`\`\`java
// List<List<String>> matrix
// before: [["a","b"],["c","d"]]
// after:  [["a","x"],["c","d"],["e","f"]]

// 输出：
//   { type: "changed", field: "matrix[0][1]", oldValue: "b", newValue: "x" }
//   { type: "added",   field: "matrix[2]",   newValue: ["e","f"] }
\`\`\`

#### 5. List<Map<K, V>>（列表中的 Map）

每个 Map 元素先按 key 合并展开，再用 Map 的对比策略。

\`\`\`java
// List<Map<String, Object>> attachments
// before: [{id:"att1",type:"pdf"}, {id:"att2",type:"img"}]
// after:  [{id:"att1",type:"doc"}, {id:"att3",type:"img"}]

// 输出：
//   { type: "changed", field: "attachments[att1].type", oldValue: "pdf", newValue: "doc" }
//   { type: "removed", field: "attachments[att2]" }
//   { type: "added",   field: "attachments[att3]" }
\`\`\`

#### 6. Map<String, List<T>>（Map 中的 List）

Map 的值是 List，先定位到 key，再对 List 递归对比。

\`\`\`java
// Map<String, List<String>> groupTags
// before: { "electronics": ["phone","laptop"], "books": ["fiction"] }
// after:  { "electronics": ["phone","tablet"], "food": ["snack"] }

// 输出：
//   { type: "removed", field: "groupTags.electronics[1]", oldValue: "laptop" }
//   { type: "added",   field: "groupTags.electronics[1]", newValue: "tablet" }
//   { type: "removed", field: "groupTags.books" }
//   { type: "added",   field: "groupTags.food", newValue: ["snack"] }
\`\`\`

#### 7. 深度嵌套：List<Map<String, List<Map<...>>>>

递归直到叶子节点。DiffEngine 的每次 compare 都先判断当前节点类型，再分派到对应的子策略：

\`\`\`java
public List<FieldChange> compare(String path, Object before, Object after) {
    if (Objects.equals(before, after)) return Collections.emptyList();

    // null 处理
    if (before == null && after != null) return [added(path, after)];
    if (before != null && after == null) return [removed(path, before)];

    Class<?> commonType = commonParent(before.getClass(), after.getClass());

    if (isBasicType(commonType) || commonType.isEnum()) {
        return [changed(path, before, after)];
    }

    if (before instanceof Map && after instanceof Map) {
        return compareMap(path, (Map<?,?>) before, (Map<?,?>) after);
    }

    if (before instanceof Collection && after instanceof Collection) {
        return compareCollection(path, (Collection<?>) before, (Collection<?>) after);
    }

    // Bean：先取所有字段的并集，再逐字段递归
    return compareBean(path, before, after);
}
\`\`\`

这种递归结构保证了**不管嵌套多深、类型组合多复杂，都能精准定位到叶子级别的变更**。

#### 8. 整体替换的优化

有些字段整体替换比逐元素 diff 更高效。比如 \`List<byte[]>\` 存图片缩略图——逐元素比没意义，直接标记为 replaced。我们用启发式判断：

- 列表长度差超过 50% → replaced
- 元素是 byte[] 或大字符串 → replaced
- Map 的 key 重合率低于 30% → replaced

\`\`\`java
// { type: "replaced", field: "thumbnails", oldCount: 3, newCount: 5 }
\`\`\`

### 完整的 DiffEngine 伪代码

\`\`\`java
public class DiffEngine {

    public List<FieldChange> compare(String path, Object before, Object after) {
        if (Objects.equals(before, after)) return List.of();
        if (before == null) return List.of(new FieldChange(path, ADDED, null, after));
        if (after  == null) return List.of(new FieldChange(path, REMOVED, before, null));

        // --- Map 分支 ---
        if (before instanceof Map && after instanceof Map) {
            return compareMap(path, (Map<?,?>) before, (Map<?,?>) after);
        }

        // --- Collection 分支 ---
        if (before instanceof Collection && after instanceof Collection) {
            Collection<?> b = (Collection<?>) before;
            Collection<?> a = (Collection<?>) after;

            // 整体替换判断
            if (shouldReplace(b, a)) {
                return List.of(new FieldChange(path, REPLACED, before, after));
            }

            // 有标识的元素：按 id 匹配
            if (hasIdentifiableElements(b, a)) {
                return compareById(path, b, a);
            }

            // 无标识：按位置
            return compareByIndex(path, b, a);
        }

        // --- 数组分支 ---
        if (before.getClass().isArray() && after.getClass().isArray()) {
            return compare(path, Arrays.asList((Object[]) before), Arrays.asList((Object[]) after));
        }

        // --- Bean 分支 ---
        if (!isBasicType(before.getClass())) {
            return compareBean(path, before, after);
        }

        // --- 基础类型 changed ---
        return List.of(new FieldChange(path, CHANGED, before, after));
    }

    private List<FieldChange> compareMap(String path, Map<?,?> b, Map<?,?> a) {
        List<FieldChange> result = new ArrayList<>();
        Set<Object> keys = new HashSet<>();
        keys.addAll(b.keySet());
        keys.addAll(a.keySet());
        for (Object key : keys) {
            String childPath = path + "." + key;
            result.addAll(compare(childPath, b.get(key), a.get(key)));
        }
        return result;
    }

    private List<FieldChange> compareById(String path, Collection<?> b, Collection<?> a) {
        Map<Object, Object> bMap = toIdMap(b);
        Map<Object, Object> aMap = toIdMap(a);
        List<FieldChange> result = new ArrayList<>();

        for (Map.Entry<Object, Object> e : bMap.entrySet()) {
            if (!aMap.containsKey(e.getKey())) {
                result.add(new FieldChange(path + "[" + e.getKey() + "]", REMOVED, e.getValue(), null));
            }
        }
        for (Map.Entry<Object, Object> e : aMap.entrySet()) {
            if (!bMap.containsKey(e.getKey())) {
                result.add(new FieldChange(path + "[" + e.getKey() + "]", ADDED, null, e.getValue()));
            } else {
                result.addAll(compare(path + "[" + e.getKey() + "]", bMap.get(e.getKey()), e.getValue()));
            }
        }
        return result;
    }

    private List<FieldChange> compareBean(String path, Object b, Object a) {
        List<FieldChange> result = new ArrayList<>();
        Set<String> fields = new HashSet<>();
        fields.addAll(fieldNames(b.getClass()));
        fields.addAll(fieldNames(a.getClass()));
        for (String f : fields) {
            String childPath = path.isEmpty() ? f : path + "." + f;
            result.addAll(compare(childPath, readField(b, f), readField(a, f)));
        }
        return result;
    }
}
\`\`\`

### ChangeInterpreter：把 diff 翻译成业务语言

DiffEngine 输出的是技术路径（\`items[0].qty\`）和原始值（\`1\` → \`3\`）。客服同学不认识这个。我们需要一层翻译：

\`\`\`java
public class ChangeInterpreter {

    private final Map<String, String> fieldLabels;   // "items" → "商品列表"
    private final Map<String, Map<Object, String>> valueLabels; // "status.PAID" → "已支付"

    public HumanChange interpret(FieldChange change) {
        return HumanChange.builder()
            .field(labelField(change.getPath()))
            .oldValue(labelValue(change.getPath(), change.getOldValue()))
            .newValue(labelValue(change.getPath(), change.getNewValue()))
            .action(toVerb(change.getType()))
            .build();
    }

    private String labelField(String path) {
        // "items[0].qty" → "商品列表"
        // 取路径第一段匹配 fieldLabels
        String top = path.split("[\\.\\[")[0];
        return fieldLabels.getOrDefault(top, top);
    }
}
\`\`\`

最终生成的操作记录：

\`\`\`json
{
  "operator": "zhangsan",
  "operatedAt": "2026-12-08T10:23:45",
  "action": "修改订单",
  "targetId": "ORD-20261208-001",
  "changes": [
    { "field": "订单状态", "action": "变更", "from": "已支付", "to": "退款中" },
    { "field": "退款信息", "action": "新增",   "from": "—",     "to": "尺码不合适 / ¥299" },
    { "field": "商品数量", "action": "变更",   "from": "1 件",  "to": "3 件" },
    { "field": "附加文件", "action": "删除",   "from": "合同.pdf", "to": "—" }
  ]
}
\`\`\`

### 两种集成方式的选择

变更追踪可以挂在两个层次上：

**方式 A：Repository 层拦截（推荐）**

在 \`Repository.find()\` 时 attach 快照，\`Repository.save()\` 时自动 different。业务代码无感知：

\`\`\`java
public abstract class RepositorySupport<T extends Aggregate<ID>, ID extends Identifier>
        implements Repository<T, ID> {

    private final AggregateTracingManager<T, ID> tracing = new ThreadLocalTracingManager<>();

    @Override
    public T find(ID id) {
        T agg = onSelect(id);
        if (agg != null) tracing.attach(agg);
        return agg;
    }

    @Override
    public void save(T agg) {
        AggregateDifference<T, ID> diff = tracing.different(agg);
        if (diff.isEmpty()) return;
        if (diff.isNew()) {
            onInsert(agg);
        } else {
            onUpdate(agg, diff);
        }
        tracing.merge(agg);

        // 顺便生成审计记录
        changeRecordRepo.save(ChangeRecord.from(diff));
    }

    protected abstract T onSelect(ID id);
    protected abstract void onInsert(T agg);
    protected abstract void onUpdate(T agg, AggregateDifference<T, ID> diff);
}
\`\`\`

**方式 B：AOP 切面拦截**

在领域方法上加 \`@TrackChange\` 注解，切面在方法前后拍快照：

\`\`\`java
@TrackChange(action = "申请退款")
public void refund(RefundReason reason) {
    // 业务逻辑...
}
\`\`\`

两种方式可以共存。Repository 层拦截适合通用的 CRUD 场景（同时还能优化 SQL 生成——只更新 changed 过的字段），AOP 切面适合需要额外上下文（比如操作人）的业务命令场景。

### ThreadLocalTracingManager 的实现要点

快照的存储必须是**线程级隔离**的（Web 请求线程），并且要能应对嵌套调用：

\`\`\`java
public class ThreadLocalTracingManager<T extends Aggregate<ID>, ID extends Identifier>
        implements AggregateTracingManager<T, ID> {

    private final ThreadLocal<Map<ID, Snapshot>> snapshots =
        ThreadLocal.withInitial(LinkedHashMap::new);

    @Override
    public void attach(T aggregate) {
        snapshots.get().put(aggregate.getId(), SnapshotSerializer.serialize(aggregate));
    }

    @Override
    public AggregateDifference<T, ID> different(T aggregate) {
        Map<ID, Snapshot> map = snapshots.get();
        Snapshot before = map.get(aggregate.getId());
        Snapshot after = SnapshotSerializer.serialize(aggregate);

        List<FieldChange> diff;
        if (before == null) {
            diff = List.of(new FieldChange("$", ADDED, null, after.raw()));
        } else {
            diff = new DiffEngine().compare("", before.raw(), after.raw());
        }

        return new AggregateDifference<>(aggregate.getId(), diff);
    }

    @Override
    public void merge(T aggregate) {
        snapshots.get().put(aggregate.getId(), SnapshotSerializer.serialize(aggregate));
    }

    @Override
    public void detach(T aggregate) {
        snapshots.get().remove(aggregate.getId());
    }

    // 请求结束时必须清理 ThreadLocal，否则线程池复用时会串数据
    public void cleanup() {
        snapshots.remove();
    }
}
\`\`\`

ThreadLocal 的清理可以用 Servlet Filter / Interceptor 在请求结束时统一调用，这一点很重要——忘记清理会导致线程池复用时读到上一个请求的脏快照。

### 性能考量

| 环节 | 耗时 | 备注 |
|------|------|------|
| SnapshotSerializer.serialize | 微秒级 | 反射 + 递归，20 字段约 5-15μs |
| DiffEngine.compare | 微秒级 | 递归，深度与字段数线性相关 |
| ChangeInterpreter.interpret | 纳秒级 | Map 查表，几乎可忽略 |

瓶颈在反射和递归。我们做了两个优化：

1. **字段反射缓存**：\`Class → List<Field>\` 用 ConcurrentHashMap 缓存，避免每次重新反射
2. **跳过无变化的集合**：Map 的 key 集合和 Collection 的 id 集合用 Set 做 \`retainAll\` 快速判断是否有交集，无交集直接返回空列表

实测在一个订单聚合根（含 5 个 List、3 个 Map、嵌套 2 层）上，完整的 attach → different → interpret 链路耗时稳定在 **50-80 微秒**，相比一次数据库查询（毫秒级）完全可以忽略。

### 与领域事件的分工

你可能会问：为什么不直接用领域事件？

两者各有所长：

| 维度 | 领域事件 | Snapshot 变更追踪 |
|------|---------|------------------|
| 关注点 | 发生了什么事 | 什么字段从什么变成了什么 |
| 消费者 | 下游业务系统（库存、消息、积分） | 审计后台、客服、运维排查 |
| 粒度 | 业务级 | 字段级 |
| 能否独立工作 | 可以 | 可以，但组合起来最强 |

最佳实践是**两者都用**：领域方法执行完后，聚合根发出领域事件驱动业务流转；同时 Repository 层基于 Snapshot 生成字段级变更记录。一条退款操作，下游收到 \`OrderRefundedEvent\` 去回滚库存，客服后台收到变更记录显示"状态：已支付 → 退款中，金额：→ ¥299"。

### 关于模型腐化

DDD 不是银弹。领域模型会随着业务迭代逐渐偏离最初的设计——新需求不断涌入，模型被打补丁，重新变得臃肿。我们现在的做法是：

1. 每季度做一次模型健康度检查，审视聚合边界是否还合理
2. 当两个聚合根之间开始频繁互相调用时，警惕是否应该合并
3. 当一个聚合根的方法数超过 15 个时，考虑是否应该拆分

这些数字不是金科玉律，但它们提供了可执行的信号。

### 一点个人体会

写代码这几年，我越来越觉得：**好的架构不是设计出来的，是长出来的。** DDD 给你的不是一套固定的分类器，而是一套思考方式——去理解业务的核心概念，用代码把这些概念建起来，让模型和业务一起演化。

Snapshot 的实践也是一样。我们最初只是想解决一个"谁改了什么"的小问题，但做着做着发现：好的操作记录反过来帮助我们审视聚合边界是否合理——如果一次操作生成了十几个字段的差异，那这个聚合可能太大了。

架构从来不是终点，它是帮助团队持续交付业务价值的手段。让代码说业务的语言，让每次变化都可追溯，这两点做到了，剩下的就交给时间。

## 参考

- Eric Evans, *Domain-Driven Design: Tackling Complexity in the Heart of Software*, 2003
- Vaughn Vernon, *Implementing Domain-Driven Design*, 2013
- Martin Fowler, "Anemic Domain Model", https://martinfowler.com/bliki/AnemicDomainModel.html
- 阿里巴巴中间件团队, "阿里技术专家详解 DDD 系列 第三讲 - Repository 模式"
- 本文重构实践来源于一个中型电商履约系统，具体业务细节已做脱敏处理。
`;

const post = {
    slug: 'ddd-beyond-crud',
    title: '从 CRUD 到领域建模：让代码说业务的语言',
    excerpt: '业务跑了两年，服务越来越重，改一个字段要翻七层代码。本文通过一个真实的电商履约场景，聊聊我们是如何用领域驱动设计重新组织代码、以及如何基于 Snapshot 为领域对象建立可追溯的操作轨迹——覆盖 String、Map、List 及多层嵌套的完整 Diff 方案。',
    tags: ['DDD', '架构', '领域建模', 'Snapshot', 'Diff', '微服务'],
    date: '2026-12-08',
    content: content
};

fs.writeFileSync('public/posts/ddd-beyond-crud.json', JSON.stringify(post, null, 2));

const indexEntry = {
    slug: post.slug, title: post.title, excerpt: post.excerpt,
    tags: post.tags, date: post.date, filename: post.slug + '.json'
};
fs.writeFileSync('public/posts/index.json', JSON.stringify([indexEntry], null, 2));

console.log('OK, content length:', content.length);
console.log('sections:', (content.match(/^## /gm) || []).length);