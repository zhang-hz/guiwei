# Interface: RunRow

`runs` 表行。

## Properties

### call\_version

```ts
readonly call_version: string | null;
```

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
  | "system.memory"
  | null;
```

***

### checkpoint

```ts
readonly checkpoint: unknown;
```

***

### created\_at

```ts
readonly created_at: Date;
```

***

### error

```ts
readonly error: RunErrorInfo | null;
```

***

### family\_id

```ts
readonly family_id: string | null;
```

***

### finished\_at

```ts
readonly finished_at: Date | null;
```

***

### id

```ts
readonly id: string;
```

***

### input

```ts
readonly input: unknown;
```

***

### job\_id

```ts
readonly job_id: string | null;
```

***

### kind

```ts
readonly kind: "production" | "runtime";
```

***

### output

```ts
readonly output: unknown;
```

***

### profile

```ts
readonly profile: string;
```

***

### profile\_version

```ts
readonly profile_version: number | null;
```

***

### scope

```ts
readonly scope: RunScope;
```

作用域；系统库生成 Run 为 `system`，家庭 Run 为 `family`。

***

### status

```ts
readonly status: "done" | "queued" | "running" | "waiting_human" | "failed" | "canceled";
```

***

### updated\_at

```ts
readonly updated_at: Date;
```

***

### waiting\_reason

```ts
readonly waiting_reason: 
  | "family_preview"
  | "human_approval"
  | "sampling_review"
  | "model_action"
  | null;
```
