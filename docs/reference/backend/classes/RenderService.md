# Class: RenderService

标签渲染服务（纯读）。

## Constructors

### Constructor

```ts
new RenderService(options: RenderServiceOptions): RenderService;
```

#### Parameters

##### options

[`RenderServiceOptions`](../interfaces/RenderServiceOptions.md)

只读依赖 + 渲染/字覆盖端口 + origin。

#### Returns

`RenderService`

## Methods

### batchPdf()

```ts
batchPdf(scope: LabelsScope, input: {
  codeIds: string[];
  dryRun: boolean;
  templateId?: string;
}): Promise<BatchRenderResult>;
```

批量渲染：`dryRun=true` 返回预检 JSON；否则返回多页 PDF。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### input

码 id 列表（去重后 1..100）、模板 id、dryRun。

###### codeIds

`string`[] = `...`

码 id 列表（去重后 1..100；空白/重复由服务端规范化后计数）。

###### dryRun

`boolean` = `...`

预检模式：只读、不产出 PDF、不写记录。

###### templateId?

`string` = `...`

模板 id（缺省走默认解析链）。

#### Returns

`Promise`\<[`BatchRenderResult`](../type-aliases/BatchRenderResult.md)\>

预检结果或多页 PDF。

#### Throws

LabelDomainError 404 `CODE_NOT_FOUND`（任一码不存在/跨家庭）；422 生成阻断或删除后空集合。

***

### renderPdf()

```ts
renderPdf(
   scope: LabelsScope, 
   codeId: string, 
   query: {
  templateId?: string;
}
): Promise<SingleRenderResult>;
```

渲染单件 PDF（页面=模板物理尺寸）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### codeId

`string`

码 id。

##### query

模板 id。

###### templateId?

`string`

#### Returns

`Promise`\<[`SingleRenderResult`](../interfaces/SingleRenderResult.md)\>

单件渲染结果。

***

### renderPng()

```ts
renderPng(
   scope: LabelsScope, 
   codeId: string, 
   query: {
  scale: number;
  templateId?: string;
}
): Promise<SingleRenderResult>;
```

渲染单件 PNG（`scale=1` → png_1x，`scale=2` → png_2x 原生重绘）。

#### Parameters

##### scope

[`LabelsScope`](../interfaces/LabelsScope.md)

家庭作用域。

##### codeId

`string`

码 id。

##### query

模板 id 与缩放。

###### scale

`number`

###### templateId?

`string`

#### Returns

`Promise`\<[`SingleRenderResult`](../interfaces/SingleRenderResult.md)\>

单件渲染结果。

#### Throws

LabelDomainError 404 `CODE_NOT_FOUND`；409 `CODE_RETIRED`；422 聚合校验；500 `LABEL_RENDER_FAILED`。
