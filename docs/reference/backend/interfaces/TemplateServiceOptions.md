# Interface: TemplateServiceOptions

模板服务选项。

## Properties

### clock?

```ts
readonly clock?: () => Date;
```

可注入时钟。

#### Returns

`Date`

***

### entities

```ts
readonly entities: LabelEntityReadPort;
```

实体只读端口（真实样例码预览）。

***

### family

```ts
readonly family: LabelFamilyReadPort;
```

家庭只读端口（meta=家庭名样例）。

***

### glyphs?

```ts
readonly glyphs?: LabelGlyphCheckerPort;
```

字体覆盖预检（可选；未装配时由渲染实现兜底）。

***

### publicOrigin

```ts
readonly publicOrigin: string;
```

部署 origin（预览样例二维码载荷）。

***

### renderer?

```ts
readonly renderer?: LabelRendererPort;
```

渲染端口（未装配时渲染/预览返回 500 LABEL_RENDER_FAILED）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。
