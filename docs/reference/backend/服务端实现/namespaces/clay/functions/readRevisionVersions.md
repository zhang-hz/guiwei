# Function: readRevisionVersions()

```ts
function readRevisionVersions(row: ClayRevisionRow): {
  clayIrVersion: number;
  compilerVersion: string;
  kitVersion: string;
  qualityProfile: "standard";
  sandboxVersion: string;
};
```

把数据库行映射为 revision 版本向量。

## Parameters

### row

[`ClayRevisionRow`](../interfaces/ClayRevisionRow.md)

## Returns

### clayIrVersion

```ts
clayIrVersion: number;
```

IR 版本。

### compilerVersion

```ts
compilerVersion: string;
```

编译器版本。

### kitVersion

```ts
kitVersion: string;
```

Kit 版本。

### qualityProfile

```ts
qualityProfile: "standard";
```

质量档（Clay 固定 standard）。

### sandboxVersion

```ts
sandboxVersion: string;
```

沙箱版本。
