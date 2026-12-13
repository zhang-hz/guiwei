# Interface: AiCapabilityServiceOptions

AI 能力服务构造选项。

## Properties

### imageLoader?

```ts
readonly imageLoader?: AiImageLoaderPort;
```

参考图片加载端口（识别需要图片 data URL；缺省时识别返回 503，不降级）。

***

### logger?

```ts
readonly logger?: AppLogger;
```

***

### modelSnapshot?

```ts
readonly modelSnapshot?: AiModelSnapshotPort;
```

模型索引端口（模型建议需要请求内可见模型快照；缺省时建议返回 503，不降级）。

***

### now?

```ts
readonly now?: () => Date;
```

#### Returns

`Date`

***

### provider

```ts
readonly provider: AiProviderPort | null;
```

***

### search

```ts
readonly search: AiSearchPort;
```

***

### uow

```ts
readonly uow: UnitOfWork;
```
