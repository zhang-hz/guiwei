# Interface: CreateLoggerOptions

日志器创建选项。

## Properties

### base?

```ts
readonly base?: Readonly<Record<string, unknown>>;
```

额外固定字段（如版本号）。

***

### level

```ts
readonly level: string;
```

部署级日志级别；`silent` 仅用于测试。

***

### redactPaths

```ts
readonly redactPaths: readonly string[];
```

脱敏字段路径清单；来自配置注册表，禁止在各处重复定义。

***

### service

```ts
readonly service: string;
```

进程/服务名（写入每条日志，便于多容器检索）。
