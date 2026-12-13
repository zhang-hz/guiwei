# Interface: PrintServiceOptions

打印服务选项。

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

实体只读端口。

***

### family

```ts
readonly family: LabelFamilyReadPort;
```

家庭只读端口（时区）。

***

### publicOrigin

```ts
readonly publicOrigin: string;
```

部署 origin（二维码载荷参与 renderKey）。

***

### renderer?

```ts
readonly renderer?: LabelRendererPort;
```

渲染端口（提供 rendererVersion/fontSha256 以重算 renderKey）。

***

### templates

```ts
readonly templates: LabelTemplateResolver;
```

模板解析端口。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。
