# 领域对象变化比较：递归反射 × 类型分发 × DDD 语义

在 DDD 重构之后，我们面临了一个意料之外的问题——**如何精确记录领域对象的每一次变化**。

订单从 `CREATED` 变成 `CONFIRMED` 时改了哪些字段？`OrderItem` 里的数量是从 2 改成了 3 还是从 2 改成了 4？`attributes` 这个 Map 是谁加了 `channel=app` 又删了 `priority`？运营希望看到一份类似 Git diff 的记录，审计要求保留每次操作的前后快照。

最朴素的想法：`Objects.equals(oldOrder, newOrder)` 就完了。但 `equals` 只能告诉你"变了还是没变"，**不能告诉你哪变了、怎么变的**。

再进一步，用 Jackson 把对象序列化成 JSON 字符串，做文本 diff——看起来能拿到路径，但 JSON 序列化会丢失类型信息、数组顺序变动会产生巨量虚假差异、而且文本 diff 没法理解"实体身份不变但属性变了"这种领域语义。

我们需要的是一个**结构化的、理解领域语义的对象差异比较器**。

## 技术挑战：难的不是反射，是语义

把两个对象做深度比较，核心难点有三：

**一是容器类型的差异化处理。** `Map` 要按键匹配、记录哪个 key 增了删了改了；`List` 要看业务场景——有的列表有顺序语义（订单明细），有的是集合语义（标签集合），处理策略完全不同。

**二是嵌套对象的递归遍历。** 一个 `Order` 里嵌着 `List<OrderItem>`，每个 `OrderItem` 又嵌着 `Product`，`Product` 里还有 `Map<String, String>` 的扩展属性。要生成路径如 `order.items[0].price` 的差异树，递归是绕不开的，而递归绕不开循环引用检测。

**三是 DDD 语义识别。** 两个对象 ID 相同、但某些属性不同——这是"同一个实体被修改了"。两个对象 ID 不同——那它们根本就是两个实体，不应该做字段级比较，直接标记为替换。值对象更简单：没有 ID，所有属性全相等才是相等。

```java
// 实体：基于 ID 判断身份
class Order {
    @Id
    String id;
    BigDecimal amount;
    List<OrderItem> items;
}

// 值对象：所有属性共同定义身份
class Money {
    BigDecimal amount;
    String currency;
}
```

## 方案总览：递归反射 + 类型分发 + 领域语义

我们采用的是一套**不依赖 JaVers 等重型库**的自研 Diff 引擎，保持对 DDD 模型的最大适配性。

| 层面 | 方案 |
|---|---|
| 比较引擎 | 递归遍历对象图，根据字段运行时类型分发到不同比较器 |
| Map 比较 | 按键匹配，递归比较 value，记录新增 / 删除 / 修改的键 |
| List 比较 | 默认按索引顺序对齐比较（有序语义）；无序场景可按业务键匹配 |
| 嵌套对象 | 反射进入对象内部，为每个子字段生成带路径的差异项 |
| DDD 适配 | 识别 `@Id` 或 `id` 字段：实体按 ID 匹配后比较内容；值对象直接递归全部属性 |
| 循环引用 | `IdentityHashMap` 记录已访问对象对，防止栈溢出 |
| 结果模型 | 树形结构，每项包含路径、旧值、新值、变更类型 |

## 核心实现

### 一、差异结果模型

所有比较最终都收敛到这棵树：

```java
public class DiffResult {
    private final String path;                        // 属性路径，如 "order.items[0].price"
    private final Object oldValue;
    private final Object newValue;
    private final ChangeType type;
    private final List<DiffResult> children = new ArrayList<>();

    public enum ChangeType {
        ADDED,        // 新增（oldValue 为 null）
        REMOVED,      // 删除（newValue 为 null）
        MODIFIED,     // 修改
        UNCHANGED     // 未变
    }

    public DiffResult(String path, Object oldValue, Object newValue, ChangeType type) {
        this.path = path;
        this.oldValue = oldValue;
        this.newValue = newValue;
        this.type = type;
    }

    public void addChild(DiffResult child) {
        children.add(child);
    }

    public boolean hasChanges() {
        return type != ChangeType.UNCHANGED
                || children.stream().anyMatch(DiffResult::hasChanges);
    }
}
```

`path` 字段是关键——它让下游消费方（审计日志、变更通知、UI 渲染）能精确定位到哪个属性变了。`hasChanges()` 递归判断是否有实际变更，便于过滤掉整棵子树都是 `UNCHANGED` 的节点。

