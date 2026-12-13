# Class: ReminderService

提醒规则服务。

## Constructors

### Constructor

```ts
new ReminderService(): ReminderService;
```

#### Returns

`ReminderService`

## Methods

### ensureDefaults()

```ts
ensureDefaults(
   executor: SqlExecutor, 
   familyId: string, 
   now: Date, 
   settings?: {
  ai: {
     enabled: boolean;
  };
  appearance: {
     glass: "full" | "reduced" | "opaque";
     mood: "porcelain" | "studio" | "dusk";
     reduceMotion: boolean;
  };
  capacity: {
     defaultProfile: "shelf" | "drawer" | "hanging" | "box" | "basket" | "divider" | "stack";
     points: Record<string, number>;
  };
  catalog: {
     enabled: boolean;
  };
  inventory: {
     expiredLotPolicy: "warn" | "block";
     expiringWarnDays: number;
     lotsEnabledByDefault: boolean;
     lowRatio: number;
  };
  model: {
     allowFamilyGeneration: boolean;
  };
  notifications: {
     borrowDue: boolean;
     dismissQuietDays: number;
     expiring: boolean;
     inbox: boolean;
     lowStock: boolean;
     quietHours:   | {
        end: string;
        start: string;
      }
        | null;
  };
  timezone: string;
}
): Promise<number>;
```

补齐家庭提醒规则（幂等；只插入缺失类型）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

##### familyId

`string`

家庭 id。

##### now

`Date`

当前时刻（首次扫描时间基准）。

##### settings?

家庭设置（缺省读取一次）。

###### ai

\{
  `enabled`: `boolean`;
\} = `...`

家庭级 AI 开关。

###### ai.enabled

`boolean` = `...`

家庭级 AI 开关。

###### appearance

\{
  `glass`: `"full"` \| `"reduced"` \| `"opaque"`;
  `mood`: `"porcelain"` \| `"studio"` \| `"dusk"`;
  `reduceMotion`: `boolean`;
\} = `...`

外观设置。

###### appearance.glass

`"full"` \| `"reduced"` \| `"opaque"` = `...`

玻璃材质档位（显式、用户可见，不做静默降级）。

###### appearance.mood

`"porcelain"` \| `"studio"` \| `"dusk"` = `...`

主题情绪：暖瓷 / 工作室 / 暮色。

###### appearance.reduceMotion

`boolean` = `...`

是否减少动态效果。

###### capacity

\{
  `defaultProfile`: `"shelf"` \| `"drawer"` \| `"hanging"` \| `"box"` \| `"basket"` \| `"divider"` \| `"stack"`;
  `points`: `Record`\<`string`, `number`\>;
\} = `...`

容量默认档位与默认件位。

###### capacity.defaultProfile

`"shelf"` \| `"drawer"` \| `"hanging"` \| `"box"` \| `"basket"` \| `"divider"` \| `"stack"` = `CapacityProfile`

新建柜位/容器的默认容量档位。

###### capacity.points

`Record`\<`string`, `number`\> = `...`

档位 → 默认件位（展示用，不构成写入限制）。

###### catalog

\{
  `enabled`: `boolean`;
\} = `...`

家庭级商品目录开关。

###### catalog.enabled

`boolean` = `...`

第三方目录可用性。

###### inventory

\{
  `expiredLotPolicy`: `"warn"` \| `"block"`;
  `expiringWarnDays`: `number`;
  `lotsEnabledByDefault`: `boolean`;
  `lowRatio`: `number`;
\} = `...`

库存派生设置。

###### inventory.expiredLotPolicy

`"warn"` \| `"block"` = `...`

过期批次提示策略；`block` 是提示策略，不是容量裁决。

###### inventory.expiringWarnDays

`number` = `...`

临期提醒窗口（自然日，0–180；0 表示不启用临期提醒，默认 30）。

###### inventory.lotsEnabledByDefault

`boolean` = `...`

新建物品是否默认启用批次记录。

###### inventory.lowRatio

`number` = `...`

低库存派生比例（0–1）。

###### model

\{
  `allowFamilyGeneration`: `boolean`;
\} = `...`

模型生成设置。

