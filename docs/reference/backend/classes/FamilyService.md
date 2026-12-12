# Class: FamilyService

家庭服务（公共 API 门面）。

## Remarks

方法由 FAMILY\_METHOD\_MIXINS 在原型上组合；类型由同名 interface 合并声明。

## Extends

- `FamilyServiceCore`
- `FamilyCrudMethods`
- `FamilyMemberMethods`
- `FamilyInvitationMethods`
- `FamilyOwnerMethods`
- `FamilyPreferenceMethods`

## Constructors

### Constructor

```ts
new FamilyService(options: FamilyServiceOptions): FamilyService;
```

#### Parameters

##### options

[`FamilyServiceOptions`](../interfaces/FamilyServiceOptions.md)

UoW、标签创建端口与可注入时钟。

#### Returns

`FamilyService`

#### Inherited from

`FamilyServiceCore.constructor`

## Properties

### clock

```ts
protected readonly clock: () => Date;
```

可注入时钟（审计/加入时间）。

#### Returns

`Date`

#### Inherited from

`FamilyServiceCore.clock`

***

### labels

```ts
protected readonly labels: LabelsTxPort | undefined;
```

标签域创建端口（可选）。

#### Inherited from

`FamilyServiceCore.labels`

***

### uow

```ts
protected readonly uow: UnitOfWork;
```

事务边界。

#### Inherited from

`FamilyServiceCore.uow`

## Methods

### cancelDeletion()

```ts
cancelDeletion(session: AuthenticatedSession, meta: RequestMeta): Promise<void>;
```

取消注销（owner）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

#### Returns

`Promise`\<`void`\>

***

### createFamily()

```ts
createFamily(
   session: AuthenticatedSession, 
   input: {
  name: string;
  timezone?: string;
}, 
   meta: RequestMeta
): Promise<Record<string, unknown>>;
```

创建家庭（注册后首个家庭成员成为 owner；已有家庭返回 FAMILY_EXISTS）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（可无家庭）。

##### input

创建请求。

###### name

`string` = `...`

家庭名称（1–40 字符）。

###### timezone?

`string` = `...`

可选：家庭时区（IANA 名称；缺省 Asia/Shanghai）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息。

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

家庭 DTO。

***

### createInvitation()

```ts
createInvitation(
   session: AuthenticatedSession, 
   input: {
  maxUses: number;
  role: "editor" | "viewer";
  ttlDays: number;
}, 
   meta: RequestMeta
): Promise<Record<string, unknown>>;
```

创建邀请（token 明文仅本次返回）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

##### input

###### maxUses

`number` = `...`

最大使用次数（1–20，默认 1）。

###### role

`"editor"` \| `"viewer"` = `InviteRole`

授予角色。

###### ttlDays

`number` = `...`

有效天数（1–30，默认 7）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### executor()

```ts
protected executor(): Queryable;
```

只读查询执行器（连接池形状收敛为 QueryFn）。

#### Returns

`Queryable`

#### Inherited from

`FamilyServiceCore.executor`

***

### findMember()

```ts
findMember(familyId: string, memberId: string): Promise<FamilyMemberRow | null>;
```

按 id 查成员（家庭内）。

#### Parameters

##### familyId

`string`

家庭 id。

##### memberId

`string`

成员 id。

#### Returns

`Promise`\<`FamilyMemberRow` \| `null`\>

成员行；跨家庭不存在返回 null。

***

### findMembership()

```ts
findMembership(familyId: string, userId: string): Promise<FamilyMemberRow | null>;
```

家庭成员关系校验（供其他模块预留）。

#### Parameters

##### familyId

`string`

家庭 id。

##### userId

`string`

用户 id。

#### Returns

`Promise`\<`FamilyMemberRow` \| `null`\>

成员行；不存在返回 null。

***

### getFamily()

```ts
getFamily(session: AuthenticatedSession): Promise<Record<string, unknown>>;
```

读取当前家庭。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### getPreferences()

```ts
getPreferences(session: AuthenticatedSession): Promise<Record<string, unknown>>;
```

读取成员偏好（按用户隔离）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### leaveFamily()

```ts
leaveFamily(session: AuthenticatedSession, meta: RequestMeta): Promise<void>;
```

退出当前家庭（成员历史保留、清空 activeFamily；owner 需先转移或注销）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<`void`\>

***

### listInvitations()

```ts
listInvitations(session: AuthenticatedSession, query: {
  limit: number;
  status: "pending" | "all";
}): Promise<Record<string, unknown>>;
```

邀请列表（管理）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

##### query

###### limit

`number` = `...`

