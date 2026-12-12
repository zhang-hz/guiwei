# Interface: RunStatusPatch

状态迁移时允许更新的附加字段。

## Properties

### checkpoint?

```ts
readonly checkpoint?: Readonly<Record<string, unknown>> | null;
```

***

### error?

```ts
readonly error?: RunErrorInfo | null;
```

***

### fillFinishedAt?

```ts
readonly fillFinishedAt?: boolean;
```

***

### output?

```ts
readonly output?: Readonly<Record<string, unknown>> | null;
```

***

### waitingReason?

```ts
readonly waitingReason?: string | null;
```