### 二、核心比较器

```java
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

public class DomainObjectDiffer {

    private static final Map<Class<?>, Field[]> FIELD_CACHE = new ConcurrentHashMap<>();

    public DiffResult compare(Object oldObj, Object newObj) {
        return compare(oldObj, newObj, "root", new IdentityHashMap<>());
    }

    private DiffResult compare(Object oldObj, Object newObj, String path,
                               IdentityHashMap<Object, Object> visited) {

        // 1. 同为 null → 未变
        if (oldObj == null && newObj == null) {
            return new DiffResult(path, null, null, DiffResult.ChangeType.UNCHANGED);
        }
        if (oldObj == null) {
            return new DiffResult(path, null, newObj, DiffResult.ChangeType.ADDED);
        }
        if (newObj == null) {
            return new DiffResult(path, oldObj, null, DiffResult.ChangeType.REMOVED);
        }

        // 2. 类型不同 → 直接视为整体修改
        if (!oldObj.getClass().equals(newObj.getClass())) {
            return new DiffResult(path, oldObj, newObj, DiffResult.ChangeType.MODIFIED);
        }

        // 3. 循环引用检测
        if (visited.containsKey(oldObj) && visited.get(oldObj) == newObj) {
            return new DiffResult(path, oldObj, newObj, DiffResult.ChangeType.UNCHANGED);
        }
        visited.put(oldObj, newObj);

        // 4. 简单类型 → 直接 equals
        if (isSimpleType(oldObj.getClass())) {
            boolean equal = Objects.equals(oldObj, newObj);
            return new DiffResult(path, oldObj, newObj,
                    equal ? DiffResult.ChangeType.UNCHANGED : DiffResult.ChangeType.MODIFIED);
        }

        // 5. Map 比较
        if (oldObj instanceof Map) {
            return compareMap((Map<?, ?>) oldObj, (Map<?, ?>) newObj, path, visited);
        }

        // 6. List 比较
        if (oldObj instanceof List) {
            return compareList((List<?>) oldObj, (List<?>) newObj, path, visited);
        }

        // 7. 普通对象（实体 / 值对象）→ 反射遍历字段
        return compareObject(oldObj, newObj, path, visited);
    }

    private boolean isSimpleType(Class<?> clazz) {
        return clazz.isPrimitive()
                || Number.class.isAssignableFrom(clazz)
                || clazz == String.class
                || clazz == Boolean.class
                || clazz == Character.class
                || clazz.isEnum()
                || Date.class.isAssignableFrom(clazz)
                || clazz == java.time.LocalDate.class
                || clazz == java.time.LocalDateTime.class
                || clazz == java.time.LocalTime.class;
    }
}
```

入口方法 `compare(oldObj, newObj)` 初始化路径 `"root"` 和循环引用记录表，然后把判断逻辑按类型分发到四个子比较器：**简单类型直接 equals、Map 按键比、List 按索引比、普通对象反射进入字段级比较**。

`FIELD_CACHE` 用 `ConcurrentHashMap` 缓存反射获取到的字段数组，避免每次比较都重新调用 `getDeclaredFields()`，对高频调用场景有明显的性能提升。

### 三、Map 比较器

```java
private DiffResult compareMap(Map<?, ?> oldMap, Map<?, ?> newMap, String path,
                              IdentityHashMap<Object, Object> visited) {
    DiffResult result = new DiffResult(path, oldMap, newMap, DiffResult.ChangeType.UNCHANGED);

    Set<Object> allKeys = new LinkedHashSet<>();
    allKeys.addAll(oldMap.keySet());
    allKeys.addAll(newMap.keySet());

    for (Object key : allKeys) {
        String childPath = path + "[" + key + "]";
        boolean inOld = oldMap.containsKey(key);
        boolean inNew = newMap.containsKey(key);

        if (inOld && !inNew) {
            // 旧 Map 有、新 Map 没有 → 删除
            result.addChild(new DiffResult(childPath, oldMap.get(key), null,
                    DiffResult.ChangeType.REMOVED));
        } else if (!inOld && inNew) {
            // 旧 Map 没有、新 Map 有 → 新增
            result.addChild(new DiffResult(childPath, null, newMap.get(key),
                    DiffResult.ChangeType.ADDED));
        } else {
            // 两边都有 → 递归比较 value
            DiffResult child = compare(oldMap.get(key), newMap.get(key), childPath, visited);
            if (child.hasChanges()) {
                result.addChild(child);
            }
        }
    }

    if (!result.getChildren().isEmpty()) {
        result.setType(DiffResult.ChangeType.MODIFIED);
    }
    return result;
}
```

