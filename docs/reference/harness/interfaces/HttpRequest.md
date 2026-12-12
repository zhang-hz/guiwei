# Interface: HttpRequest

一次 HTTP 传输请求；由适配器构造，不含密钥以外的元数据。

## Properties

### body

```ts
readonly body: string;
```

请求体 JSON 文本。

***

### headers

```ts
readonly headers: Readonly<Record<string, string>>;
```

请求头；`Authorization` 含明文密钥，禁止记录。

***

### method

```ts
readonly method: "POST";
```

HTTP 方法；当前固定 POST。

***

### signal

```ts
readonly signal: AbortSignal;
```

取消信号。

***

### url

```ts
readonly url: string;
```

绝对 URL。
