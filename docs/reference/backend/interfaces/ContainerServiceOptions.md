# Interface: ContainerServiceOptions

容器服务选项。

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

标签域创建端口（创建即发码；生产必配，测试可按需省略）。

***

### uow

```ts
readonly uow: UnitOfWork;
```
