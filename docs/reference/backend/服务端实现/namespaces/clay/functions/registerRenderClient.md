# Function: registerRenderClient()

```ts
function registerRenderClient(
   deps: ClayRenderLeaseDeps, 
   executor: SqlExecutor, 
   input: {
  familyId: string;
  request: {
     clientKey: string;
     maxConcurrent: number;
     platform: string;
     rendererVersion: string;
     versions?: {
        compilerVersion: string;
        irVersion: number;
        kitVersion: string;
        presetVersion: string;
        rendererVersion: string;
        threeVersion: string;
        viewSetVersion: string;
     };
     views?: ("hero" | "front" | "right" | "back" | "left" | "thumb")[];
     visible?: boolean;
     webgl: boolean;
     webgl2?: boolean;
  };
  sessionId?: string;
  userId: string;
}
): Promise<{
  client: ClayRenderClientRow;
  response: {
     clientId: string;
     clientRenderEnabled: boolean;
     heartbeatTtlMs: number;
     leaseTtlMs: number;
     needReload?: boolean;
     serverTimeMs: number;
     versionMismatch?: string[];
  };
}>;
```

客户端注册：upsert 在线租约行。

## Parameters

### deps

[`ClayRenderLeaseDeps`](../interfaces/ClayRenderLeaseDeps.md)

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

### input

#### familyId

`string`

#### request

\{
  `clientKey`: `string`;
  `maxConcurrent`: `number`;
  `platform`: `string`;
  `rendererVersion`: `string`;
  `versions?`: \{
     `compilerVersion`: `string`;
     `irVersion`: `number`;
     `kitVersion`: `string`;
     `presetVersion`: `string`;
     `rendererVersion`: `string`;
     `threeVersion`: `string`;
     `viewSetVersion`: `string`;
  \};
  `views?`: (`"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"` \| `"thumb"`)[];
  `visible?`: `boolean`;
  `webgl`: `boolean`;
  `webgl2?`: `boolean`;
\}

#### request.clientKey

`string` = `...`

客户端稳定键（同一浏览器/设备生成；服务端按 family+user+key 幂等复用）。

#### request.maxConcurrent

`number` = `...`

并发租约上限（1–4；服务端单客户端仍串行）。

#### request.platform

`string` = `...`

平台标识（如 `web-chromium/win32`）。

#### request.rendererVersion

`string` = `...`

客户端渲染器版本（`clay-client/…`，进产物 meta，不与服务端 rendererVersion 混用）。

#### request.versions?

\{
  `compilerVersion`: `string`;
  `irVersion`: `number`;
  `kitVersion`: `string`;
  `presetVersion`: `string`;
  `rendererVersion`: `string`;
  `threeVersion`: `string`;
  `viewSetVersion`: `string`;
\} = `...`

客户端版本报告（缺失时服务端按 rendererVersion 前缀校验，仅为兼容旧客户端）。

#### request.versions.compilerVersion

`string` = `...`

#### request.versions.irVersion

`number` = `...`

#### request.versions.kitVersion

`string` = `...`

#### request.versions.presetVersion

`string` = `...`

#### request.versions.rendererVersion

`string` = `...`

#### request.versions.threeVersion

`string` = `...`

#### request.versions.viewSetVersion

`string` = `...`

#### request.views?

(`"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"` \| `"thumb"`)[] = `...`

支持视图（缺省=全部）。

#### request.visible?

`boolean` = `...`

页面是否前台可见。

#### request.webgl

`boolean` = `...`

是否具备 WebGL 能力（false 时服务端不派发任务）。

#### request.webgl2?

`boolean` = `...`

WebGL2 是否可用（服务端只向 WebGL2 客户端派发）。

#### sessionId?

`string`

#### userId

`string`

## Returns

`Promise`\<\{
  `client`: [`ClayRenderClientRow`](../interfaces/ClayRenderClientRow.md);
  `response`: \{
     `clientId`: `string`;
     `clientRenderEnabled`: `boolean`;
     `heartbeatTtlMs`: `number`;
     `leaseTtlMs`: `number`;
     `needReload?`: `boolean`;
     `serverTimeMs`: `number`;
     `versionMismatch?`: `string`[];
  \};
\}\>
