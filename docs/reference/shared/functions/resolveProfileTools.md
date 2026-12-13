# Function: resolveProfileTools()

```ts
function resolveProfileTools(
   profileId: 
  | "ai.storage_advice"
  | "ai.add_item"
  | "ai.complete_item"
  | "ai.find_fast"
  | "ai.model_author"
  | "ai.model_review"
  | "ai.model_batch"
  | "ai.system_memory", 
   loadedSkillIds?: readonly ("model.batch" | "model.shape-gap" | "model.sampling")[], 
   enabledTools?: Readonly<Record<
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
  | "shape.gap.report", boolean>>
): readonly (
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

解析 Profile 的可见工具集合（基础工具 ∪ 已加载 Skill 工具）。

## Parameters

### profileId

  \| `"ai.storage_advice"`
  \| `"ai.add_item"`
  \| `"ai.complete_item"`
  \| `"ai.find_fast"`
  \| `"ai.model_author"`
  \| `"ai.model_review"`
  \| `"ai.model_batch"`
  \| `"ai.system_memory"`

Profile ID。

### loadedSkillIds?

readonly (`"model.batch"` \| `"model.shape-gap"` \| `"model.sampling"`)[] = `[]`

本 Run 已加载的延迟 Skill（生产 Profile 才会生效）。

### enabledTools?

`Readonly`\<`Record`\<
  \| `"web.search"`
  \| `"family.lexicon"`
  \| `"family.snapshot.read"`
  \| `"item.read"`
  \| `"catalog.candidates"`
  \| `"location.candidates"`
  \| `"container.candidates"`
  \| `"model.candidates"`
  \| `"item.model.find"`
  \| `"location.read"`
  \| `"inventory.read"`
  \| `"capacity.read"`
  \| `"storage.snapshot.read"`
  \| `"search.execute"`
  \| `"shape.lookup"`
  \| `"coverage.query"`
  \| `"rubric.read"`
  \| `"memory.read"`
  \| `"model.validate"`
  \| `"model.compile"`
  \| `"model.diff"`
  \| `"model.render4"`
  \| `"model.createDraft"`
  \| `"model.patchDraft"`
  \| `"review.record"`
  \| `"review.request"`
  \| `"memory.write"`
  \| `"shape.gap.report"`, `boolean`\>\>

管理端工具开关；省略表示全部启用。

## Returns

readonly (
  \| `"web.search"`
  \| `"family.lexicon"`
  \| `"family.snapshot.read"`
  \| `"item.read"`
  \| `"catalog.candidates"`
  \| `"location.candidates"`
  \| `"container.candidates"`
  \| `"model.candidates"`
  \| `"item.model.find"`
  \| `"location.read"`
  \| `"inventory.read"`
  \| `"capacity.read"`
  \| `"storage.snapshot.read"`
  \| `"search.execute"`
  \| `"shape.lookup"`
  \| `"coverage.query"`
  \| `"rubric.read"`
  \| `"memory.read"`
  \| `"model.validate"`
  \| `"model.compile"`
  \| `"model.diff"`
  \| `"model.render4"`
  \| `"model.createDraft"`
  \| `"model.patchDraft"`
  \| `"review.record"`
  \| `"review.request"`
  \| `"memory.write"`
  \| `"shape.gap.report"`)[]

去重后的工具名列表；未加载的 Skill 不贡献工具。
