# Interface: ParsedCellKey

解析后的 cellKey 组成部分；不含柜体完整 UUID，服务端按短 id 前缀解析柜体。

## Properties

### cabinetShortId

```ts
readonly cabinetShortId: string;
```

柜体短 id（8 位小写十六进制）。

***

### rowId

```ts
readonly rowId: string;
```

行稳定 id。

***

### sectionId

```ts
readonly sectionId: string;
```

分区稳定 id。

***

### slotIndex

```ts
readonly slotIndex: number;
```

行内格位序号（非负整数）。
