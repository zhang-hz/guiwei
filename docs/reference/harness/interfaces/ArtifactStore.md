# Interface: ArtifactStore

工具产物存储端口。

## Remarks

全量 canonical value 与格式化大结果必须落 `tool_artifacts` 一类的持久存储；
上下文中只保留剪枝后的 content 与 `artifactId` 引用。按保留期清理由 Host 负责。

## Methods

### get()

```ts
get(artifactId: string): Promise<StoredArtifact | null>;
```

按 artifact ID 读取；不存在返回 `null`（可由 `tool.result.read` 转为结构化错误）。

#### Parameters

##### artifactId

`string`

#### Returns

`Promise`\<[`StoredArtifact`](StoredArtifact.md) \| `null`\>

***

### put()

```ts
put(write: ArtifactWrite): Promise<ArtifactRef>;
```

写入产物并返回引用；ID 由实现生成。

#### Parameters

##### write

[`ArtifactWrite`](ArtifactWrite.md)

#### Returns

`Promise`\<[`ArtifactRef`](ArtifactRef.md)\>
