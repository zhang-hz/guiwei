# Interface: ClayRenderJobRenderer

渲染器端口（生产=ClayRenderClient 适配器；测试=假实现）。

## Methods

### render()

```ts
render(ir: {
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
}, options: ClayRenderCallOptions): Promise<ClayRenderResult>;
```

渲染 IR（失败抛 `ClayRenderClientError`）。

#### Parameters

##### ir

###### format

`"guiwei.clay.scene"` = `...`

格式标识（固定）。

###### kitVersion

`string` = `...`

产出该 IR 的 Kit 版本。

###### palette

\{
  `accent`: `string`;
  `dark`: `string`;
  `glow`: `string`;
  `ink`: `string`;
  `light`: `string`;
  `paper`: `string`;
  `primary`: `string`;
  `rubber`: `string`;
  `secondary`: `string`;
\} = `ClayIRPalette`

调色板。

###### palette.accent

`string` = `HexColor`

强调色（shade(+0.2)）。

###### palette.dark

`string` = `HexColor`

最暗暖深。

###### palette.glow

`string` = `HexColor`

自发光暖光。

###### palette.ink

`string` = `HexColor`

墨色（镜片/深色构件）。

###### palette.light

`string` = `HexColor`

高光暖白。

###### palette.paper

`string` = `HexColor`

纸白。

###### palette.primary

`string` = `HexColor`

主色（物品色）。

###### palette.rubber

`string` = `HexColor`

橡胶色。

###### palette.secondary

`string` = `HexColor`

次色（shade(-0.14)）。

###### root

`ClayGroupNode` = `ClayGroupNode`

根节点（必须是 group）。

###### units

`"cm"` = `...`

单位（固定 cm）。

###### version

`2` = `...`

IR 版本（固定 2）。

##### options

[`ClayRenderCallOptions`](ClayRenderCallOptions.md)

#### Returns

`Promise`\<[`ClayRenderResult`](ClayRenderResult.md)\>

***

### resolveIdentity()?

```ts
resolveIdentity?(): Promise<ClayRenderIdentity>;
```

渲染器身份（用于渲染前幂等查重；缺省则仅渲染后查重）。

#### Returns

`Promise`\<[`ClayRenderIdentity`](ClayRenderIdentity.md)\>
