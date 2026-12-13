# Function: validateItemModelBinding()

```ts
function validateItemModelBinding(executor: SqlExecutor, input: {
  currentBindingDigest: string | null;
  familyId: string;
  modelId: string;
  revisionDigest: string;
}): Promise<ItemModelBindValidation>;
```

校验新物品绑定：模型可见、revision 存在、且目标 revision 为当前发布 revision 或已绑定 revision。

规则（data-and-api §7.6）：换绑只能指向模型当前发布 revision；对同一已绑定 revision 的重复
提交是幂等 no-op（允许保留旧 revision 绑定，不因模型新发布而拒绝）。内容可用性不在写入时
阻断：绑定后读取按精确 revision 解析，内容缺失/RuntimeProfile 不符显式标记 unavailable，
实体状态与错误语义分离（绑定仍是精确引用，修复靠重新发布后换绑）。

## Parameters

### executor

[`SqlExecutor`](../../../../interfaces/SqlExecutor.md)

事务执行器。

### input

校验输入。

#### currentBindingDigest

`string` \| `null`

物品当前绑定的 revision 摘要（旧绑定经桥解析后传入）；无绑定为 null。

#### familyId

`string`

#### modelId

`string`

#### revisionDigest

`string`

## Returns

`Promise`\<[`ItemModelBindValidation`](../type-aliases/ItemModelBindValidation.md)\>

校验结果；成功时返回规范化绑定摘要。
