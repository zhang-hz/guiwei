# Class: RenderClientRegistry

客户端渲染注册表。

## Constructors

### Constructor

```ts
new RenderClientRegistry(deps: ClayRenderLeaseDeps): RenderClientRegistry;
```

#### Parameters

##### deps

[`ClayRenderLeaseDeps`](../interfaces/ClayRenderLeaseDeps.md)

租约配置与仓储依赖（API/worker 组合根注入）。

#### Returns

`RenderClientRegistry`

## Methods

### acknowledgeCancel()

```ts
acknowledgeCancel(executor: SqlExecutor, input: {
  clientId: string;
  familyId: string;
  sessionId: string;
  taskId: string;
}): Promise<boolean>;
```

确认取消（服务端兜底后客户端停止渲染并释放占用）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

##### input

###### clientId

`string`

###### familyId

`string`

###### sessionId

`string`

###### taskId

`string`

#### Returns

`Promise`\<`boolean`\>

是否确认成功。

***

### claim()

```ts
claim(executor: SqlExecutor, input: {
  clientId: string;
  familyId: string;
  purpose?: "model_render" | "authoring_preview";
  sessionId: string;
}): Promise<{
  serverTimeMs: number;
  task:   | {
     deadlineAtMs: number;
     expectedVersions?: {
        compilerVersion: string;
        irVersion: number;
        kitVersion: string;
        presetVersion: string;
        rendererVersion: string;
        threeVersion: string;
        viewSetVersion: string;
     };
     ir: unknown;
     irHash: string;
     kind?: "author-check" | "final-five" | "preview";
     leaseToken: string;
     modelId: string;
     purpose: "model_render" | "authoring_preview";
     renderKey: string | null;
     revision: number | null;
     serverTimeMs: number;
     taskId: string;
     views: ("hero" | "front" | "right" | "back" | "left" | "thumb")[];
     viewSetVersion: string;
   }
     | null;
}>;
```

领取一个任务（严格串行；无任务时返回 task=null）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

##### input

客户端/家庭/会话/用途过滤。

###### clientId

`string`

###### familyId

`string`

###### purpose?

`"model_render"` \| `"authoring_preview"`

###### sessionId

`string`

#### Returns

`Promise`\<\{
  `serverTimeMs`: `number`;
  `task`:   \| \{
     `deadlineAtMs`: `number`;
     `expectedVersions?`: \{
        `compilerVersion`: `string`;
        `irVersion`: `number`;
        `kitVersion`: `string`;
        `presetVersion`: `string`;
        `rendererVersion`: `string`;
        `threeVersion`: `string`;
        `viewSetVersion`: `string`;
     \};
     `ir`: `unknown`;
     `irHash`: `string`;
     `kind?`: `"author-check"` \| `"final-five"` \| `"preview"`;
     `leaseToken`: `string`;
     `modelId`: `string`;
     `purpose`: `"model_render"` \| `"authoring_preview"`;
     `renderKey`: `string` \| `null`;
     `revision`: `number` \| `null`;
     `serverTimeMs`: `number`;
     `taskId`: `string`;
     `views`: (`"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"` \| `"thumb"`)[];
     `viewSetVersion`: `string`;
   \}
     \| `null`;
\}\>

领取响应。

***

### deregister()

```ts
deregister(executor: SqlExecutor, input: {
  clientId: string;
  familyId: string;
  sessionId: string;
}): Promise<void>;
```

下线（尽力释放租约）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

##### input

客户端/家庭/会话。

###### clientId

`string`

###### familyId

`string`

###### sessionId

`string`

#### Returns

`Promise`\<`void`\>

***

### expireStale()

```ts
expireStale(executor: SqlExecutor): Promise<number>;
```

过期客户端清理（心跳丢失/关闭页面；租约到期后不再派发）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

#### Returns

`Promise`\<`number`\>

置 offline 的客户端数。

***

### getDeps()

```ts
getDeps(): ClayRenderLeaseDeps;
```

当前依赖（只读；测试/诊断）。

#### Returns

[`ClayRenderLeaseDeps`](../interfaces/ClayRenderLeaseDeps.md)

***

### heartbeat()

