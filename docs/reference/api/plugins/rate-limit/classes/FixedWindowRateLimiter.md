# Class: FixedWindowRateLimiter

固定窗口限流器。

## Constructors

### Constructor

```ts
new FixedWindowRateLimiter(now?: () => number): FixedWindowRateLimiter;
```

#### Parameters

##### now?

() => `number`

时钟注入（测试确定性）；默认 Date.now。

#### Returns

`FixedWindowRateLimiter`

## Methods

### consume()

```ts
consume(
   key: string, 
   limit: number, 
   windowMs: number
): RateLimitDecision;
```

消费一次配额。

#### Parameters

##### key

`string`

限流键（端点 + 成员/家庭/IP）。

##### limit

`number`

窗口内允许次数。

##### windowMs

`number`

窗口长度（毫秒）。

#### Returns

[`RateLimitDecision`](../interfaces/RateLimitDecision.md)

判定结果。

***

### reset()

```ts
reset(): void;
```

清空计数（测试/停机使用）。

#### Returns

`void`
