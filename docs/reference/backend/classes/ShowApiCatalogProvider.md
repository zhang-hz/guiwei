# Class: ShowApiCatalogProvider

ShowAPI 66-22 商品条码 provider。

## Remarks

无状态、可并发复用；单次 `lookup` 只发起一次 HTTP 请求，重试与缓存由目录服务负责。

## Implements

- [`CatalogProvider`](../interfaces/CatalogProvider.md)

## Constructors

### Constructor

```ts
new ShowApiCatalogProvider(options: ShowApiCatalogProviderOptions): ShowApiCatalogProvider;
```

#### Parameters

##### options

[`ShowApiCatalogProviderOptions`](../interfaces/ShowApiCatalogProviderOptions.md)

#### Returns

`ShowApiCatalogProvider`

## Properties

### name

```ts
readonly name: "showapi" = SHOWAPI_PROVIDER_NAME;
```

provider 标识（用于安全日志字段）。

#### Implementation of

[`CatalogProvider`](../interfaces/CatalogProvider.md).[`name`](../interfaces/CatalogProvider.md#name)

## Methods

### lookup()

```ts
lookup(barcode: string, signal: AbortSignal): Promise<CatalogProviderOutcome>;
```

查询一个条码（单次 HTTP 尝试）。

#### Parameters

##### barcode

`string`

8–14 位数字条码。

##### signal

`AbortSignal`

协作取消信号；总预算到点时由目录服务中止。

#### Returns

`Promise`\<[`CatalogProviderOutcome`](../type-aliases/CatalogProviderOutcome.md)\>

命中、未收录或错误分类；预期网络/HTTP 失败不抛异常。

#### Implementation of

[`CatalogProvider`](../interfaces/CatalogProvider.md).[`lookup`](../interfaces/CatalogProvider.md#lookup)