Map 比较的策略：**取两边 key 的并集，逐 key 处理**。`LinkedHashSet` 保证 key 顺序稳定，方便调试时的 diff 输出。对同时存在的 key，递归比较 value——value 可能是嵌套对象、List 或另一个 Map，一路递归下去。

### 四、List 比较器

```java
private DiffResult compareList(List<?> oldList, List<?> newList, String path,
                               IdentityHashMap<Object, Object> visited) {
    DiffResult result = new DiffResult(path, oldList, newList, DiffResult.ChangeType.UNCHANGED);
    int maxSize = Math.max(oldList.size(), newList.size());

    for (int i = 0; i < maxSize; i++) {
        String childPath = path + "[" + i + "]";
        if (i >= oldList.size()) {
            result.addChild(new DiffResult(childPath, null, newList.get(i),
                    DiffResult.ChangeType.ADDED));
        } else if (i >= newList.size()) {
            result.addChild(new DiffResult(childPath, oldList.get(i), null,
                    DiffResult.ChangeType.REMOVED));
        } else {
            DiffResult child = compare(oldList.get(i), newList.get(i), childPath, visited);
            if (child.hasChanges()) {
                result.addChild(child);
            }
        }
    }

    if (!result.getChildren().isEmpty()) {
        result.setType(DiffResult.ChangeType.MODIFIED);
    }
    return result;
}
```

默认按**索引对齐**比较——适用于"订单明细顺序有业务含义"这种场景。但如果列表是**无顺序集合**（比如 `List<String> tags`），单纯按索引比会因为顺序打乱产生大量虚假差异。这种场景下应该改成**按元素的业务键匹配**：

```java
// 无序集合的比较策略（可选扩展）
private <T> DiffResult compareUnorderedList(List<T> oldList, List<T> newList,
                                             String path, Function<T, Object> keyExtractor,
                                             IdentityHashMap<Object, Object> visited) {
    Map<Object, T> oldByKey = new LinkedHashMap<>();
    Map<Object, T> newByKey = new LinkedHashMap<>();
    oldList.forEach(item -> oldByKey.put(keyExtractor.apply(item), item));
    newList.forEach(item -> newByKey.put(keyExtractor.apply(item), item));

    DiffResult result = new DiffResult(path, oldList, newList, ChangeType.UNCHANGED);
    Set<Object> allKeys = new LinkedHashSet<>();
    allKeys.addAll(oldByKey.keySet());
    allKeys.addAll(newByKey.keySet());

    for (Object key : allKeys) {
        T oldItem = oldByKey.get(key);
        T newItem = newByKey.get(key);
        String childPath = path + "[" + key + "]";
        if (oldItem == null) {
            result.addChild(new DiffResult(childPath, null, newItem, ChangeType.ADDED));
        } else if (newItem == null) {
            result.addChild(new DiffResult(childPath, oldItem, null, ChangeType.REMOVED));
        } else {
            DiffResult child = compare(oldItem, newItem, childPath, visited);
            if (child.hasChanges()) result.addChild(child);
        }
    }
    if (!result.getChildren().isEmpty()) result.setType(ChangeType.MODIFIED);
    return result;
}
```

把 `keyExtractor` 传进去，就能按业务键（比如 `OrderItem.productId`、`Tag.name`）来匹配元素，忽略无关紧要的顺序变动。

### 五、普通对象比较器

```java
private DiffResult compareObject(Object oldObj, Object newObj, String path,
                                 IdentityHashMap<Object, Object> visited) {
    DiffResult result = new DiffResult(path, oldObj, newObj, DiffResult.ChangeType.UNCHANGED);
    Class<?> clazz = oldObj.getClass();

    Field[] fields = FIELD_CACHE.computeIfAbsent(clazz, c -> {
        List<Field> list = new ArrayList<>();
        while (c != null && c != Object.class) {
            for (Field f : c.getDeclaredFields()) {
                if (!Modifier.isStatic(f.getModifiers()) && !f.isSynthetic()) {
                    f.setAccessible(true);
                    list.add(f);
                }
            }
            c = c.getSuperclass();
        }
        return list.toArray(new Field[0]);
    });

    for (Field field : fields) {
        try {
            Object oldVal = field.get(oldObj);
            Object newVal = field.get(newObj);
            String childPath = path + "." + field.getName();
            DiffResult child = compare(oldVal, newVal, childPath, visited);
            if (child.hasChanges()) {
                result.addChild(child);
            }
        } catch (IllegalAccessException e) {
            throw new RuntimeException("字段访问失败: " + field.getName(), e);
        }
    }

    if (!result.getChildren().isEmpty()) {
        result.setType(DiffResult.ChangeType.MODIFIED);
    }
    return result;
}
```

