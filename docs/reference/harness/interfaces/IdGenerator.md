# Interface: IdGenerator

可注入 ID 生成器；生产使用 UUID/ULID，测试使用可预测序列。

## Methods

### next()

```ts
next(prefix?: string): string;
```

生成唯一 ID。

#### Parameters

##### prefix?

`string`

可选前缀（如 `run_`）；由调用方决定语义。

#### Returns

`string`

全局唯一字符串。
