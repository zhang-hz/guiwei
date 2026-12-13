# Interface: ClayCompilePayload

编译成功产物（source→IR 的唯一权威形态）。

## Properties

### compileColor

```ts
readonly compileColor: string;
```

编译期实际使用的主色（写入 revision 供物品覆盖/审计）。

***

### compileDimsCm

```ts
readonly compileDimsCm: readonly [number, number, number];
```

编译期实际使用的目标尺寸 cm。

***

### ir

```ts
readonly ir: {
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
```

完整 Clay IR。

#### format

```ts
format: "guiwei.clay.scene";
```

格式标识（固定）。

#### kitVersion

```ts
kitVersion: string;
```

产出该 IR 的 Kit 版本。

#### palette

```ts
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
} = ClayIRPalette;
```

调色板。

##### palette.accent

```ts
accent: string = HexColor;
```

强调色（shade(+0.2)）。

##### palette.dark

```ts
dark: string = HexColor;
```

最暗暖深。

##### palette.glow

```ts
glow: string = HexColor;
```

自发光暖光。

##### palette.ink

```ts
ink: string = HexColor;
```

墨色（镜片/深色构件）。

##### palette.light

```ts
light: string = HexColor;
```

高光暖白。

##### palette.paper

```ts
paper: string = HexColor;
```

纸白。

##### palette.primary

```ts
primary: string = HexColor;
```

主色（物品色）。

##### palette.rubber

```ts
rubber: string = HexColor;
```

橡胶色。

##### palette.secondary

```ts
secondary: string = HexColor;
```

次色（shade(-0.14)）。

#### root

```ts
root: ClayGroupNode = ClayGroupNode;
```

根节点（必须是 group）。

#### units

```ts
units: "cm";
```

单位（固定 cm）。

#### version

```ts
version: 2;
```

IR 版本（固定 2）。

***

### irHash

```ts
readonly irHash: string;
```

IR canonical JSON 哈希（64 hex）。

***

### paletteRemap

```ts
readonly paletteRemap: readonly {
  amount?: number;
  compiledColor: string;
  key?: "paper" | "ink" | "light" | "dark" | "rubber" | "glow";
  kind: "primary" | "semantic";
}[];
```

颜色重着色元数据（派生，不进哈希）。

***

### source

```ts
readonly source: string;
```

规范化后的源码（normalizeSource）。

***

### sourceHash

```ts
readonly sourceHash: string;
```

规范化源码哈希（64 hex）。

***

### stats

```ts
readonly stats: {
  irBytes?: number;
  nodes: number;
  parts: number;
  sourceBytes?: number;
  triangles: number;
};
```

结构统计（nodes/parts/triangles/sourceBytes/irBytes）。

#### irBytes?

```ts
irBytes?: number;
```

IR 序列化字节数。

#### nodes

```ts
nodes: number;
```

节点数（含 group）。

#### parts

```ts
parts: number;
```

部件数（非 group 节点）。

#### sourceBytes?

```ts
sourceBytes?: number;
```

源码字节数（仅 revision 记录；IR 本身不含）。

#### triangles

```ts
triangles: number;
```

三角面数（编译期测算，渲染前复核）。

***

### versions

```ts
readonly versions: {
  clayIrVersion: number;
  compilerVersion: string;
  kitVersion: string;
  qualityProfile: "standard";
  sandboxVersion: string;
};
```

实际编译版本向量。

#### clayIrVersion

```ts
clayIrVersion: number;
```

IR 版本。

#### compilerVersion

```ts
compilerVersion: string;
```

编译器版本。

#### kitVersion

```ts
kitVersion: string;
```

Kit 版本。

#### qualityProfile

```ts
qualityProfile: "standard";
```

质量档（Clay 固定 standard）。

#### sandboxVersion

```ts
sandboxVersion: string;
```

沙箱版本。
