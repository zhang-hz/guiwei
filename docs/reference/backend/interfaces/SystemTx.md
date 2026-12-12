# Interface: SystemTx

系统作用域事务句柄（迁移/种子/会话引导等无家庭上下文的操作）。

## Extends

- [`TxBase`](TxBase.md)

## Properties

### query

```ts
readonly query: QueryFn;
```

事务内参数化查询；事务结束后调用会抛错。

#### Inherited from

[`TxBase`](TxBase.md).[`query`](TxBase.md#query)

***

### requestId

```ts
readonly requestId: string;
```

关联请求标识。

#### Inherited from

[`TxBase`](TxBase.md).[`requestId`](TxBase.md#requestid)

***

### scope

```ts
readonly scope: null;
```

系统事务没有家庭作用域；使用处必须显式说明为何没有家庭上下文。

***

### uow

```ts
readonly uow: UnitOfWork;
```

所属 UoW。

## Methods

### onCommit()

```ts
onCommit(listener: CommitListener): void;
```

注册提交后回调。

#### Parameters

##### listener

[`CommitListener`](../type-aliases/CommitListener.md)

#### Returns

`void`

#### Remarks

回调按注册顺序串行执行；任一回调失败只报告给 UoW 的错误回调，不影响已提交的业务事务。

#### Inherited from

[`TxBase`](TxBase.md).[`onCommit`](TxBase.md#oncommit)
