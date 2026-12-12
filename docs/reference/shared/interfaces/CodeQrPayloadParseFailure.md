# Interface: CodeQrPayloadParseFailure

载荷解析失败结果。

## Properties

### code

```ts
readonly code: LabelCodeParseErrorCode;
```

稳定错误码：422 `CODE_INVALID` / 422 `CODE_CHECKSUM_FAILED`。

***

### message

```ts
readonly message: string;
```

中文说明；不含原始 URL 全文（日志与响应均不回显原文）。

***

### ok

```ts
readonly ok: false;
```

固定为 `false`。
