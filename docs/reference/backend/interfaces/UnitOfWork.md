# Interface: UnitOfWork

Unit of Work 对外契约。

## Properties

### pool

```ts
readonly pool: Pool;
```

连接池；仅供健康检查、advisory lock 与测试观测，业务查询必须经 Tx。

## Methods

### run()

```ts
run<T>(
   scope: FamilyScope, 
   options: UoWOptions, 
   work: (tx: Tx) => Promise<T>
): Promise<T>;
```

在家庭作用域内执行事务。

#### Type Parameters

##### T

`T`

工作函数返回值。

#### Parameters

##### scope

[`FamilyScope`](FamilyScope.md)

家庭作用域；repository 通过 `tx.scope` 取用。

##### options

[`UoWOptions`](UoWOptions.md)

事务选项（请求标识、隔离级别、超时、重试）。

##### work

(`tx`: [`Tx`](Tx.md)) => `Promise`\<`T`\>

事务体；抛错即整体回滚。

#### Returns

`Promise`\<`T`\>

工作函数结果（提交后返回）。

***

### runSystem()

```ts
runSystem<T>(options: UoWOptions, work: (tx: SystemTx) => Promise<T>): Promise<T>;
```

在系统作用域内执行事务。

#### Type Parameters

##### T

`T`

#### Parameters

##### options

[`UoWOptions`](UoWOptions.md)

##### work

(`tx`: [`SystemTx`](SystemTx.md)) => `Promise`\<`T`\>

#### Returns

`Promise`\<`T`\>

#### Remarks

仅限基础设施与无家庭上下文的引导流程（迁移、种子、认证会话建立前的写入）；
family 拥有的业务表必须在家庭作用域事务中写入。
