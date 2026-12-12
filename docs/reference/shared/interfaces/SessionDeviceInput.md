# Interface: SessionDeviceInput

会话可选的展示来源字段（与 `SessionListResponse` / `AccountResponse.sessions` 对齐）。

## Properties

### deviceLabel?

```ts
deviceLabel?: string | null;
```

兼容字段：旧会话可能是原始 UA 前 120 字符。

***

### deviceName?

```ts
deviceName?: string | null;
```

服务端生成或用户命名的友好设备名。

***

### userAgent?

```ts
userAgent?: string | null;
```

兼容字段：原始 User-Agent。
