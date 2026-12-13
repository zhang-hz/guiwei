# Interface: UnitConversionFailure

计量链换算失败结果。

## Properties

### code

```ts
readonly code: "UNIT_CHAIN_INVALID";
```

稳定错误码；换算问题固定为 `UNIT_CHAIN_INVALID`。

***

### message

```ts
readonly message: string;
```

中文说明。

***

### ok

```ts
readonly ok: false;
```

固定为 `false`。
