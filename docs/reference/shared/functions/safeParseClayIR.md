# Function: safeParseClayIR()

```ts
function safeParseClayIR(input: unknown): 
  | {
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
}
  | null;
```

安全解析 Clay IR。

## Parameters

### input

`unknown`

未知输入。

## Returns

成功时返回 IR，失败时返回 `null`。

### Type Literal

```ts
{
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
}
```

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

`null`
