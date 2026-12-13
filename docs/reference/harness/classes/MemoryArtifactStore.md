# Class: MemoryArtifactStore

内存 artifact 存储；同时暴露只读查询供断言。

## Implements

- [`ArtifactStore`](../interfaces/ArtifactStore.md)

## Constructors

### Constructor

```ts
new MemoryArtifactStore(idGenerator?: IdGenerator): MemoryArtifactStore;
```

#### Parameters

##### idGenerator?

[`IdGenerator`](../interfaces/IdGenerator.md) = `...`

artifact ID 生成器；省略使用递增序列。

#### Returns

`MemoryArtifactStore`

## Accessors

### size

#### Get Signature

```ts
get size(): number;
```

写入数量；用于断言失败路径没有落库。

##### Returns

`number`

## Methods

### all()

```ts
all(): readonly StoredArtifact[];
```

全部存储产物（按写入顺序）；测试断言使用。

#### Returns

readonly [`StoredArtifact`](../interfaces/StoredArtifact.md)[]

***

### clear()

```ts
clear(): void;
```

清空；测试隔离使用。

#### Returns

`void`

***

### get()

```ts
get(artifactId: string): Promise<StoredArtifact | null>;
```

读取 artifact；不存在返回 `null`。

#### Parameters

##### artifactId

`string`

#### Returns

`Promise`\<[`StoredArtifact`](../interfaces/StoredArtifact.md) \| `null`\>

#### Implementation of

[`ArtifactStore`](../interfaces/ArtifactStore.md).[`get`](../interfaces/ArtifactStore.md#get)

***

### put()

```ts
put(write: ArtifactWrite): Promise<ArtifactRef>;
```

写入 artifact。

#### Parameters

##### write

[`ArtifactWrite`](../interfaces/ArtifactWrite.md)

#### Returns

`Promise`\<[`ArtifactRef`](../interfaces/ArtifactRef.md)\>

#### Implementation of

[`ArtifactStore`](../interfaces/ArtifactStore.md).[`put`](../interfaces/ArtifactStore.md#put)
