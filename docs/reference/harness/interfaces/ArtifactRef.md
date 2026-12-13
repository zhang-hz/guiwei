# Interface: ArtifactRef

工具产物引用：canonical value 落 artifact 存储后的定位信息。

## Properties

### artifactId

```ts
readonly artifactId: string;
```

artifact 稳定 ID；模型可经 `tool.result.read` 按 locator 分页读取。

***

### callId

```ts
readonly callId: string;
```

工具调用 ID；用于审计去重与重放。

***

### canonicalBytes

```ts
readonly canonicalBytes: number;
```

canonical value 的 UTF-8 字节数；用于排查大结果。

***

### contentChars

```ts
readonly contentChars: number;
```

格式化后完整 content 的字符数（未剪枝前）。

***

### toolName

```ts
readonly toolName: string;
```

产生该结果的工具名。
