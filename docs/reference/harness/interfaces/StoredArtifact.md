# Interface: StoredArtifact

已存储的工具产物。

## Properties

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

### ref

```ts
readonly ref: ArtifactRef;
```

产物引用。

***

### renderedContent

```ts
readonly renderedContent: string;
```

完整 content。

***

### runId

```ts
readonly runId: string;
```

所属 Run ID。
