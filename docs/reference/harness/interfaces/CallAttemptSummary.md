# Interface: CallAttemptSummary

单次端点尝试摘要；用于 Run 步骤与审计，不含正文。

## Properties

### failureCode?

```ts
readonly failureCode?: string;
```

失败分类码；成功省略。

***

### fallbackUsed

```ts
readonly fallbackUsed: boolean;
```

是否为回退端点。

***

### latencyMs

```ts
readonly latencyMs: number;
```

尝试耗时，毫秒。

***

### model

```ts
readonly model: string;
```

模型名。

***

### providerId

```ts
readonly providerId: string;
```

Provider 标识。

***

### status

```ts
readonly status: "ok" | "error";
```

尝试结果。
