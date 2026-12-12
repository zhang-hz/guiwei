# Interface: ApiConfig

API 传输层配置分组。

## Properties

### host

```ts
readonly host: string;
```

监听地址；容器内为 0.0.0.0，本机开发默认 127.0.0.1（不得默认暴露到局域网）。

***

### port

```ts
readonly port: number;
```

监听端口；仅宿主入口回环/本机隧道访问，默认 3000。

***

### sseMaxConnections

```ts
readonly sseMaxConnections: number;
```

每 API 进程允许的 SSE 连接上限。
