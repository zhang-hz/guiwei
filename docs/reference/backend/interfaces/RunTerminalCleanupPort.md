# Interface: RunTerminalCleanupPort

Run 终态清理端口：Run 进入终态时在同一事务内收敛其领域内容（工作区等）。

## Remarks

由组合根按域注入（Clay 工作区）；实现必须幂等（失败收敛路径可能重复调用）。
与 Run 状态迁移同事务，保证「终态」与「中间内容已回收」不会分裂。

## Methods

### onRunTerminal()

```ts
onRunTerminal(tx: SystemTx, run: RunRow): Promise<void>;
```

收敛一个进入终态的生产 Run。

#### Parameters

##### tx

[`SystemTx`](SystemTx.md)

与状态迁移相同的事务执行器。

##### run

[`RunRow`](RunRow.md)

迁移后的 Run 行（状态已是 done/failed/canceled）。

#### Returns

`Promise`\<`void`\>
