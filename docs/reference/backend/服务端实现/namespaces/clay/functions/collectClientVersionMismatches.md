# Function: collectClientVersionMismatches()

```ts
function collectClientVersionMismatches(versions: 
  | {
  compilerVersion: string;
  irVersion: number;
  kitVersion: string;
  presetVersion: string;
  rendererVersion: string;
  threeVersion: string;
  viewSetVersion: string;
}
  | null
  | undefined, rendererVersion: string): readonly string[];
```

比对客户端版本报告与服务端期望清单。

## Parameters

### versions

  \| \{
  `compilerVersion`: `string`;
  `irVersion`: `number`;
  `kitVersion`: `string`;
  `presetVersion`: `string`;
  `rendererVersion`: `string`;
  `threeVersion`: `string`;
  `viewSetVersion`: `string`;
\}
  \| `null`
  \| `undefined`

客户端上报版本；null 表示旧客户端未上报（只按 rendererVersion 精确比对）。

### rendererVersion

`string`

客户端渲染器版本（注册体必填）。

## Returns

readonly `string`[]

不一致字段名列表（空数组表示一致）。
