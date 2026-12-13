# Interface: CatalogRow

目录查询行：模型 + 当前 revision 投影。

## Properties

### assets

```ts
readonly assets: readonly {
  digest: string;
  mime: string;
  ordinal: number;
  role: string;
  sizeBytes: number;
}[];
```

当前 revision 资产清单 JSON。

***

### contentDigest

```ts
readonly contentDigest: string;
```

当前 revision 内容摘要。

***

### measurements

```ts
readonly measurements: Readonly<Record<string, unknown>>;
```

当前 revision 测量。

***

### model

```ts
readonly model: ModelRow;
```

模型行。

***

### runtimeProfile

```ts
readonly runtimeProfile: string;
```

当前 revision RuntimeProfile。
