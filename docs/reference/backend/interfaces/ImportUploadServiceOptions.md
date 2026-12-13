# Interface: ImportUploadServiceOptions

服务依赖。

## Properties

### newId?

```ts
readonly newId?: () => string;
```

id 生成器（测试注入）。

#### Returns

`string`

***

### now?

```ts
readonly now?: () => Date;
```

当前时间（测试注入）。

#### Returns

`Date`

***

### store

```ts
readonly store: MediaStore;
```

媒体存储端口（临时文件/内容寻址对象）。

***

### uow

```ts
readonly uow: UnitOfWork;
```

事务边界。
