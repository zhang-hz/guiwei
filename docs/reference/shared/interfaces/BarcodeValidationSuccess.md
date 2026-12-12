# Interface: BarcodeValidationSuccess

条码校验成功结果。

## Properties

### format

```ts
readonly format: "ean13" | "ean8" | "upca" | "upce";
```

识别出的原始制式。

***

### normalized

```ts
readonly normalized: string;
```

规范化后的存储形态：EAN-8 为 8 位，其余统一为 13 位数字字符串。

***

### ok

```ts
readonly ok: true;
```

固定为 `true`，用于联合类型收窄。

***

### original

```ts
readonly original: string;
```

原始输入（保留用户输入用于展示/回溯）。
