# Interface: LabelsMeta

请求元信息（审计 request_id 与客户端证据）。

## Properties

### ip?

```ts
readonly ip?: string;
```

客户端 IP（审计可选）。

***

### requestId

```ts
readonly requestId: string;
```

请求链路 id（`X-Request-Id`），写入审计。

***

### userAgent?

```ts
readonly userAgent?: string;
```

User-Agent（审计可选）。