通过反射拿到所有声明字段（向上遍历父类直到 `Object`），跳过静态和合成字段，`setAccessible(true)` 绕过 private 限制。然后对每个字段递归调用 `compare()`——字段可能是简单类型、Map、List 或另一个嵌套对象，类型分发逻辑会自动路由到对应的比较器。

## DDD 增强：实体身份优先

上面的实现有一个隐含假设：**两个对象是同一个实体**。如果两个对象的 ID 不同怎么办？它们可能是两个完全不同的订单，把它们的金额、状态、明细一项一项对比是没有意义的。

在 DDD 里，**实体（Entity）的身份由 ID 定义，值对象（Value Object）的身份由所有属性共同定义**。如果两个实体的 ID 不同，就应该视为"替换"而不是"修改"。

可以在 `compareObject` 之前加入实体身份判断：

```java
public class DomainObjectDiffer {

    private final boolean dddMode;

    public DomainObjectDiffer() {
        this(true);
    }

    public DomainObjectDiffer(boolean dddMode) {
        this.dddMode = dddMode;
    }

    @Override
    private DiffResult compare(Object oldObj, Object newObj, String path,
                               IdentityHashMap<Object, Object> visited) {

        // ... 前面的 null / 类型 / 循环引用 / 简单类型 / Map / List 判断不变 ...

        // 进入 compareObject 前，先做 DDD 实体身份检查
        if (dddMode && !isSameEntity(oldObj, newObj)) {
            return new DiffResult(path, oldObj, newObj,
                    DiffResult.ChangeType.MODIFIED);
        }

        return compareObject(oldObj, newObj, path, visited);
    }

    private boolean isSameEntity(Object oldObj, Object newObj) {
        Field idField = findIdField(oldObj.getClass());
        if (idField == null) return true; // 无 ID 字段 → 值对象，继续全属性比较
        try {
            idField.setAccessible(true);
            return Objects.equals(idField.get(oldObj), idField.get(newObj));
        } catch (IllegalAccessException e) {
            return true;
        }
    }

    private Field findIdField(Class<?> clazz) {
        Class<?> c = clazz;
        while (c != null && c != Object.class) {
            for (Field f : c.getDeclaredFields()) {
                f.setAccessible(true);
                // 优先识别 @Id 注解
                if (f.isAnnotationPresent(javax.persistence.Id.class)) return f;
                // 备选：名为 id / xxxId 的字段
                if (f.getName().equals("id") || f.getName().endsWith("Id")) return f;
            }
            c = c.getSuperclass();
        }
        return null;
    }
}
```

`findIdField` 的识别策略：先找 `@javax.persistence.Id` 注解，没有就 fallback 到名为 `id` 或以 `Id` 结尾的字段。如果两个对象的 ID 不同，**不进入字段级比较**，直接产出一个 `MODIFIED` 节点，下游消费方可以根据业务需要把它渲染为"实体替换"。

## 使用示例

```java
public class Demo {
    public static void main(String[] args) {
        // 旧订单：amount=100, items=[P1,qty=2; P2,qty=1], attributes={channel:web, priority:normal}
        Order oldOrder = new Order("O001");
        oldOrder.setAmount(new BigDecimal("100.00"));
        oldOrder.setItems(Arrays.asList(
                new OrderItem("P1", 2, new BigDecimal("50.00")),
                new OrderItem("P2", 1, new BigDecimal("30.00"))
        ));
        oldOrder.setAttributes(Map.of("channel", "web", "priority", "normal"));

        // 新订单：amount=120, P1 数量改 3, attributes channel 改成 app
        Order newOrder = new Order("O001");
        newOrder.setAmount(new BigDecimal("120.00"));
        newOrder.setItems(Arrays.asList(
                new OrderItem("P1", 3, new BigDecimal("50.00")),
                new OrderItem("P2", 1, new BigDecimal("30.00"))
        ));
        newOrder.setAttributes(Map.of("channel", "app", "priority", "normal"));

        DomainObjectDiffer differ = new DomainObjectDiffer();
        DiffResult diff = differ.compare(oldOrder, newOrder);

        // diff.hasChanges() → true
        // diff.getChildren() 包含：
        //   root.amount                 MODIFIED  100 → 120
        //   root.items[0].quantity      MODIFIED  2 → 3
        //   root.attributes[channel]    MODIFIED  "web" → "app"
    }
}
```

