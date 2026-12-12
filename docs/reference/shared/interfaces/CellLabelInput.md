# Interface: CellLabelInput

格位标签的输入；用于 2D 立面、位置树与路径文案。

## Properties

### kind

```ts
readonly kind: "shelf" | "drawer" | "hanging";
```

格位类型：层板 / 抽屉 / 挂衣区。

***

### rowIndex

```ts
readonly rowIndex: number;
```

分区内行序号（从 0 开始）。

***

### sectionCount

```ts
readonly sectionCount: number;
```

柜体分区总数；大于 1 时标签带「左区/中区/右区」前缀。

***

### sectionIndex

```ts
readonly sectionIndex: number;
```

分区序号（从 0 开始）。

***

### slotCount

```ts
readonly slotCount: number;
```

该行格位数；大于 1 时层板标签带「左/中/右」后缀。

***

### slotIndex

```ts
readonly slotIndex: number;
```

行内格位序号（从 0 开始）。
