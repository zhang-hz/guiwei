# Interface: ClayRenderRequest

渲染请求。

## Properties

### background?

```ts
readonly background?: "opaque" | "transparent";
```

背景。

***

### deadlineMs?

```ts
readonly deadlineMs?: number;
```

本次渲染客户端等待上限（毫秒；缺省按用途 30s/120s）。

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

已编译 IR。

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

### irHash?

```ts
readonly irHash?: string;
```

IR 哈希（渲染回执校验）。

***

### overrides?

```ts
readonly overrides?: {
  primaryColor?: string;
  rotationY?: number;
  scale?: number;
};
```

实例覆盖。

#### primaryColor?

```ts
readonly primaryColor?: string;
```

#### rotationY?

```ts
readonly rotationY?: number;
```

#### scale?

```ts
readonly scale?: number;
```

***

### purpose

```ts
readonly purpose: ClayRenderPurpose;
```

渲染目的。

***

### signal?

```ts
readonly signal?: AbortSignal;
```

取消信号（Run 取消/Worker 停机时中止等待并取消客户端任务）。

***

### views

```ts
readonly views: readonly ("hero" | "front" | "right" | "back" | "left")[];
```

视图列表（正式流程固定五视图）。
