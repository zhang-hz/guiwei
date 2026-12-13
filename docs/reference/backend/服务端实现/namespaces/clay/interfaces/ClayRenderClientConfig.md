# Interface: ClayRenderClientConfig

渲染服务配置（只读）。

## Properties

### baseUrl

```ts
readonly baseUrl: string;
```

渲染服务基址（无尾斜杠；可含反代路径前缀）。

***

### concurrency

```ts
readonly concurrency: number;
```

客户端并发上限（保护渲染服务串行队列）。

***

### timeoutMs

```ts
readonly timeoutMs: number;
```

单次 HTTP 尝试超时（毫秒）。

***

### token

```ts
readonly token: string | null;
```

Bearer token；null 表示服务端未开启鉴权（仅开发）。
