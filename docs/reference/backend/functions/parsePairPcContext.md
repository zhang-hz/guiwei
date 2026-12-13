# Function: parsePairPcContext()

```ts
function parsePairPcContext(raw: unknown): {
  ipSummary: string | null;
  label: string;
  requestedAt: string;
  userAgentSummary: string;
};
```

解析数据库中的 `pc_context`（防御损坏/历史形状，不抛异常）。

## Parameters

### raw

`unknown`

jsonb 读出的未知值。

## Returns

```ts
{
  ipSummary: string | null;
  label: string;
  requestedAt: string;
  userAgentSummary: string;
}
```

归一化上下文；缺失字段使用安全默认值。

### ipSummary

```ts
ipSummary: string | null;
```

### label

```ts
label: string;
```

### requestedAt

```ts
requestedAt: string;
```

### userAgentSummary

```ts
userAgentSummary: string;
```