最多返回条数（1–100，默认 50）。

###### status

`"pending"` \| `"all"` = `...`

筛选：`pending`（默认）只含待处理；`all` 含终态历史。

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

#### Remarks

默认只返回待处理邀请；`status=all` 才含终态历史（已撤销/已用尽/已过期）。
终态记录在过期 30 天后由 `ops.cleanup` 的 `lifecycle-expired` 目标物理清理；
`total`/`pendingCount` 全量计数不受 limit 影响，供页面摘要使用。

***

### listMembers()

```ts
listMembers(session: AuthenticatedSession): Promise<Record<string, unknown>>;
```

成员列表（含展示名派生 initial/color 与 isSelf）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### patchFamily()

```ts
patchFamily(
   session: AuthenticatedSession, 
   input: {
  name?: string;
  settings?: {
     ai?: {
        enabled?: boolean;
     };
     appearance?: {
        glass?: "full" | "reduced" | "opaque";
        mood?: "porcelain" | "studio" | "dusk";
        reduceMotion?: boolean;
     };
     capacity?: {
        defaultProfile?: "shelf" | "drawer" | "hanging" | "box" | "basket" | "divider" | "stack";
        points?: Record<string, number>;
     };
     catalog?: {
        enabled?: boolean;
     };
     inventory?: {
        expiredLotPolicy?: "warn" | "block";
        expiringWarnDays?: number;
        lotsEnabledByDefault?: boolean;
        lowRatio?: number;
     };
     model?: {
        allowFamilyGeneration?: boolean;
     };
     notifications?: {
        borrowDue?: boolean;
        dismissQuietDays?: number;
        expiring?: boolean;
        inbox?: boolean;
        lowStock?: boolean;
        quietHours?:   | {
           end: string;
           start: string;
         }
           | null;
     };
     timezone?: string;
  };
  timezone?: string;
}, 
   expectedVersion: number, 
   meta: RequestMeta
): Promise<Record<string, unknown>>;
```

PATCH 家庭（If-Match 版本校验；settings 深合并，未提供键不变）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

##### input

更新请求。

###### name?

`string` = `...`

家庭名称（可选）。

###### settings?

\{
  `ai?`: \{
     `enabled?`: `boolean`;
  \};
  `appearance?`: \{
     `glass?`: `"full"` \| `"reduced"` \| `"opaque"`;
     `mood?`: `"porcelain"` \| `"studio"` \| `"dusk"`;
     `reduceMotion?`: `boolean`;
  \};
  `capacity?`: \{
     `defaultProfile?`: `"shelf"` \| `"drawer"` \| `"hanging"` \| `"box"` \| `"basket"` \| `"divider"` \| `"stack"`;
     `points?`: `Record`\<`string`, `number`\>;
  \};
  `catalog?`: \{
     `enabled?`: `boolean`;
  \};
  `inventory?`: \{
     `expiredLotPolicy?`: `"warn"` \| `"block"`;
     `expiringWarnDays?`: `number`;
     `lotsEnabledByDefault?`: `boolean`;
     `lowRatio?`: `number`;
  \};
  `model?`: \{
     `allowFamilyGeneration?`: `boolean`;
  \};
  `notifications?`: \{
     `borrowDue?`: `boolean`;
     `dismissQuietDays?`: `number`;
     `expiring?`: `boolean`;
     `inbox?`: `boolean`;
     `lowStock?`: `boolean`;
     `quietHours?`:   \| \{
        `end`: `string`;
        `start`: `string`;
      \}
        \| `null`;
  \};
  `timezone?`: `string`;
\} = `...`

家庭设置部分更新（深合并）。

###### settings.ai?

\{
  `enabled?`: `boolean`;
\} = `...`

AI 设置（深合并）。

###### settings.ai.enabled?

`boolean` = `...`

家庭级 AI 开关。

###### settings.appearance?

\{
  `glass?`: `"full"` \| `"reduced"` \| `"opaque"`;
  `mood?`: `"porcelain"` \| `"studio"` \| `"dusk"`;
  `reduceMotion?`: `boolean`;
\} = `...`

外观设置（深合并）。

###### settings.appearance.glass?

`"full"` \| `"reduced"` \| `"opaque"` = `...`

玻璃材质档位（显式、用户可见，不做静默降级）。

###### settings.appearance.mood?

`"porcelain"` \| `"studio"` \| `"dusk"` = `...`

主题情绪：暖瓷 / 工作室 / 暮色。

###### settings.appearance.reduceMotion?

`boolean` = `...`

是否减少动态效果。

###### settings.capacity?

