# Interface: AiToolDefinition

单个工具的静态契约：命名空间、副作用与用途摘要。

## Properties

### name

```ts
readonly name: 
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
  | "shape.gap.report";
```

工具名（全局唯一，不以命名空间为前缀）。

***

### namespace

```ts
readonly namespace: "runtime" | "production" | "shared.read";
```

命名空间（决定宿主可见性）。

***

### sideEffect

```ts
readonly sideEffect: "read" | "compute" | "draft_write" | "evidence_write" | "human_handoff";
```

副作用等级（`publish` 不允许出现在注册表）。

***

### summary

```ts
readonly summary: string;
```

中文用途摘要（进入管理端/审计，不进入模型 Prompt）。
