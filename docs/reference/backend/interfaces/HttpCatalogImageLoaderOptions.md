# Interface: HttpCatalogImageLoaderOptions

下载器构造选项。

## Properties

### fetchImpl?

```ts
readonly fetchImpl?: CatalogImageFetch;
```

fetch 实现；缺省使用全局 fetch。

***

### maxBytes?

```ts
readonly maxBytes?: number;
```

响应体上限（字节）；只能收紧，不得超过 [CATALOG\_IMAGE\_MAX\_BYTES](../variables/CATALOG_IMAGE_MAX_BYTES.md)。

***

### maxRedirects?

```ts
readonly maxRedirects?: number;
```

最大重定向跳数；只能收紧，不得超过 [CATALOG\_IMAGE\_MAX\_REDIRECTS](../variables/CATALOG_IMAGE_MAX_REDIRECTS.md)。

***

### resolveHost?

```ts
readonly resolveHost?: CatalogImageResolveHost;
```

DNS 解析实现；缺省使用系统解析器。

***

### timeoutMs?

```ts
readonly timeoutMs?: number;
```

总超时（毫秒）；只能收紧，不得超过 [CATALOG\_IMAGE\_TIMEOUT\_MS](../variables/CATALOG_IMAGE_TIMEOUT_MS.md)。
