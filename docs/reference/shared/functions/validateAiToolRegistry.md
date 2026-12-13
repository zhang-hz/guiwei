# Function: validateAiToolRegistry()

```ts
function validateAiToolRegistry(tools?: readonly (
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
  | "shape.gap.report")[]): string[];
```

校验工具注册表自洽（命名空间/宿主/副作用）。

## Parameters

### tools?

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
  \| `"shape.gap.report"`)[] = `AI_TOOL_NAMES`

工具名列表（默认全部注册工具）。

## Returns

`string`[]

问题清单；空数组表示通过（Harness 启动时可用）。
