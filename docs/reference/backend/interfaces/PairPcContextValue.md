# Interface: PairPcContextValue

手机端展示的 PC 上下文（`pc_context` jsonb 形状）。

## Properties

### ipHash

```ts
ipHash: string;
```

IP 的 SHA-256（仅用于“同一来源待批准票据上限”计数，不对外展示）。

***

### ipSummary

```ts
ipSummary: string | null;
```

脱敏 IP 摘要（不展示精确地址）。

***

### label

```ts
label: string;
```

用户可读标签（浏览器/系统摘要）。

***

### requestedAt

```ts
requestedAt: string;
```

发起时间（ISO-8601 UTC）。

***

### userAgentSummary

```ts
userAgentSummary: string;
```

浏览器/系统摘要。
