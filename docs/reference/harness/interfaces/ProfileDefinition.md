# Interface: ProfileDefinition

Profile 定义：一个产品 AI 能力的静态执行契约。

## Remarks

`tools` 是基础工具（随 Profile 激活），`deferredSkills` 是生产可选 Skill；
解析 Run 时按「基础工具 ∪ 已加载 Skill 工具」与管理员工具开关求交集。

## Properties

### budget

```ts
readonly budget: RunBudgetLimits;
```

预算与上限。

***

### capability

```ts
readonly capability: 
  | "add_item"
  | "complete_item"
  | "storage_advice"
  | "find.parse"
  | "find.answer"
  | "web.search"
  | "model.author"
  | "model.review"
  | "system.memory";
```

归属能力 ID；用于计量与成本归因。

***

### deferredSkills

```ts
readonly deferredSkills: readonly string[];
```

可加载的延迟 Skill ID；仅生产 Profile 使用。

***

### description

```ts
readonly description: string;
```

中文用途说明；用于管理端与审计。

***

### gate

```ts
readonly gate: ProfileGateRequirement | null;
```

人工闸门声明；运行时 Profile 必须为 `null`（用户确认发生在 API 返回之后，不是 Run 内闸门）。

***

### host

```ts
readonly host: HarnessHost;
```

承载宿主：运行时（API 同步）或生产（Worker 持久）。

***

### id

```ts
readonly id: string;
```

Profile ID（如 `ai.add_item`）；全局唯一。

***

### modelTimeoutMs

```ts
readonly modelTimeoutMs: number;
```

单次模型调用超时，毫秒；正整数。

***

### requiresNativeToolUpdate

```ts
readonly requiresNativeToolUpdate: boolean;
```

是否需要 Provider 原生 `tool-update`；为 `true` 时回退到 MiMo 显式失败。

***

### toolRetryAttempts

```ts
readonly toolRetryAttempts: number;
```

工具失败重试次数（按 Profile）；0 表示失败即交还模型修正。

***

### tools

```ts
readonly tools: readonly string[];
```

基础工具名白名单；必须已在 ToolRegistry 注册且命名空间与宿主兼容。

***

### version

```ts
readonly version: string;
```

Profile 版本；写入 `runs.profile_version`，运行中不改变。
