# Function: getFamilyMemberDisplayName()

```ts
function getFamilyMemberDisplayName(
   db: Queryable, 
   familyId: string, 
   memberId: string
): Promise<string | null>;
```

读取家庭内成员展示名（借出人校验/审计用）。

## Parameters

### db

`Queryable`

查询执行器。

### familyId

`string`

家庭作用域。

### memberId

`string`

成员 id。

## Returns

`Promise`\<`string` \| `null`\>

展示名；成员不存在/跨家庭返回 null。