\{
  `defaultProfile?`: `"shelf"` \| `"drawer"` \| `"hanging"` \| `"box"` \| `"basket"` \| `"divider"` \| `"stack"`;
  `points?`: `Record`\<`string`, `number`\>;
\} = `...`

容量设置（深合并）。

###### settings.capacity.defaultProfile?

`"shelf"` \| `"drawer"` \| `"hanging"` \| `"box"` \| `"basket"` \| `"divider"` \| `"stack"` = `CapacityProfile`

新建柜位/容器的默认容量档位。

###### settings.capacity.points?

`Record`\<`string`, `number`\> = `...`

档位 → 默认件位（展示用，不构成写入限制）。

###### settings.catalog?

\{
  `enabled?`: `boolean`;
\} = `...`

商品目录设置（深合并）。

###### settings.catalog.enabled?

`boolean` = `...`

第三方目录可用性。

###### settings.inventory?

\{
  `expiredLotPolicy?`: `"warn"` \| `"block"`;
  `expiringWarnDays?`: `number`;
  `lotsEnabledByDefault?`: `boolean`;
  `lowRatio?`: `number`;
\} = `...`

库存设置（深合并）。

###### settings.inventory.expiredLotPolicy?

`"warn"` \| `"block"` = `...`

过期批次提示策略；`block` 是提示策略，不是容量裁决。

###### settings.inventory.expiringWarnDays?

`number` = `...`

临期提醒窗口（自然日，0–180；0 表示不启用临期提醒，默认 30）。

###### settings.inventory.lotsEnabledByDefault?

`boolean` = `...`

新建物品是否默认启用批次记录。

###### settings.inventory.lowRatio?

`number` = `...`

低库存派生比例（0–1）。

###### settings.model?

\{
  `allowFamilyGeneration?`: `boolean`;
\} = `...`

模型设置（深合并）。

###### settings.model.allowFamilyGeneration?

`boolean` = `...`

家庭管理员是否可创建私有模型。

###### settings.notifications?

\{
  `borrowDue?`: `boolean`;
  `dismissQuietDays?`: `number`;
  `expiring?`: `boolean`;
  `inbox?`: `boolean`;
  `lowStock?`: `boolean`;
  `quietHours?`:   \| \{
     `end`: `string`;
     `start`: `string`;
   \}
     \| `null`;
\} = `...`

通知设置（深合并）。

###### settings.notifications.borrowDue?

`boolean` = `...`

是否产生借出到期提醒（P1 预留，首版不产生）。

###### settings.notifications.dismissQuietDays?

`number` = `...`

dismissed 后的免打扰天数（0–30）。

###### settings.notifications.expiring?

`boolean` = `...`

是否产生临期提醒。

###### settings.notifications.inbox?

`boolean` = `...`

是否产生待归位提醒。

###### settings.notifications.lowStock?

`boolean` = `...`

是否产生低库存提醒。

###### settings.notifications.quietHours?

  \| \{
  `end`: `string`;
  `start`: `string`;
\}
  \| `null` = `...`

免打扰时段；null 表示不限制。

###### settings.timezone?

`string` = `...`

家庭时区（写入快捷方式，服务端归一化写入 settings.timezone）。

###### timezone?

`string` = `...`

家庭时区写入快捷方式（与 settings.timezone 禁止同时双写语义）。

##### expectedVersion

`number`

If-Match 解析出的版本。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息。

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

更新后家庭 DTO。

***

### patchMember()

```ts
patchMember(
   session: AuthenticatedSession, 
   memberId: string, 
   input: {
  aiEnabled?: boolean;
  nickname?: string | null;
  role?: "admin" | "editor" | "viewer";
}, 
   meta: RequestMeta
): Promise<Record<string, unknown>>;
```

PATCH 成员（管理权限；owner 不在此授予，最后一个 owner 不可降级）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话。

##### memberId

`string`

目标成员 id。

##### input

更新请求。

###### aiEnabled?

`boolean` = `...`

AI 可用性授予。

###### nickname?

`string` \| `null` = `...`

家庭内称呼（≤40 字符，可清空）。

###### role?

`"admin"` \| `"editor"` \| `"viewer"` = `...`

新角色（admin/editor/viewer；owner 通过 transfer-owner 转移）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息。

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

更新后成员 DTO。

***

### patchPreferences()

```ts
patchPreferences(
   session: AuthenticatedSession, 
   input: {
  notificationPrefs?: {
     mutedKinds: ("expired" | "system" | "expiring" | "inbox" | "low_stock")[];
  };
  recentSearches?: string[];
}, 
   meta: RequestMeta
): Promise<Record<string, unknown>>;
```

