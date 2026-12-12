# Interface: BarcodeValidationFailure

条码校验失败结果。

## Properties

### code

```ts
readonly code: BarcodeErrorCode;
```

稳定错误码，服务端映射 422。

***

### message

```ts
readonly message: string;
```

中文错误说明。

***

### normalized

```ts
readonly normalized: string;
```

规范化中间结果（可能为空字符串），用于错误提示。

***

### ok

```ts
readonly ok: false;
```

固定为 `false`，用于联合类型收窄。

***

### original

```ts
readonly original: string;
```

原始输入。
