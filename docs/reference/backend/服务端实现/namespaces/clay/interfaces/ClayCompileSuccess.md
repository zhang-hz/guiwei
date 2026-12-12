# Interface: ClayCompileSuccess

编译成功结果。

## Properties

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

规范化 IR。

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

IR 哈希。

***

### irJson

```ts
readonly irJson: string;
```

IR canonical JSON。

***

### issues

```ts
readonly issues: readonly ClayCompileIssue[];
```

warning/info issues（error 为空）。

***

### ok

```ts
readonly ok: true;
```

成功标记。

***

### sourceHash

```ts
readonly sourceHash: string;
```

源码哈希。

***

### stage

```ts
readonly stage: "done";
```

完成阶段。

***

### stats

```ts
readonly stats: ClayCompileStats;
```

统计。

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

版本向量。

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
