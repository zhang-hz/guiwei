# Class: ClayRenderClient

渲染客户端。

## Constructors

### Constructor

```ts
new ClayRenderClient(config?: ClayRenderClientConfig, deps?: ClayRenderClientDeps): ClayRenderClient;
```

#### Parameters

##### config?

[`ClayRenderClientConfig`](../interfaces/ClayRenderClientConfig.md) = `...`

客户端配置（缺省从 env 读取）。

##### deps?

[`ClayRenderClientDeps`](../interfaces/ClayRenderClientDeps.md) = `{}`

可注入依赖（测试用）。

#### Returns

`ClayRenderClient`

## Methods

### getConfig()

```ts
getConfig(): ClayRenderClientConfig;
```

当前配置（只读副本；便于审计/指标）。

#### Returns

[`ClayRenderClientConfig`](../interfaces/ClayRenderClientConfig.md)

***

### health()

```ts
health(options?: {
  deadlineMs?: number;
  signal?: AbortSignal;
}): Promise<ClayRenderHealth>;
```

健康检查（单次；失败抛错误）。

#### Parameters

##### options?

deadline/signal。

###### deadlineMs?

`number`

###### signal?

`AbortSignal`

#### Returns

`Promise`\<`ClayRenderHealth`\>

`{ok, service, status}`。

***

### render()

```ts
render(ir: ClayIrLike, options?: ClayRenderOptions): Promise<ClayRenderResult>;
```

渲染一次 Clay IR。

#### Parameters

##### ir

`ClayIrLike`

Clay IR（服务端为唯一内容源；此处只做协议层哈希/透传）。

##### options?

[`ClayRenderOptions`](../interfaces/ClayRenderOptions.md) = `{}`

用途/视角/deadline/覆盖参数等。

#### Returns

`Promise`\<[`ClayRenderResult`](../interfaces/ClayRenderResult.md)\>

图片（buffer+sha256）、回执、`renderKey`/`derivativeKey`、canonical `irHash`。

#### Throws

`RENDER_*`（含 retryable/status/requestId）。

***

### version()

```ts
version(options?: {
  deadlineMs?: number;
  signal?: AbortSignal;
}): Promise<ClayRenderVersionInfo>;
```

版本查询（单次；失败抛错误）。

#### Parameters

##### options?

deadline/signal。

###### deadlineMs?

`number`

###### signal?

`AbortSignal`

#### Returns

`Promise`\<`ClayRenderVersionInfo`\>

渲染服务版本/平台/页面产物 sha。
