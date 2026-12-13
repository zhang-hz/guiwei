# Function: isAiToolName()

```ts
function isAiToolName(value: string): value is "web.search" | "family.lexicon" | "family.snapshot.read" | "item.read" | "catalog.candidates" | "location.candidates" | "container.candidates" | "model.candidates" | "item.model.find" | "location.read" | "inventory.read" | "capacity.read" | "storage.snapshot.read" | "search.execute" | "shape.lookup" | "coverage.query" | "rubric.read" | "memory.read" | "model.validate" | "model.compile" | "model.diff" | "model.render4" | "model.createDraft" | "model.patchDraft" | "review.record" | "review.request" | "memory.write" | "shape.gap.report";
```

判断字符串是否为合法工具名。

## Parameters

### value

`string`

待判断值。

## Returns

value is "web.search" \| "family.lexicon" \| "family.snapshot.read" \| "item.read" \| "catalog.candidates" \| "location.candidates" \| "container.candidates" \| "model.candidates" \| "item.model.find" \| "location.read" \| "inventory.read" \| "capacity.read" \| "storage.snapshot.read" \| "search.execute" \| "shape.lookup" \| "coverage.query" \| "rubric.read" \| "memory.read" \| "model.validate" \| "model.compile" \| "model.diff" \| "model.render4" \| "model.createDraft" \| "model.patchDraft" \| "review.record" \| "review.request" \| "memory.write" \| "shape.gap.report"

在 [AI\_TOOL\_NAMES](../variables/AI_TOOL_NAMES.md) 中时返回 `true`。
