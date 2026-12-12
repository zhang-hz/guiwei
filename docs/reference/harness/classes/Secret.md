# Class: Secret

不可打印的密钥包装。

## Remarks

明文只在 Secret.reveal 短暂暴露；该方法只能由 Provider 适配器构造
`Authorization` 请求头时调用，禁止把返回值写入错误信息、日志或持久化字段。

## Methods

### \[custom\]()

```ts
[custom](): string;
```

Node `util.inspect`（console.log/日志格式化）场景固定返回脱敏占位符。

#### Returns

`string`

***

### toJSON()

```ts
toJSON(): string;
```

JSON 序列化场景固定返回脱敏占位符。

#### Returns

`string`

***

### toString()

```ts
toString(): string;
```

打印/模板字符串场景固定返回脱敏占位符。

#### Returns

`string`

***

### fromEnv()

```ts
static fromEnv(env: Readonly<Record<string, string | undefined>>, name: string): Secret | undefined;
```

从环境变量读取密钥。

#### Parameters

##### env

`Readonly`\<`Record`\<`string`, `string` \| `undefined`\>\>

环境变量表（通常为 `process.env`；测试可传普通对象）。

##### name

`string`

环境变量名。

#### Returns

`Secret` \| `undefined`

非空密钥；变量不存在或为空白时返回 `undefined`（交由配置层决定缺失是否致命）。

***

### fromValue()

```ts
static fromValue(value: string): Secret;
```

由已取得的明文构造密钥（部署配置已在启动阶段完成校验时使用）。

#### Parameters

##### value

`string`

明文密钥；不得为空。

#### Returns

`Secret`

密钥包装。

#### Throws

Error 明文为空时抛出（空密钥属于配置错误，快速失败）。
