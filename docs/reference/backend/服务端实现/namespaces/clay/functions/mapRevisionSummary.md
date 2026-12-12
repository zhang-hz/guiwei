# Function: mapRevisionSummary()

```ts
function mapRevisionSummary(row: ClayRevisionRow, urls: ClayAssetUrls): {
  compileColor: string;
  compileDimsCm: [number, number, number];
  createdAt: string;
  generator: string | null;
  irHash: string;
  irUrl: string;
  origin: "system" | "ai_generated" | "human_edited";
  previewUrls: string[];
  revision: number;
  revisionHash: string;
  sourceHash: string;
  stats: {
     irBytes?: number;
     nodes: number;
     parts: number;
     sourceBytes?: number;
     triangles: number;
  };
  status: "deprecated" | "archived" | "processing" | "available";
  thumbUrl: string | null;
  versions: {
     clayIrVersion: number;
     compilerVersion: string;
     kitVersion: string;
     qualityProfile: "standard";
     sandboxVersion: string;
  };
};
```

把数据库行映射为 revision 摘要 DTO。

## Parameters

### row

[`ClayRevisionRow`](../interfaces/ClayRevisionRow.md)

### urls

[`ClayAssetUrls`](../interfaces/ClayAssetUrls.md)

## Returns

### compileColor

```ts
compileColor: string = HexColor;
```

编译时物品主色。

### compileDimsCm

```ts
compileDimsCm: [number, number, number];
```

编译时目标尺寸（cm）。

### createdAt

```ts
createdAt: string = Timestamp;
```

创建时间（UTC）。

### generator

```ts
generator: string | null;
```

生成器标识（可空）。

### irHash

```ts
irHash: string = ClayHashHex;
```

IR 内容哈希（sha256）。

### irUrl

```ts
irUrl: string;
```

IR 只读 URL。

### origin

```ts
origin: "system" | "ai_generated" | "human_edited";
```

来源。

### previewUrls

```ts
previewUrls: string[];
```

hero + 4 technical 资产 URL（固定顺序）。

### revision

```ts
revision: number;
```

revision 号（≥1，单调递增）。

### revisionHash

```ts
revisionHash: string = ClayHashHex;
```

revision 内容身份（sha256）。

### sourceHash

```ts
sourceHash: string = ClayHashHex;
```

源码哈希（sha256，normalizeSource 后）。

### stats

```ts
stats: {
  irBytes?: number;
  nodes: number;
  parts: number;
  sourceBytes?: number;
  triangles: number;
} = ClayIRStats;
```

结构统计。

#### stats.irBytes?

```ts
irBytes?: number;
```

IR 序列化字节数。

#### stats.nodes

```ts
nodes: number;
```

节点数（含 group）。

#### stats.parts

```ts
parts: number;
```

部件数（非 group 节点）。

#### stats.sourceBytes?

```ts
sourceBytes?: number;
```

源码字节数（仅 revision 记录；IR 本身不含）。

#### stats.triangles

```ts
triangles: number;
```

三角面数（编译期测算，渲染前复核）。

### status

```ts
status: "deprecated" | "archived" | "processing" | "available";
```

内容状态。

### thumbUrl

```ts
thumbUrl: string | null;
```

缩略图 URL（可空）。

### versions

```ts
versions: {
  clayIrVersion: number;
  compilerVersion: string;
  kitVersion: string;
  qualityProfile: "standard";
  sandboxVersion: string;
} = ClayVersionVector;
```

版本向量。

#### versions.clayIrVersion

```ts
clayIrVersion: number;
```

IR 版本。

#### versions.compilerVersion

```ts
compilerVersion: string;
```

编译器版本。

#### versions.kitVersion

```ts
kitVersion: string;
```

Kit 版本。

#### versions.qualityProfile

```ts
qualityProfile: "standard";
```

质量档（Clay 固定 standard）。

#### versions.sandboxVersion

```ts
sandboxVersion: string;
```

沙箱版本。
