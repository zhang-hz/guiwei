# Class: SequenceIdGenerator

递增 ID 生成器；测试断言稳定。

## Implements

- [`IdGenerator`](../interfaces/IdGenerator.md)

## Constructors

### Constructor

```ts
new SequenceIdGenerator(prefix?: string): SequenceIdGenerator;
```

#### Parameters

##### prefix?

`string` = `'id_'`

#### Returns

`SequenceIdGenerator`

## Methods

### next()

```ts
next(prefix?: string): string;
```

返回下一个序列 ID。

#### Parameters

##### prefix?

`string`

#### Returns

`string`

#### Implementation of

[`IdGenerator`](../interfaces/IdGenerator.md).[`next`](../interfaces/IdGenerator.md#next)
