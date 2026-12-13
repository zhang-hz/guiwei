# Interface: DatabaseHealth

数据库健康快照。

## Properties

### errorCode

```ts
readonly errorCode: string | undefined;
```

失败时的 SQLSTATE 或错误标识；成功时为 undefined。

***

### latencyMs

```ts
readonly latencyMs: number;
```

健康查询往返延迟（毫秒）；失败时为 -1。

***

### ok

```ts
readonly ok: boolean;
```

能成功执行最小查询时为 true。

***

### serverVersion

```ts
readonly serverVersion: string | undefined;
```

服务端报告的主版本号（如 `17.11`）；失败或未取到时为 undefined。
