# Interface: OpsHostRequest

宿主请求时间（ISO UTC）。

## Properties

### expiresAt

```ts
readonly expiresAt: string;
```

过期时间（UTC ISO，≤ requestedAt + 600s）。

***

### operation

```ts
readonly operation: OpsOperation;
```

宿主 operation（固定白名单）。

***

### parameters

```ts
readonly parameters: Readonly<Record<string, never>>;
```

固定空参数对象；不允许任意命令/路径。

***

### requestedAt

```ts
readonly requestedAt: string;
```

请求时间（UTC ISO）。

***

### requestedBy

```ts
readonly requestedBy: string;
```

请求者内部标识（`usr_<uuid>`；仅审计投影，不作为宿主操作者身份）。

***

### requestId

```ts
readonly requestId: string;
```

内部 request id（`opreq_<uuid>`）。
