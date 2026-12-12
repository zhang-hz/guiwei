# Interface: ReminderScanServiceOptions

扫描服务构造选项。

## Properties

### clock?

```ts
readonly clock?: () => Date;
```

时钟注入（测试确定性）；默认系统时钟。

#### Returns

`Date`

***

### inbox

```ts
readonly inbox: NotifyInboxPort;
```

待归位物品计数端口（items 模块实现）。

***

### inventory?

```ts
readonly inventory?: NotifyInventoryPort;
```

库存派生计数端口（inventory 模块实现；未就绪时省略）。

***

### notifications

```ts
readonly notifications: NotificationService;
```

通知服务（写入通知）。

***

### reminders?

```ts
readonly reminders?: ReminderService;
```

提醒规则服务（扫描前补齐家庭默认规则；省略时只扫描已存在规则）。
