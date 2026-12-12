# Interface: CursorPosition

游标位置：排序键值序列 + 唯一 id。

## Properties

### id

```ts
readonly id: string;
```

唯一 id（打破并列，保证稳定翻页）。

***

### keys

```ts
readonly keys: readonly unknown[];
```

排序键值序列（与查询排序白名单一一对应）。
