# Function: createClayTerminalCleanup()

```ts
function createClayTerminalCleanup(): RunTerminalCleanupPort;
```

创建 RunsService 的终态清理端口：生产 Run 进入终态时删除其工作区。

## Returns

[`RunTerminalCleanupPort`](../../../../interfaces/RunTerminalCleanupPort.md)

幂等的终态清理端口。
