# Interface: ClayRenderPort

渲染端口。

## Methods

### render()

```ts
render(request: ClayRenderRequest): Promise<ClayAuthoringRenderResult>;
```

渲染 IR。

#### Parameters

##### request

[`ClayRenderRequest`](ClayRenderRequest.md)

IR、视图与目的。

#### Returns

`Promise`\<[`ClayAuthoringRenderResult`](ClayAuthoringRenderResult.md)\>

图片身份；失败抛基础设施错误。