更新成员偏好（部分更新；最近搜索去重上限 20）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

##### input

###### notificationPrefs?

\{
  `mutedKinds`: (`"expired"` \| `"system"` \| `"expiring"` \| `"inbox"` \| `"low_stock"`)[];
\} = `...`

成员级通知显示偏好；家庭提醒规则在 `families.settings.notifications`。

###### notificationPrefs.mutedKinds

(`"expired"` \| `"system"` \| `"expiring"` \| `"inbox"` \| `"low_stock"`)[] = `...`

不在个人提醒中心展示的通知类型。

###### recentSearches?

`string`[] = `...`

最近搜索（按成员，最多 20 条字符串）。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### previewInvitation()

```ts
previewInvitation(token: string): Promise<Record<string, unknown>>;
```

邀请预览（公开端点；仅暴露最低必要信息）。

#### Parameters

##### token

`string`

#### Returns

`Promise`\<`Record`\<`string`, `unknown`\>\>

***

### removeMember()

```ts
removeMember(
   session: AuthenticatedSession, 
   memberId: string, 
   meta: RequestMeta
): Promise<void>;
```

移除成员（管理权限；owner 不可移除；admin 不能移除 admin/owner）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

##### memberId

`string`

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

#### Returns

`Promise`\<`void`\>

***

### requestDeletion()

```ts
requestDeletion(session: AuthenticatedSession, meta: RequestMeta): Promise<{
  scheduledAt: string;
}>;
```

申请注销家庭（owner；30 天冷静期）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

#### Returns

`Promise`\<\{
  `scheduledAt`: `string`;
\}\>

***

### revokeInvitation()

```ts
revokeInvitation(
   session: AuthenticatedSession, 
   invitationId: string, 
   meta: RequestMeta
): Promise<void>;
```

撤销邀请（管理；并发幂等）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

##### invitationId

`string`

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

#### Returns

`Promise`\<`void`\>

***

### scope()

```ts
protected scope(session: AuthenticatedSession): {
  familyId: string;
  memberId: string;
  role: "owner" | "admin" | "editor" | "viewer" | "child";
  userId: string;
};
```

会话对应的家庭作用域（路由成员标签保证存在；缺失视为未登录）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

#### Returns

```ts
{
  familyId: string;
  memberId: string;
  role: "owner" | "admin" | "editor" | "viewer" | "child";
  userId: string;
}
```

##### familyId

```ts
familyId: string;
```

##### memberId

```ts
memberId: string;
```

##### role

```ts
role: "owner" | "admin" | "editor" | "viewer" | "child";
```

##### userId

```ts
userId: string;
```

#### Inherited from

`FamilyServiceCore.scope`

***

### transferOwner()

```ts
transferOwner(
   session: AuthenticatedSession, 
   memberId: string, 
   meta: RequestMeta
): Promise<void>;
```

所有权转移（仅 owner；事务内锁双方成员行并保证 owner 唯一）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

##### memberId

`string`

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

#### Returns

`Promise`\<`void`\>

***

### transferOwnership()

```ts
transferOwnership(
   session: AuthenticatedSession, 
   targetMemberId: string, 
   meta: RequestMeta
): Promise<void>;
```

转移家庭所有权（新端点 `POST /family/ownership-transfer`；幂等、双审计、通知）。

语义：仅 owner；目标必须是本家庭其它有效成员；成功后目标升 owner、原 owner 降 admin。
同一转移重放（家庭已是目标 owner 且调用者已降 admin）按成功返回，不重复写审计/通知。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

当前会话（owner）。

##### targetMemberId

`string`

目标成员 id。

##### meta

[`RequestMeta`](../interfaces/RequestMeta.md)

请求元信息（审计）。

#### Returns

`Promise`\<`void`\>

***

### uowScope()

```ts
protected uowScope(session: AuthenticatedSession): {
  familyId: string;
  memberId: string;
  role: "owner" | "admin" | "editor" | "viewer" | "child";
  userId: string;
};
```

UoW 作用域（FamilyScope + 请求标识）。

#### Parameters

##### session

[`AuthenticatedSession`](../interfaces/AuthenticatedSession.md)

#### Returns

```ts
{
  familyId: string;
  memberId: string;
  role: "owner" | "admin" | "editor" | "viewer" | "child";
  userId: string;
}
```

##### familyId

```ts
familyId: string;
```

##### memberId

```ts
memberId: string;
```

##### role

```ts
role: "owner" | "admin" | "editor" | "viewer" | "child";
```

##### userId

```ts
userId: string;
```

#### Inherited from

`FamilyServiceCore.uowScope`
