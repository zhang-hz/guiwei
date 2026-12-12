# Interface: ParsedCsv

CSV 解析结果。

## Properties

### header

```ts
readonly header: readonly string[];
```

表头（去空白）。

***

### rows

```ts
readonly rows: readonly (readonly string[])[];
```

数据行（每行列数与表头一致）。
