# Interface: ParsedLabelCode

解析成功结果。

## Properties

### code

```ts
readonly code: string;
```

canonical 码串（与输入逐字符一致）。

***

### namespace

```ts
readonly namespace: string;
```

家庭短标识（4 位十进制字符串）。

***

### ok

```ts
readonly ok: true;
```

固定为 `true`，用于联合类型收窄。

***

### serial

```ts
readonly serial: number;
```

序列号：1–999999。

***

### type

```ts
readonly type: LabelCodeType;
```

类型数字：1=物品、2=收纳盒。
