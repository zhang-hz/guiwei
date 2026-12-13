# Interface: LabelCodeParseFailure

解析失败结果。

## Properties

### code

```ts
readonly code: LabelCodeParseErrorCode;
```

稳定错误码：结构问题为 `CODE_INVALID`，仅校验位问题为 `CODE_CHECKSUM_FAILED`。

***

### message

```ts
readonly message: string;
```

中文说明；前端映射到用户文案，服务端只记 code 不记原文。

***

### ok

```ts
readonly ok: false;
```

固定为 `false`，用于联合类型收窄。
