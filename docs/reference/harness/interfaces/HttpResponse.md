# Interface: HttpResponse

一次 HTTP 传输响应；正文可为错误体，适配器只解析需要的字段。

## Properties

### body

```ts
readonly body: string;
```

响应正文文本。

***

### headers?

```ts
readonly headers?: Readonly<Record<string, string>>;
```

响应头（键名大小写不敏感处理）。

***

### headersMs?

```ts
readonly headersMs?: number;
```

从发起请求到收到响应头的耗时（毫秒）；传输层可提供。

***

### status

```ts
readonly status: number;
```

HTTP 状态码。
