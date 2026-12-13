# Interface: ClayRenderJobRevisions

revision 读取端口（生产=ClayRevisionService；测试=假实现）。

## Methods

### getDocument()

```ts
getDocument(
   tx: SqlExecutor, 
   modelId: string, 
   revision: number
): Promise<{
  ir: {
     format: "guiwei.clay.scene";
     kitVersion: string;
     palette: {
        accent: string;
        dark: string;
        glow: string;
        ink: string;
        light: string;
        paper: string;
        primary: string;
        rubber: string;
        secondary: string;
     };
     root: ClayGroupNode;
     units: "cm";
     version: 2;
  };
  paletteRemap: {
     amount?: number;
     compiledColor: string;
     key?: "paper" | "ink" | "light" | "dark" | "rubber" | "glow";
     kind: "primary" | "semantic";
  }[];
  stats: {
     irBytes?: number;
     nodes: number;
     parts: number;
     sourceBytes?: number;
     triangles: number;
  };
  versions: {
     clayIrVersion: number;
     compilerVersion: string;
     kitVersion: string;
     qualityProfile: "standard";
     sandboxVersion: string;
  };
}>;
```

读 IR 文档（IR/paletteRemap/versions/stats）。

#### Parameters

##### tx

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

##### modelId

`string`

##### revision

`number`

#### Returns

`Promise`\<\{
  `ir`: \{
     `format`: `"guiwei.clay.scene"`;
     `kitVersion`: `string`;
     `palette`: \{
        `accent`: `string`;
        `dark`: `string`;
        `glow`: `string`;
        `ink`: `string`;
        `light`: `string`;
        `paper`: `string`;
        `primary`: `string`;
        `rubber`: `string`;
        `secondary`: `string`;
     \};
     `root`: `ClayGroupNode`;
     `units`: `"cm"`;
     `version`: `2`;
  \};
  `paletteRemap`: \{
     `amount?`: `number`;
     `compiledColor`: `string`;
     `key?`: `"paper"` \| `"ink"` \| `"light"` \| `"dark"` \| `"rubber"` \| `"glow"`;
     `kind`: `"primary"` \| `"semantic"`;
  \}[];
  `stats`: \{
     `irBytes?`: `number`;
     `nodes`: `number`;
     `parts`: `number`;
     `sourceBytes?`: `number`;
     `triangles`: `number`;
  \};
  `versions`: \{
     `clayIrVersion`: `number`;
     `compilerVersion`: `string`;
     `kitVersion`: `string`;
     `qualityProfile`: `"standard"`;
     `sandboxVersion`: `string`;
  \};
\}\>

***

### getMany()

```ts
getMany(tx: SqlExecutor, keys: readonly {
  modelId: string;
  revision: number;
}[]): Promise<readonly ClayRevisionRow[]>;
```

按键批量读 revision 行（含资产列/哈希/版本）。

#### Parameters

##### tx

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

##### keys

readonly \{
  `modelId`: `string`;
  `revision`: `number`;
\}[]

#### Returns

`Promise`\<readonly [`ClayRevisionRow`](ClayRevisionRow.md)[]\>
