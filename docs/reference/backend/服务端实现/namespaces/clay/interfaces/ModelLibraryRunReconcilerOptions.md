# Interface: ModelLibraryRunReconcilerOptions

收敛选项。

## Properties

### limit?

```ts
readonly limit?: number;
```

单次扫描上限（缺省 100）。

***

### logger?

```ts
readonly logger?: AppLogger;
```

结构化日志（巡检摘要）。

***

### pool

```ts
readonly pool: Pool;
```

连接池（只读扫描）。

***

### port

```ts
readonly port: ModelLibraryRunReconcilePort;
```

模型库失败回调端口。
