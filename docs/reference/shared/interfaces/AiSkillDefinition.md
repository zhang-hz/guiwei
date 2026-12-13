# Interface: AiSkillDefinition

Skill 静态定义：仅生产可加载的高级工具包。

## Properties

### id

```ts
readonly id: "model.batch" | "model.shape-gap" | "model.sampling";
```

Skill ID（全局唯一）。

***

### phase

```ts
readonly phase: "p0" | "p1";
```

首版阶段。

***

### requiresNativeToolUpdate

```ts
readonly requiresNativeToolUpdate: boolean;
```

是否需要 Provider 原生 `tool-update`（回退到不支持目标时显式失败）。

***

### summary

```ts
readonly summary: string;
```

中文用途说明。

***

### tools

```ts
readonly tools: readonly (
  | "web.search"
  | "family.lexicon"
  | "family.snapshot.read"
  | "item.read"
  | "catalog.candidates"
  | "location.candidates"
  | "container.candidates"
  | "model.candidates"
  | "item.model.find"
  | "location.read"
  | "inventory.read"
  | "capacity.read"
  | "storage.snapshot.read"
  | "search.execute"
  | "shape.lookup"
  | "coverage.query"
  | "rubric.read"
  | "memory.read"
  | "model.validate"
  | "model.compile"
  | "model.diff"
  | "model.render4"
  | "model.createDraft"
  | "model.patchDraft"
  | "review.record"
  | "review.request"
  | "memory.write"
  | "shape.gap.report")[];
```

激活的工具名（必须存在于工具注册表）。
