# Interface: RunEngineDeps

RunEngine 依赖集合；全部为端口或内核组件，不依赖具体数据库/框架。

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

### executor

```ts
readonly executor: ToolExecutor;
```

工具执行器。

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

### prunePolicy

```ts
readonly prunePolicy: ToolResultPrunePolicy;
```

陈旧工具结果剪枝策略。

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
