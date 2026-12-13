# Interface: RunSpec

生产 Run 冻结的恢复规格；检查点内保存，恢复时不重读请求对象。

## Properties

### budget

```ts
readonly budget: RunBudgetLimits;
```

Run 预算上限。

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

归属能力 ID。

***

### outputSchema

```ts
readonly outputSchema: JsonSchema | null;
```

输出 schema；`null` 表示纯文本输出。

***

### profileId

```ts
readonly profileId: string;
```

Profile ID。

***

### profileVersion

```ts
readonly profileVersion: string;
```

Profile 版本。

***

### promptBinding

```ts
readonly promptBinding: PromptBinding;
```

Prompt/Schema 版本与生成参数。

***

### scope

```ts
readonly scope: RunScope;
```

Run 作用域。

***

### skillIds

```ts
readonly skillIds: readonly string[];
```

加载的 Skill ID 列表；运行时 Run 恒为空。

***

### toolSwitches

```ts
readonly toolSwitches: ToolSwitchConfig;
```

管理端工具开关快照；Run 内不变。
