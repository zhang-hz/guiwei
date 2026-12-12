# Interface: CommandContext

单次命令上下文。

## Properties

### actor

```ts
readonly actor: ModelLibraryActor;
```

执行者快照（端口回调为内部执行者）。

***

### requestId

```ts
readonly requestId: string;
```

请求/任务关联 id（贯穿事务与日志）。
