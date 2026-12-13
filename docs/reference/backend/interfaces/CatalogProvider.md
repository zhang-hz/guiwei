# Interface: CatalogProvider

第三方商品目录端口（单次查询，不做重试与缓存）。

## Properties

### name

```ts
readonly name: string;
```

provider 标识（用于安全日志字段）。

## Methods

### lookup()

```ts
lookup(barcode: string, signal: AbortSignal): Promise<CatalogProviderOutcome>;
```

查询一个规范化条码。

#### Parameters

##### barcode

`string`

8–14 位数字条码（调用方已完成制式与校验位校验）。

##### signal

`AbortSignal`

协作取消信号；超时/总预算到点时由调用方中止。

#### Returns

`Promise`\<[`CatalogProviderOutcome`](../type-aliases/CatalogProviderOutcome.md)\>

命中、未收录或错误分类；预期网络/HTTP 失败不抛异常。

#### Throws

仅当实现自身存在编程错误时可能抛出；目录服务会把异常按不可重试错误降级。
