# Class: ResultStack

工具结果栈；一次 Run 一个实例。

## Remarks

工具串行执行，因此追加顺序即模型看到结果的顺序；`rank` 由调用方按执行序维护。

## Constructors

### Constructor

```ts
new ResultStack(): ResultStack;
```

#### Returns

`ResultStack`

## Accessors

### size

#### Get Signature

```ts
get size(): number;
```

结果数量。

##### Returns

`number`

## Methods

### all()

```ts
all(): readonly ToolResultEntry[];
```

按执行顺序返回只读结果列表。

#### Returns

readonly [`ToolResultEntry`](../interfaces/ToolResultEntry.md)[]

***

### append()

```ts
append(entry: ToolResultEntry): boolean;
```

追加一条工具结果。

#### Parameters

##### entry

[`ToolResultEntry`](../interfaces/ToolResultEntry.md)

结果记录；调用方负责保证 `callId` 在同一 Run 内唯一（重复追加直接忽略，防止恢复重放产生重复栈项）。

#### Returns

`boolean`

实际追加返回 `true`；`callId` 已存在返回 `false`。

***

### artifactRefs()

```ts
artifactRefs(): readonly ArtifactRef[];
```

提取全部 artifact 引用；用于检查点与审计。

#### Returns

readonly [`ArtifactRef`](../interfaces/ArtifactRef.md)[]

***

### clear()

```ts
clear(): void;
```

清空结果栈；Run 结束时释放引用。

#### Returns

`void`

***

### find()

```ts
find(callId: string): ToolResultEntry | undefined;
```

按调用 ID 查找结果。

#### Parameters

##### callId

`string`

工具调用 ID。

#### Returns

[`ToolResultEntry`](../interfaces/ToolResultEntry.md) \| `undefined`

命中的记录；不存在返回 `undefined`。

***

### replace()

```ts
replace(entry: ToolResultEntry): boolean;
```

按调用 ID 替换结果（恢复场景幂等重放使用）。

#### Parameters

##### entry

[`ToolResultEntry`](../interfaces/ToolResultEntry.md)

新记录；`callId` 必须已存在。

#### Returns

`boolean`

替换成功返回 `true`；不存在返回 `false`。
