# Interface: Tx

家庭作用域事务句柄。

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
readonly scope: FamilyScope;
```

事务的家庭作用域；repository 必须使用它过滤/写入 `family_id`。

***

### uow

```ts
readonly uow: UnitOfWork;
```

所属 UoW，便于通过 `tx` 调用其他模块的 `*.tx` service。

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
