# Interface: CodeServiceOptions

码服务选项。

## Properties

### clock?

```ts
readonly clock?: () => Date;
```

可注入时钟（测试确定性）。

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

家庭只读端口（名称/时区）。

***

### publicOrigin

```ts
readonly publicOrigin: string;
```

部署 origin（resolve 二维码 URL 校验；无尾斜杠）。

***

### templates

```ts
readonly templates: LabelTemplateResolver;
```

模板解析端口（码详情模板摘要）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。
