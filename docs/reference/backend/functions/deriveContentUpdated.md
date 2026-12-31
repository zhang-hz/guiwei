# Function: deriveContentUpdated()

```ts
function deriveContentUpdated(
   lastExportedRecord: 
  | {
  fieldsSnapshot: {
     displayWidths: {
        footer: number;
        location: number;
        meta: number;
        name: number;
     };
     footer: string | null;
     location: string | null;
     meta: string | null;
     name: string;
     shortCode: string;
  };
}
  | null, 
   currentSnapshot: 
  | {
  displayWidths: {
     footer: number;
     location: number;
     meta: number;
     name: number;
  };
  footer: string | null;
  location: string | null;
  meta: string | null;
  name: string;
  shortCode: string;
}
  | null, 
   hasActiveCode: boolean
): boolean;
```

判定「内容有更新」叠加标记。

## Parameters

### lastExportedRecord

  \| \{
  `fieldsSnapshot`: \{
     `displayWidths`: \{
        `footer`: `number`;
        `location`: `number`;
        `meta`: `number`;
        `name`: `number`;
     \};
     `footer`: `string` \| `null`;
     `location`: `string` \| `null`;
     `meta`: `string` \| `null`;
     `name`: `string`;
     `shortCode`: `string`;
  \};
\}
  \| `null`

最近一条导出/分享记录的字段快照（无记录返回 null）。

### currentSnapshot

  \| \{
  `displayWidths`: \{
     `footer`: `number`;
     `location`: `number`;
     `meta`: `number`;
     `name`: `number`;
  \};
  `footer`: `string` \| `null`;
  `location`: `string` \| `null`;
  `meta`: `string` \| `null`;
  `name`: `string`;
  `shortCode`: `string`;
\}
  \| `null`

用该记录模板 spec 重新生成的当前字段快照。

#### Type Literal

\{
  `displayWidths`: \{
     `footer`: `number`;
     `location`: `number`;
     `meta`: `number`;
     `name`: `number`;
  \};
  `footer`: `string` \| `null`;
  `location`: `string` \| `null`;
  `meta`: `string` \| `null`;
  `name`: `string`;
  `shortCode`: `string`;
\}

用该记录模板 spec 重新生成的当前字段快照。

##### displayWidths

\{
  `footer`: `number`;
  `location`: `number`;
  `meta`: `number`;
  `name`: `number`;
\} = `...`

各槽位实际显示宽度（显示列数），供容量与警告判定。

##### displayWidths.footer

`number` = `...`

footer 显示列数。

##### displayWidths.location

`number` = `...`

位置显示列数。

##### displayWidths.meta

`number` = `...`

meta 显示列数。

##### displayWidths.name

`number` = `...`

名称显示列数。

##### footer

`string` \| `null` = `...`

footer 静态文本（关闭/空时为 null）。

##### location

`string` \| `null` = `...`

位置槽位文本（房间·柜体·格位/收纳盒；片段以无空格 `·` 连接，按模板截断且最多 2 行；可空）。
历史快照的 ` · ` 与 `·` 在「内容有更新」判定中等价。

##### meta

`string` \| `null` = `...`

meta 文本（container=颜色名；item=家庭名；关闭时为 null）。

##### name

`string` = `...`

名称（已按显示宽度截断）。

##### shortCode

`string` = `...`

17 字符短码（底部通栏，必须完整）。

***

`null`

### hasActiveCode

`boolean`

是否当前有 active 码（reired 实体不叠加）。

## Returns

`boolean`

需要补打提示时 true。

## Remarks

用历史记录的模板 spec 生成当前快照，避免「模板尺寸变化」被误判为内容更新；
stuck 记录不参与判定。
