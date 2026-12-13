# Interface: ClayRenderClientDeps

客户端依赖（测试可注入；生产使用默认实现）。

## Properties

### fetchImpl?

```ts
readonly fetchImpl?: FetchLike;
```

***

### now?

```ts
readonly now?: () => number;
```

#### Returns

`number`

***

### randomUUID?

```ts
readonly randomUUID?: () => string;
```

#### Returns

`string`

***

### retryBaseDelayMs?

```ts
readonly retryBaseDelayMs?: number;
```

指数退避基数（毫秒，默认 200；测试可设 1）。

***

### sleep?

```ts
readonly sleep?: (ms: number) => Promise<void>;
```

#### Parameters

##### ms

`number`

#### Returns

`Promise`\<`void`\>
