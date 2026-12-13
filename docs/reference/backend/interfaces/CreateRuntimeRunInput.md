# Interface: CreateRuntimeRunInput

运行时 Run 创建参数（API 调用 AI 时创建，只写摘要）。

## Properties

### callVersion?

```ts
readonly callVersion?: string;
```

调用版本（Provider+模型+Prompt/Schema 组合标识）。

***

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

AI 能力；运行时 Run 必填。

***

### familyId

```ts
readonly familyId: string | null;
```

家庭 ID；系统能力为 null。

***

### input?

```ts
readonly input?: Readonly<Record<string, unknown>>;
```

输入摘要（不含用户内容全文）。

***

### profile

```ts
readonly profile: string;
```

Profile 标识与版本。

***

### profileVersion?

```ts
readonly profileVersion?: number;
```

***

### scope?

```ts
readonly scope?: RunScope;
```

作用域；缺省按 `family_id` 推导（系统能力为 system）。
