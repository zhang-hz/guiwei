# Interface: ArtifactWrite

工具产物写入参数；canonical value 与完整 content 全量落库/文件。

## Properties

### callId

```ts
readonly callId: string;
```

工具调用 ID。

***

### canonicalValue

```ts
readonly canonicalValue: JsonValue;
```

canonical value 全量。

***

### createdAt

```ts
readonly createdAt: Date;
```

写入时刻（UTC）。

***

### renderedContent

```ts
readonly renderedContent: string;
```

工具 `render` 的完整 content（未剪枝）。

***

### runId

```ts
readonly runId: string;
```

所属 Run ID。

***

### toolName

```ts
readonly toolName: string;
```

产生该结果的工具名。
