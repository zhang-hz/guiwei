# Interface: BoundModelRevisionContent

revision 已解析内容（渲染所需最小字段集）。

## Properties

### assets

```ts
readonly assets: readonly ModelRevisionAssetRow[];
```

资产清单（含 ir 项）。

***

### contentDigest

```ts
readonly contentDigest: string;
```

revision 内容摘要。

***

### irAssetDigest

```ts
readonly irAssetDigest: string;
```

运行 IR 资产摘要。

***

### measurements

```ts
readonly measurements: Readonly<Record<string, unknown>>;
```

编译测量摘要（尺寸/几何统计）。

***

### runtimeProfile

```ts
readonly runtimeProfile: string;
```

内容所属 RuntimeProfile。
