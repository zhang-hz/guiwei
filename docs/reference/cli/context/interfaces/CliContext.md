# Interface: CliContext

已装配的 CLI 上下文。

## Properties

### config

```ts
readonly config: Config;
```

部署配置（不可变）。

***

### operatorId

```ts
readonly operatorId: string;
```

解析后的离线操作者身份。

***

### pool

```ts
readonly pool: Pool;
```

数据库连接池；命令结束时由 [withCliContext](../functions/withCliContext.md) 关闭。