###### model.allowFamilyGeneration

`boolean` = `...`

家庭管理员是否可创建私有模型。

###### notifications

\{
  `borrowDue`: `boolean`;
  `dismissQuietDays`: `number`;
  `expiring`: `boolean`;
  `inbox`: `boolean`;
  `lowStock`: `boolean`;
  `quietHours`:   \| \{
     `end`: `string`;
     `start`: `string`;
   \}
     \| `null`;
\} = `...`

通知规则设置。

###### notifications.borrowDue

`boolean` = `...`

是否产生借出到期提醒（P1 预留，首版不产生）。

###### notifications.dismissQuietDays

`number` = `...`

dismissed 后的免打扰天数（0–30）。

###### notifications.expiring

`boolean` = `...`

是否产生临期提醒。

###### notifications.inbox

`boolean` = `...`

是否产生待归位提醒。

###### notifications.lowStock

`boolean` = `...`

是否产生低库存提醒。

###### notifications.quietHours

  \| \{
  `end`: `string`;
  `start`: `string`;
\}
  \| `null` = `...`

免打扰时段；null 表示不限制。

###### timezone

`string` = `...`

家庭时区（IANA 名称，默认 `Asia/Shanghai`）；提醒与日期派生以它为准。

#### Returns

`Promise`\<`number`\>

新插入行数。

***

### list()

```ts
list(
   executor: SqlExecutor, 
   viewer: NotifyViewer, 
   now: Date
): Promise<{
  items: {
     enabled: boolean;
     id: string;
     lastRunAt: string | null;
     nextRunAt: string | null;
     type:   | "expired"
        | "expiring"
        | "inbox"
        | "low_stock"
        | "borrow_due"
        | "seasonal";
     updatedAt: string;
  }[];
}>;
```

读取家庭提醒规则（首次读取惰性初始化）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

##### viewer

[`NotifyViewer`](../interfaces/NotifyViewer.md)

查看者作用域。

##### now

`Date`

当前时刻（初始化基准）。

#### Returns

`Promise`\<\{
  `items`: \{
     `enabled`: `boolean`;
     `id`: `string`;
     `lastRunAt`: `string` \| `null`;
     `nextRunAt`: `string` \| `null`;
     `type`:   \| `"expired"`
        \| `"expiring"`
        \| `"inbox"`
        \| `"low_stock"`
        \| `"borrow_due"`
        \| `"seasonal"`;
     `updatedAt`: `string`;
  \}[];
\}\>

契约 `ReminderListResponse`。

#### Throws

[NotifyDomainError](NotifyDomainError.md) 家庭不存在（404）。

***

### update()

```ts
update(
   executor: SqlExecutor, 
   viewer: NotifyViewer, 
   reminderId: string, 
   patch: {
  enabled?: boolean;
}
): Promise<{
  reminder: {
     enabled: boolean;
     id: string;
     lastRunAt: string | null;
     nextRunAt: string | null;
     type:   | "expired"
        | "expiring"
        | "inbox"
        | "low_stock"
        | "borrow_due"
        | "seasonal";
     updatedAt: string;
  };
}>;
```

切换提醒规则开关（管理权限由路由校验；只改 `enabled`）。

#### Parameters

##### executor

[`SqlExecutor`](../interfaces/SqlExecutor.md)

事务执行器。

##### viewer

[`NotifyViewer`](../interfaces/NotifyViewer.md)

查看者作用域。

##### reminderId

`string`

提醒 id。

##### patch

开关。

###### enabled?

`boolean`

#### Returns

`Promise`\<\{
  `reminder`: \{
     `enabled`: `boolean`;
     `id`: `string`;
     `lastRunAt`: `string` \| `null`;
     `nextRunAt`: `string` \| `null`;
     `type`:   \| `"expired"`
        \| `"expiring"`
        \| `"inbox"`
        \| `"low_stock"`
        \| `"borrow_due"`
        \| `"seasonal"`;
     `updatedAt`: `string`;
  \};
\}\>

契约 `ReminderResponse`。

#### Throws

[NotifyDomainError](NotifyDomainError.md) 不存在/跨家庭（404）。
