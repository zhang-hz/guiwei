# Interface: LabelFieldsResult

字段快照结果：快照 + 不阻断警告。

## Properties

### snapshot

```ts
readonly snapshot: {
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
```

字段快照（唯一派生结构）。

#### displayWidths

```ts
displayWidths: {
  footer: number;
  location: number;
  meta: number;
  name: number;
};
```

各槽位实际显示宽度（显示列数），供容量与警告判定。

##### displayWidths.footer

```ts
footer: number;
```

footer 显示列数。

##### displayWidths.location

```ts
location: number;
```

位置显示列数。

##### displayWidths.meta

```ts
meta: number;
```

meta 显示列数。

##### displayWidths.name

```ts
name: number;
```

名称显示列数。

#### footer

```ts
footer: string | null;
```

footer 静态文本（关闭/空时为 null）。

#### location

```ts
location: string | null;
```

位置槽位文本（房间·柜体·格位/收纳盒；片段以无空格 `·` 连接，按模板截断且最多 2 行；可空）。
历史快照的 ` · ` 与 `·` 在「内容有更新」判定中等价。

#### meta

```ts
meta: string | null;
```

meta 文本（container=颜色名；item=家庭名；关闭时为 null）。

#### name

```ts
name: string;
```

名称（已按显示宽度截断）。

#### shortCode

```ts
shortCode: string;
```

17 字符短码（底部通栏，必须完整）。

***

### warnings

```ts
readonly warnings: readonly LabelRenderWarning[];
```

不阻断警告（顺序稳定：name→location→meta→footer→shortCode）。
