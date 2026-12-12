# Interface: ClayGenerationExecContext

执行上下文（按 job/run 构造端口所需的运行期信息）。

## Properties

### familyId

```ts
readonly familyId: string | null;
```

家庭 id（系统任务为 null）。

***

### modelId?

```ts
readonly modelId?: string | null;
```

目标模型 id（已知；create 模式为提交时创建的模型）。

***

### revisionHint?

```ts
readonly revisionHint?: number;
```

revision 提示：create=1，instruction/source=baseRevision+1（仅用于 authoring 资产 meta/审计）。

***

### runId

```ts
readonly runId: string;
```

生产 Run id（Harness 调用版本/审计）。

***

### signal

```ts
readonly signal: AbortSignal;
```

取消信号（端口长耗时协作检查）。
