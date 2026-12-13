# Interface: CatalogConfig

商品目录配置分组。

## Properties

### apiKey

```ts
readonly apiKey: string | undefined;
```

第三方目录密钥；缺失时第三方目录关闭，只读本地目录与永久缓存。

***

### baseUrl

```ts
readonly baseUrl: string;
```

第三方目录完整接入点地址（含 `/66-22`）；缺省为 ShowAPI 66-22 商品条码接入点。

***

### enabled

```ts
readonly enabled: boolean;
```

部署级商品目录开关；关闭时第三方不调用，本地目录与永久缓存仍可读。
