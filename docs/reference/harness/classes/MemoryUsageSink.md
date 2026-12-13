# Class: MemoryUsageSink

内存用量记录端口；测试断言每次尝试一行。

## Implements

- [`UsageSink`](../interfaces/UsageSink.md)

## Constructors

### Constructor

```ts
new MemoryUsageSink(): MemoryUsageSink;
```

#### Returns

`MemoryUsageSink`

## Methods

### all()

```ts
all(): readonly AiUsageRecord[];
```

已记录用量列表。

#### Returns

readonly [`AiUsageRecord`](../interfaces/AiUsageRecord.md)[]

***

### clear()

```ts
clear(): void;
```

清空。

#### Returns

`void`

***

### record()

```ts
record(record: AiUsageRecord): Promise<void>;
```

记录一次用量。

#### Parameters

##### record

[`AiUsageRecord`](../interfaces/AiUsageRecord.md)

#### Returns

`Promise`\<`void`\>

#### Implementation of

[`UsageSink`](../interfaces/UsageSink.md).[`record`](../interfaces/UsageSink.md#record)
