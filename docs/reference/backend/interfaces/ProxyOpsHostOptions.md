# Interface: ProxyOpsHostOptions

代理客户端选项。

## Properties

### socketPath

```ts
readonly socketPath: string;
```

Unix socket 绝对路径（由部署注入；不进入响应/日志）。

***

### timeoutMs?

```ts
readonly timeoutMs?: number;
```

连接与响应超时（毫秒）；默认 3000。
