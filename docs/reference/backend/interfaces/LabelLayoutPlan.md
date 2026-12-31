# Interface: LabelLayoutPlan

版式规划结果（渲染唯一消费结构）。

## Properties

### fields

```ts
readonly fields: {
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

字段快照（原样回显，供渲染与记录一致）。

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

### heightDots

```ts
readonly heightDots: number;
```

画布高（dots）。

***

### issues

```ts
readonly issues: readonly LabelFieldIssue[];
```

几何/字段可行性阻断项（渲染器在渲染前拒绝；S2 的 spec 校验仍是权威 422 入口）。

***

### layout

```ts
readonly layout: "minimal" | "standard";
```

版式类型。

***

### qr

```ts
readonly qr: LabelQrGeometry;
```

QR 几何。

***

### shortCode

```ts
readonly shortCode: LabelShortCodeGeometry;
```

短码几何与文本。

***

### slots

```ts
readonly slots: readonly LabelLayoutSlot[];
```

槽位（固定语义顺序；y 由各区域独立计算）。

***

### warnings

```ts
readonly warnings: readonly LabelRenderWarning[];
```

不阻断警告（顺序：name→location→meta→footer→shortCode）。

***

### widthDots

```ts
readonly widthDots: number;
```

画布宽（dots）。
