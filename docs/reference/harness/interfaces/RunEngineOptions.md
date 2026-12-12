# Interface: RunEngineOptions

RunEngine 构造选项。

## Properties

### artifacts

```ts
readonly artifacts: ArtifactStore;
```

工具产物存储端口。

***

### clock

```ts
readonly clock: Clock;
```

时钟。

***

### executionTurnLimit?

```ts
readonly executionTurnLimit?: number;
```

生产 Run 单次执行切片的默认回合上限；省略为不限（Worker 可用请求参数收紧）。

***

### executor?

```ts
readonly executor?: ToolExecutor;
```

工具执行器；省略时用默认执行器（同一端口装配）。

***

### gateway

```ts
readonly gateway: LlmGateway;
```

Provider 网关。

***

### ids

```ts
readonly ids: IdGenerator;
```

ID 生成器。

***

### profiles

```ts
readonly profiles: ProfileRegistry;
```

Profile/Skill 注册表。

***

### prunePolicy?

```ts
readonly prunePolicy?: ToolResultPrunePolicy;
```

陈旧工具结果剪枝策略；省略使用 DSH 默认量级。

***

### store

```ts
readonly store: RunStore;
```

Run 存储端口。

***

### tools

```ts
readonly tools: ToolRegistry;
```

工具注册表。