```ts
heartbeat(executor: SqlExecutor, input: {
  clientId: string;
  familyId: string;
  request: {
     currentTaskId?: string;
     state?: "idle" | "busy";
     visible?: boolean;
  };
  sessionId: string;
}): Promise<{
  canceledTaskIds?: string[];
  clientRenderEnabled: boolean;
  leaseTtlMs: number;
  needReload?: boolean;
  revoke: boolean;
  serverTimeMs: number;
}>;
```

心跳（刷新在线租约与在途任务租约）。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

##### input

###### clientId

`string`

###### familyId

`string`

###### request

\{
  `currentTaskId?`: `string`;
  `state?`: `"idle"` \| `"busy"`;
  `visible?`: `boolean`;
\}

###### request.currentTaskId?

`string` = `...`

###### request.state?

`"idle"` \| `"busy"` = `...`

###### request.visible?

`boolean` = `...`

页面是否前台可见（后台页面不领取新任务）。

###### sessionId

`string`

#### Returns

`Promise`\<\{
  `canceledTaskIds?`: `string`[];
  `clientRenderEnabled`: `boolean`;
  `leaseTtlMs`: `number`;
  `needReload?`: `boolean`;
  `revoke`: `boolean`;
  `serverTimeMs`: `number`;
\}\>

心跳响应（revoke/needReload/canceledTaskIds）。

***

### register()

```ts
register(executor: SqlExecutor, input: {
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
  sessionId: string;
  userId: string;
}): Promise<{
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

注册/复用渲染客户端。

#### Parameters

##### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

##### input

家庭/用户/会话与注册体。

###### familyId

`string`

###### request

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

###### request.clientKey

`string` = `...`

客户端稳定键（同一浏览器/设备生成；服务端按 family+user+key 幂等复用）。

###### request.maxConcurrent

`number` = `...`

并发租约上限（1–4；服务端单客户端仍串行）。

###### request.platform

`string` = `...`

平台标识（如 `web-chromium/win32`）。

###### request.rendererVersion

`string` = `...`

客户端渲染器版本（`clay-client/…`，进产物 meta，不与服务端 rendererVersion 混用）。

###### request.versions?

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

###### request.versions.compilerVersion

`string` = `...`

###### request.versions.irVersion

`number` = `...`

###### request.versions.kitVersion

`string` = `...`

###### request.versions.presetVersion

`string` = `...`

###### request.versions.rendererVersion

`string` = `...`

###### request.versions.threeVersion

`string` = `...`

###### request.versions.viewSetVersion

`string` = `...`

###### request.views?

(`"hero"` \| `"front"` \| `"right"` \| `"back"` \| `"left"` \| `"thumb"`)[] = `...`

支持视图（缺省=全部）。

###### request.visible?

`boolean` = `...`

页面是否前台可见。

###### request.webgl

`boolean` = `...`

是否具备 WebGL 能力（false 时服务端不派发任务）。

###### request.webgl2?

`boolean` = `...`

WebGL2 是否可用（服务端只向 WebGL2 客户端派发）。

###### sessionId

`string`

###### userId

`string`

#### Returns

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

客户端行与注册响应。

#### Throws

版本不一致（409 + needReload）。

***

### versionManifest()

```ts
versionManifest(): {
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

版本清单响应（客户端注册前拉取）。

#### Returns

##### clientRendererVersion

```ts
clientRendererVersion: string;
```

期望的客户端渲染器版本（重复字段便于客户端仅比较一个值）。

##### expected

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

###### expected.compilerVersion

```ts
compilerVersion: string;
```

###### expected.irVersion

```ts
irVersion: number;
```

###### expected.kitVersion

```ts
kitVersion: string;
```

###### expected.presetVersion

```ts
presetVersion: string;
```

###### expected.rendererVersion

```ts
rendererVersion: string;
```

###### expected.threeVersion

```ts
threeVersion: string;
```

###### expected.viewSetVersion

```ts
viewSetVersion: string;
```

##### protocolVersion

```ts
protocolVersion: 1;
```

##### serverTimeMs

```ts
serverTimeMs: number;
```

服务端时间（epoch ms）。
