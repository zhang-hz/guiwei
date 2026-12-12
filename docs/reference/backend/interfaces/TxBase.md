# Interface: TxBase

Tx 的公共能力：参数化查询、请求标识与提交后回调。

## Extended by

- [`Tx`](Tx.md)
- [`SystemTx`](SystemTx.md)

## Properties

### query

```ts
readonly query: QueryFn;
```

事务内参数化查询；事务结束后调用会抛错。

***

### requestId

```ts
readonly requestId: string;
```

关联请求标识。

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
