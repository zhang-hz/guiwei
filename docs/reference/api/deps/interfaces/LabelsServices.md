# Interface: LabelsServices

标签域服务包（码/模板/记录 + 渲染端口）。

## Properties

### codes

```ts
readonly codes: CodeService;
```

码生命周期服务（发码/resolve/列表/汇总/详情/转移/退役）。

***

### prints

```ts
readonly prints: PrintService;
```

打印记录服务（唯一写入口 + 历史列表）。

***

### renderer

```ts
readonly renderer: LabelRendererPort | undefined;
```

渲染端口（渲染实现未装配时为 undefined：预览/渲染/记录写返回 500 LABEL_RENDER_FAILED）。

***

### renders

```ts
readonly renders: RenderService;
```

渲染服务（单件 PNG/PDF 与批量预检/生成，纯读）。

***

### templates

```ts
readonly templates: TemplateService;
```

模板服务（CRUD/默认/复制/预览/默认解析链）。
