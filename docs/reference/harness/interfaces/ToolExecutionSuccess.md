# Interface: ToolExecutionSuccess

工具执行成功结果。

## Properties

### artifact

```ts
readonly artifact: ArtifactRef;
```

artifact 引用；canonical value 落存储后的定位。

***

### attempts

```ts
readonly attempts: number;
```

实际尝试次数（≥1）。

***

### canonicalValue

```ts
readonly canonicalValue: JsonValue;
```

canonical value 全量（已通过输出 schema）；供上层业务消费。

***

### content

```ts
readonly content: string;
```

按 retention 剪枝后的模型可见内容。

***

### durationMs

```ts
readonly durationMs: number;
```

执行耗时，毫秒；含重试的总耗时。

***

### ok

```ts
readonly ok: true;
```

成功标记。

***

### omittedChars

```ts
readonly omittedChars: number;
```

content 因 retention 被省略的字符数（精确值）；未剪枝为 0。

***

### presentationMeta

```ts
readonly presentationMeta: JsonValue;
```

UI 回放 meta。
