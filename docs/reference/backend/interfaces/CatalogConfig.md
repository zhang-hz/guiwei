# Interface: CatalogConfig

商品目录配置分组。

## Properties

### apiKey

```ts
readonly apiKey: string | undefined;
```

第三方目录密钥；只允许服务端读取。

***

### baseUrl

```ts
readonly baseUrl: string | undefined;
```

第三方目录服务地址（可选，关闭或缺省时目录能力按未命中降级）。

***

### enabled

```ts
readonly enabled: boolean;
```

部署级商品目录开关。
