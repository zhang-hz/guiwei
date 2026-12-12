# Interface: EngineCheckpointState

Harness 引擎恢复所需状态。

## Properties

### artifactRefs

```ts
readonly artifactRefs: readonly ArtifactRef[];
```

已产生的工具产物引用；用于审计与分页读取。

***

### callVersion

```ts
readonly callVersion: string | null;
```

已确定的调用版本；未发生模型调用为 `null`。

***

### fallbackUsed

```ts
readonly fallbackUsed: boolean;
```

是否已使用过回退 Provider。

***

### loadedSkillIds

```ts
readonly loadedSkillIds: readonly string[];
```

已加载 Skill ID 列表；恢复时按同一快照解析。

***

### output

```ts
readonly output: JsonValue;
```

已通过输出 schema 校验的 canonical 输出；未完成为 `null`。

***

### outputText

```ts
readonly outputText: string | null;
```

纯文本输出；`outputSchema` 为空时使用。

***

### repairCount

```ts
readonly repairCount: number;
```

已使用的输出修复重试次数。

***

### revisionCount

```ts
readonly revisionCount: number;
```

有界修订已使用次数。

***

### spec

```ts
readonly spec: RunSpec;
```

恢复规格。

***

### stepSeq

```ts
readonly stepSeq: number;
```

`run_steps` 序号游标；恢复后追加步骤从此继续。

***

### transcript

```ts
readonly transcript: readonly LlmMessage[];
```

会话消息（每模型独立上下文；跨模型只交接摘要/产物）。

***

### turnIndex

```ts
readonly turnIndex: number;
```

累计完成的模型回合数；恢复从下一回合继续。

***

### usage

```ts
readonly usage: RunUsage;
```

累计用量。
