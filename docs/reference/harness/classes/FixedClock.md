# Class: FixedClock

固定时钟；测试用 `advance` 推进时间，保证超时/熔断/预算可确定。

## Implements

- [`Clock`](../interfaces/Clock.md)

## Constructors

### Constructor

```ts
new FixedClock(startIso?: string): FixedClock;
```

#### Parameters

##### startIso?

`string` = `'2026-01-01T00:00:00.000Z'`

起始时刻（ISO-8601）；默认 `2026-01-01T00:00:00.000Z`。

#### Returns

`FixedClock`

## Methods

### advance()

```ts
advance(deltaMs: number): void;
```

推进时钟。

#### Parameters

##### deltaMs

`number`

推进毫秒数，非负。

#### Returns

`void`

***

### now()

```ts
now(): Date;
```

返回当前时刻。

#### Returns

`Date`

#### Implementation of

[`Clock`](../interfaces/Clock.md).[`now`](../interfaces/Clock.md#now)
