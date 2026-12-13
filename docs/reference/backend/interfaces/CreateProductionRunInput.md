# Interface: CreateProductionRunInput

生产 Run 创建参数（API 入队时与 job 同事务创建）。

## Properties

### callVersion?

```ts
readonly callVersion?: string;
```

调用版本。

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

AI 能力。

***

### familyId

```ts
readonly familyId: string | null;
```

家庭 ID；系统库生成任务为 null。

***

### input?

```ts
readonly input?: Readonly<Record<string, unknown>>;
```

输入摘要。

***

### jobId

```ts
readonly jobId: string;
```

关联任务 ID；生产 Run 必填。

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

作用域；缺省按 `family_id` 推导（系统库任务显式传 system）。
