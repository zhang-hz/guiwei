# Variable: AI\_TOOL\_NAMES

```ts
const AI_TOOL_NAMES: readonly ["family.lexicon", "family.snapshot.read", "item.read", "catalog.candidates", "location.candidates", "container.candidates", "model.candidates", "item.model.find", "location.read", "inventory.read", "capacity.read", "storage.snapshot.read", "search.execute", "web.search", "shape.lookup", "coverage.query", "rubric.read", "memory.read", "model.validate", "model.compile", "model.diff", "model.render4", "model.createDraft", "model.patchDraft", "review.record", "review.request", "memory.write", "shape.gap.report"];
```

全部可注册工具名。

## Remarks

命名约定：点分 camelCase（首段小写、段内允许大写/数字/连字符），如 `shape.lookup`、`model.createDraft`；`^[a-z][a-zA-Z0-9-]*(\.[a-z][a-zA-Z0-9-]*)+$`。Harness `ToolRegistry` 与文档必须与本表一致；统一 kebab-case 属破坏性变更，需同批同步本表、Harness 与文档。

名称来源：model-and-ai §3.3/§3.4 的工具清单 + ai-integration §5 的工具类别描述，
与 Harness task-22 的字符串投影逐项对齐；新增/改名必须先改权威文档再同步本表。
