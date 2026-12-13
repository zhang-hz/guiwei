# Interface: ShowApiCatalogProviderOptions

ShowAPI provider 构造选项。

## Properties

### apiKey

```ts
readonly apiKey: string;
```

appKey；只在请求查询串中出现，不写日志、不返回给调用方。

***

### baseUrl

```ts
readonly baseUrl: string;
```

接入点完整地址（含 `/66-22`）；缺省由部署配置注入。

***

### fetchImpl?

```ts
readonly fetchImpl?: CatalogFetch;
```

fetch 实现（测试注入）；缺省使用全局 fetch。

***

### timeoutMs?

```ts
readonly timeoutMs?: number;
```

单次 HTTP 尝试超时（毫秒）；缺省 [SHOWAPI\_ATTEMPT\_TIMEOUT\_MS](../variables/SHOWAPI_ATTEMPT_TIMEOUT_MS.md)。
