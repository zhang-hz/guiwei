# Function: renderVersionManifest()

```ts
function renderVersionManifest(nowMs?: number): {
  clientRendererVersion: string;
  expected: {
     compilerVersion: string;
     irVersion: number;
     kitVersion: string;
     presetVersion: string;
     rendererVersion: string;
     threeVersion: string;
     viewSetVersion: string;
  };
  protocolVersion: 1;
  serverTimeMs: number;
};
```

服务端期望版本清单（客户端注册前比对；版本不一致时页面一次性刷新）。

## Parameters

### nowMs?

`number` = `...`

## Returns

清单响应（协议版本/期望版本/服务端时间）。

### clientRendererVersion

```ts
clientRendererVersion: string;
```

期望的客户端渲染器版本（重复字段便于客户端仅比较一个值）。

### expected

```ts
expected: {
  compilerVersion: string;
  irVersion: number;
  kitVersion: string;
  presetVersion: string;
  rendererVersion: string;
  threeVersion: string;
  viewSetVersion: string;
} = ClayRenderClientVersionReport;
```

#### expected.compilerVersion

```ts
compilerVersion: string;
```

#### expected.irVersion

```ts
irVersion: number;
```

#### expected.kitVersion

```ts
kitVersion: string;
```

#### expected.presetVersion

```ts
presetVersion: string;
```

#### expected.rendererVersion

```ts
rendererVersion: string;
```

#### expected.threeVersion

```ts
threeVersion: string;
```

#### expected.viewSetVersion

```ts
viewSetVersion: string;
```

### protocolVersion

```ts
protocolVersion: 1;
```

### serverTimeMs

```ts
serverTimeMs: number;
```

服务端时间（epoch ms）。
