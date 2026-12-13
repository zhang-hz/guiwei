# Interface: AiProfileDefinition

Profile 静态定义：能力、宿主、基础工具、延迟 Skill、闸门与阶段。

## Properties

### capability

```ts
readonly capability: 
  | "model.review"
  | "add_item"
  | "complete_item"
  | "storage_advice"
  | "find.parse"
  | "find.answer"
  | "web.search"
  | "model.author"
  | "system.memory";
```

归属能力 ID（用于计量与成本归因）。

***

### deferredSkills

```ts
readonly deferredSkills: readonly ("model.batch" | "model.shape-gap" | "model.sampling")[];
```

可加载的延迟 Skill ID；运行时 Profile 为空。

***

### gate

```ts
readonly gate: AiGateRequirement | null;
```

人工闸门；无闸门为 `null`。

***

### host

```ts
readonly host: "runtime" | "production";
```

承载宿主：`runtime` = API 同步；`production` = Worker 持久。

***

### id

```ts
readonly id: 
  | "ai.storage_advice"
  | "ai.add_item"
  | "ai.complete_item"
  | "ai.find_fast"
  | "ai.model_author"
  | "ai.model_review"
  | "ai.model_batch"
  | "ai.system_memory";
```

Profile ID（全局唯一）。

***

### phase

```ts
readonly phase: "p0" | "p1";
```

首版阶段。

***

### summary

```ts
readonly summary: string;
```

中文用途说明（管理端/审计，不进入模型 Prompt）。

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

基础工具白名单（随 Profile 激活）。
