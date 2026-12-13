# Interface: ThirdPartyProductFields

第三方正缓存写入字段（已完成 provider 归一，不含源图下载结果）。

## Properties

### barcode

```ts
readonly barcode: string;
```

条码（写入 `product_barcodes`）。

***

### brand

```ts
readonly brand: string | null;
```

***

### category

```ts
readonly category: string | null;
```

***

### description

```ts
readonly description: string | null;
```

***

### manufacturer

```ts
readonly manufacturer: string | null;
```

***

### name

```ts
readonly name: string;
```

***

### sourceImageFetchedAt

```ts
readonly sourceImageFetchedAt: Date | null;
```

源图 URL 取得时间；无图时为 null。

***

### sourceImageUrl

```ts
readonly sourceImageUrl: string | null;
```

服务端内部源图地址；不进入客户端 DTO。

***

### sourceRef

```ts
readonly sourceRef: string;
```

来源键，固定为 `showapi:<barcode>`。

***

### specs

```ts
readonly specs: readonly CatalogSpec[];
```
