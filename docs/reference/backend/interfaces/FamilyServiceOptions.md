# Interface: FamilyServiceOptions

家庭服务选项。

## Properties

### clock?

```ts
readonly clock?: () => Date;
```

#### Returns

`Date`

***

### labels?

```ts
readonly labels?: LabelsTxPort;
```

标签域创建端口（新家庭同事务确保命名空间；生产必配，测试可按需省略）。

***

### uow

```ts
readonly uow: UnitOfWork;
```