## 边界情况与性能考量

### 循环引用

两个对象互相持有对方的引用（A 引用 B，B 引用 A），或者 A 的子对象又引用回 A——普通递归会无限循环直到栈溢出。`DomainObjectDiffer` 在入口处创建一个 `IdentityHashMap<Object, Object>`，每次进入比较前检查"这个 oldObj 是否已经和这个 newObj 配对比较过"，如果是就直接返回 `UNCHANGED`，阻断无限递归。

注意用 `IdentityHashMap` 而不是普通 `HashMap`——它按**对象内存地址**做 key，正好适合检测"是不是同一个实例"，比 `HashMap` 按 `equals` / `hashCode` 匹配更精确，也不会在值对象上踩坑。

### 类型不同

如果两个字段声明类型相同、但运行时类型不同（比如都声明成 `List`，实际一个是 `ArrayList` 一个是 `LinkedList`），当前实现会认为它们类型相同、继续按 List 策略比较。如果运行时类型完全不同（比如一个是 `String` 一个是 `Integer`），直接产出 `MODIFIED` 节点，不进入进一步比较。

### 性能

对于深层嵌套的大对象图（几十个字段、几层嵌套），反射本身的开销不大，真正的开销在递归遍历。如果比较非常频繁，可以考虑两个优化：

**一是入口处做快速预判。** 先对两个对象做一次浅层的 `Objects.equals` 或计算序列化哈希，相同就直接返回 `UNCHANGED`，跳过整个递归：

```java
public DiffResult compare(Object oldObj, Object newObj) {
    if (Objects.equals(oldObj, newObj)) {
        return new DiffResult("root", oldObj, newObj, ChangeType.UNCHANGED);
    }
    return compare(oldObj, newObj, "root", new IdentityHashMap<>());
}
```

这个简单预判能过滤掉大量"完全没变"的场景。代价是 `equals` 本身如果也是递归的，可能多跑一遍。实际项目中可以用**序列化哈希**代替：把对象做一次无副作用的序列化、取 MD5，相等就跳过。

**二是缓存 Field 数组。** 代码里已经用 `ConcurrentHashMap<Class<?>, Field[]>` 缓存了每个类的字段列表，这是最便宜、收益最大的优化——`getDeclaredFields()` 每次调用都会创建新数组。

### 与 JaVers 的取舍

JaVers 是审计级的 diff 框架，内置：

- DDD 语义映射（通过 `@Entity` / `@ValueObject` 声明告诉它哪些是实体、哪些是值对象）
- List 元素的 Levenshtein 距离算法（自动识别插入 / 删除 / 移动，而不只是索引对齐）
- 变更快照的持久化和查询 API
- 支持 Spring Data 的实体追踪

如果你的项目需要**持久化变更历史、查询某个时间点的状态、或者处理大规模集合增删**，JaVers 是更好的选择。

但 JaVers 是重量级框架——引入后要配 Spring Boot Starter、定义类型映射、理解它的快照存储模型。对于一个**只需要在内存中做一次 diff、然后把差异结果塞进审计日志或消息队列**的场景，自研方案代码量小（~250 行）、零依赖、行为完全可控，而且输出格式可以按业务需要自由定制。

我们两个方案都用过：JaVers 负责审计持久化，自研 Diff 负责实时变更通知——两者并不冲突。

## 小结

领域对象比较的核心思路可以总结为一句话：**递归遍历 + 类型分发 + 语义增强**。

- **类型分发**解决了 Map / List / 嵌套对象三种容器的差异化处理策略
- **递归**把一层的问题推广到任意深度的对象图，配合 `IdentityHashMap` 切断循环引用
- **DDD 语义增强**在实体层面做身份判断，避免把两个不同实体拉进来做无意义的字段级对比

这套方案上线后，我们的审计日志从"只记录哪个操作"变成了"精确到字段级的操作轨迹"，运营同学可以直接看到"订单 O001 的金额从 100 改成了 120、明细第一项数量从 2 改成了 3"，而不用去翻应用日志。代价是 Diff 引擎本身只有几百行代码，没有引入任何三方依赖。

在工程里，这是我们觉得比较舒服的取舍。