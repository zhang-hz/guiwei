# Interface: RenderServiceOptions

渲染服务选项（只读依赖）。

## Properties

### entities

```ts
readonly entities: LabelEntityReadPort;
```

实体只读端口。

***

### executor

```ts
readonly executor: SqlExecutor;
```

只读执行器（池）。

***

### family

```ts
readonly family: LabelFamilyReadPort;
```

家庭只读端口（家庭名 meta）。

***

### glyphs?

```ts
readonly glyphs?: LabelGlyphCheckerPort;
```

字体覆盖预检（可选）。

***

### publicOrigin

```ts
readonly publicOrigin: string;
```

部署 origin（二维码载荷）。

***

### renderer?

```ts
readonly renderer?: LabelRendererPort;
```

渲染端口（未装配时渲染返回 500）。

***

### templates

```ts
readonly templates: LabelTemplateResolver;
```

模板解析端口。
