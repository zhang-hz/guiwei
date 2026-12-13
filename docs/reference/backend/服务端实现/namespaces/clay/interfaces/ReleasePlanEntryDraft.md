# Interface: ReleasePlanEntryDraft

计划中的模型条目（与共享 DTO 形状一致）。

## Properties

### bindings?

```ts
readonly bindings?: number;
```

目标环境物品绑定数（仅 remove 条目携带）。

***

### currentRevisionDigest

```ts
readonly currentRevisionDigest: string | null;
```

目标环境当前指针摘要；新增为 null。

***

### id

```ts
readonly id: string;
```

模型 id。

***

### name

```ts
readonly name: string;
```

展示名。
