# Interface: CreatePrintsResult

写记录结果（`stuck` 幂等命中时 status=200）。

## Properties

### idempotent

```ts
readonly idempotent: boolean;
```

是否 stuck 幂等命中（路由以 200 而非 201 响应）。

***

### items

```ts
readonly items: {
  action: "exported" | "stuck" | "shared";
  actorName: string | null;
  canReprint: boolean;
  code: string;
  codeId: string;
  createdAt: string;
  disabledReason: "retired" | "entity_deleted" | "entity_missing" | null;
  entityId: string;
  entityNameSnapshot: string;
  entityType: "item" | "container";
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
  heightDots: number;
  id: string;
  rendererVersion: string;
  renderKey: string;
  templateId: string | null;
  templateNameSnapshot: string;
  templateSnapshot: {
     dpi: 203;
     fields: {
        footer: {
           enabled: boolean;
           sizePt: number;
           text: string;
        };
        location: {
           align: "left" | "center";
           enabled: boolean;
           maxLines: number;
           sizePt: number;
        };
        meta: {
           enabled: boolean;
           sizePt: number;
        };
        name: {
           align: "left" | "center";
           enabled: true;
           maxLines: number;
           sizePt: number;
        };
        separator: boolean;
     };
     format: 1;
     kind: "item" | "container";
     layout: "minimal" | "standard";
     media: {
        calibratedAt: string | null;
        material: "thermal" | "synthetic";
        note: string;
        offsetDots: {
           x: number;
           y: number;
        };
        paper: "gap" | "continuous";
        presetId:   | "custom"
           | "media-40x30-gap"
           | "media-45x30-gap"
           | "media-48x30-gap"
           | "media-48x40-gap"
           | "media-30x40-gap";
        print: {
           heightCorrectionPermille: number;
           heightMm: number;
           widthCorrectionPermille: number;
           widthMm: number;
        };
     };
     size: {
        heightDots: number;
        widthDots: number;
     };
  };
  variant: "png_1x" | "png_2x" | "label_pdf" | "batch_pdf";
  widthDots: number;
}[];
```

本次写入或幂等命中的记录列表（每码一行）。

#### action

```ts
action: "exported" | "stuck" | "shared" = LabelPrintAction;
```

动作。

#### actorName

```ts
actorName: string | null;
```

操作者名称（可空，触发器/系统写入为 null）。

#### canReprint

```ts
canReprint: boolean;
```

是否可重打：码 retired 或实体硬删时禁用。

#### code

```ts
code: string;
```

码串（17 字符）。

#### codeId

```ts
codeId: string = Id;
```

码 id。

#### createdAt

```ts
createdAt: string = Timestamp;
```

创建时间。

#### disabledReason

```ts
disabledReason: "retired" | "entity_deleted" | "entity_missing" | null;
```

禁用原因：`retired` 码已停用；`entity_deleted` 实体在回收站（可恢复后重打）；
`entity_missing` 实体已硬删（历史记录只读）。

#### entityId

```ts
entityId: string = Id;
```

实体 id（实体硬删后仍保留历史）。

#### entityNameSnapshot

```ts
entityNameSnapshot: string;
```

实体名称快照。

#### entityType

```ts
entityType: "item" | "container" = LabelEntityType;
```

实体类型。

#### fieldsSnapshot

```ts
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
} = LabelFieldsSnapshot;
```

字段快照（服务端唯一生成）。

##### fieldsSnapshot.displayWidths

```ts
displayWidths: {
  footer: number;
  location: number;
  meta: number;
  name: number;
};
```

各槽位实际显示宽度（显示列数），供容量与警告判定。

##### fieldsSnapshot.displayWidths.footer

```ts
footer: number;
```

footer 显示列数。

##### fieldsSnapshot.displayWidths.location

```ts
location: number;
```

位置显示列数。

##### fieldsSnapshot.displayWidths.meta

```ts
meta: number;
```

meta 显示列数。

##### fieldsSnapshot.displayWidths.name

```ts
name: number;
```

名称显示列数。

##### fieldsSnapshot.footer

```ts
footer: string | null;
```

footer 静态文本（关闭/空时为 null）。

##### fieldsSnapshot.location

```ts
location: string | null;
```

位置槽位文本（房间·柜体·格位/收纳盒；片段以无空格 `·` 连接，按模板截断且最多 2 行；可空）。
历史快照的 ` · ` 与 `·` 在「内容有更新」判定中等价。

##### fieldsSnapshot.meta

```ts
meta: string | null;
```

meta 文本（container=颜色名；item=家庭名；关闭时为 null）。

##### fieldsSnapshot.name

```ts
name: string;
```

名称（已按显示宽度截断）。

##### fieldsSnapshot.shortCode

```ts
shortCode: string;
```

17 字符短码（底部通栏，必须完整）。

#### heightDots

```ts
heightDots: number;
```

输出高（dots）。

#### id

```ts
id: string = Id;
```

记录 id。

#### rendererVersion

```ts
rendererVersion: string;
```

渲染器版本（如 `label-renderer/1`）。

#### renderKey

```ts
renderKey: string;
```

渲染键（sha256 hex）。

#### templateId

```ts
templateId: string | null;
```

模板 id（模板删除后为 null，快照保留）。

#### templateNameSnapshot

```ts
templateNameSnapshot: string;
```

模板名称快照。

#### templateSnapshot

```ts
templateSnapshot: {
  dpi: 203;
  fields: {
     footer: {
        enabled: boolean;
        sizePt: number;
        text: string;
     };
     location: {
        align: "left" | "center";
        enabled: boolean;
        maxLines: number;
        sizePt: number;
     };
     meta: {
        enabled: boolean;
        sizePt: number;
     };
     name: {
        align: "left" | "center";
        enabled: true;
        maxLines: number;
        sizePt: number;
     };
     separator: boolean;
  };
  format: 1;
  kind: "item" | "container";
  layout: "minimal" | "standard";
  media: {
     calibratedAt: string | null;
     material: "thermal" | "synthetic";
     note: string;
     offsetDots: {
        x: number;
        y: number;
     };
     paper: "gap" | "continuous";
     presetId:   | "custom"
        | "media-40x30-gap"
        | "media-45x30-gap"
        | "media-48x30-gap"
        | "media-48x40-gap"
        | "media-30x40-gap";
     print: {
        heightCorrectionPermille: number;
        heightMm: number;
        widthCorrectionPermille: number;
        widthMm: number;
     };
  };
  size: {
     heightDots: number;
     widthDots: number;
  };
} = LabelTemplateSpec;
```

模板 spec 冻结副本（含 media 快照）。

##### templateSnapshot.dpi

```ts
dpi: 203;
```

固定 203dpi。

##### templateSnapshot.fields

```ts
fields: {
  footer: {
     enabled: boolean;
     sizePt: number;
     text: string;
  };
  location: {
     align: "left" | "center";
     enabled: boolean;
     maxLines: number;
     sizePt: number;
  };
  meta: {
     enabled: boolean;
     sizePt: number;
  };
  name: {
     align: "left" | "center";
     enabled: true;
     maxLines: number;
     sizePt: number;
  };
  separator: boolean;
} = LabelFields;
```

槽位配置。

##### templateSnapshot.fields.footer

```ts
footer: {
  enabled: boolean;
  sizePt: number;
  text: string;
};
```

footer 静态文本。

##### templateSnapshot.fields.footer.enabled

```ts
enabled: boolean;
```

是否启用。

##### templateSnapshot.fields.footer.sizePt

```ts
sizePt: number;
```

字号（pt）：5–6，默认 5.5。

##### templateSnapshot.fields.footer.text

```ts
text: string;
```

静态文本（≤24 显示列，空串表示不显示）。

##### templateSnapshot.fields.location

```ts
location: {
  align: "left" | "center";
  enabled: boolean;
  maxLines: number;
  sizePt: number;
};
```

位置（默认开）。

##### templateSnapshot.fields.location.align

```ts
align: "left" | "center";
```

对齐。

##### templateSnapshot.fields.location.enabled

```ts
enabled: boolean;
```

是否启用（默认开）。

##### templateSnapshot.fields.location.maxLines

```ts
maxLines: number;
```

最大行数：1–2，默认 2。

##### templateSnapshot.fields.location.sizePt

```ts
sizePt: number;
```

字号（pt）：5–8，字段缺省 6；系统 40×30 模板为 6.5。

##### templateSnapshot.fields.meta

```ts
meta: {
  enabled: boolean;
  sizePt: number;
};
```

meta（container=颜色名、item=家庭名；字段缺省关闭，系统 container 模板开启）。

##### templateSnapshot.fields.meta.enabled

```ts
enabled: boolean;
```

是否启用。

##### templateSnapshot.fields.meta.sizePt

```ts
sizePt: number;
```

字号（pt）：5–6，默认 5.5。

##### templateSnapshot.fields.name

```ts
name: {
  align: "left" | "center";
  enabled: true;
  maxLines: number;
  sizePt: number;
};
```

名称（必开）。

##### templateSnapshot.fields.name.align

```ts
align: "left" | "center";
```

对齐。

##### templateSnapshot.fields.name.enabled

```ts
enabled: true;
```

固定开启；名称是标签主信息。

##### templateSnapshot.fields.name.maxLines

```ts
maxLines: number;
```

最大行数：1–4，默认 3。

##### templateSnapshot.fields.name.sizePt

```ts
sizePt: number;
```

字号（pt）：6–9，字段缺省 7；系统 40×30 模板为 8。

##### templateSnapshot.fields.separator

```ts
separator: boolean;
```

分隔线（minimal 下必须关闭）。

##### templateSnapshot.format

```ts
format: 1;
```

spec 格式版本，固定 1。

##### templateSnapshot.kind

```ts
kind: "item" | "container" = LabelTemplateKind;
```

模板种类（与实体类型一致，创建后不可改）。

##### templateSnapshot.layout

```ts
layout: "minimal" | "standard" = LabelLayout;
```

版式：standard / minimal。

##### templateSnapshot.media

```ts
media: {
  calibratedAt: string | null;
  material: "thermal" | "synthetic";
  note: string;
  offsetDots: {
     x: number;
     y: number;
  };
  paper: "gap" | "continuous";
  presetId:   | "custom"
     | "media-40x30-gap"
     | "media-45x30-gap"
     | "media-48x30-gap"
     | "media-48x40-gap"
     | "media-30x40-gap";
  print: {
     heightCorrectionPermille: number;
     heightMm: number;
     widthCorrectionPermille: number;
     widthMm: number;
  };
} = LabelMediaProfile;
```

介质档案（内嵌，无新表）。

##### templateSnapshot.media.calibratedAt

```ts
calibratedAt: string | null;
```

最近校准时间（ISO-8601 UTC，可空）。

##### templateSnapshot.media.material

```ts
material: "thermal" | "synthetic";
```

材质：热敏 / 合成（只影响提示）。

##### templateSnapshot.media.note

```ts
note: string;
```

校准备注（≤120 字符，可空串）。

##### templateSnapshot.media.offsetDots

```ts
offsetDots: {
  x: number;
  y: number;
};
```

走纸偏移记录（dots，-24..24）；不参与渲染与 renderKey。

##### templateSnapshot.media.offsetDots.x

```ts
x: number;
```

##### templateSnapshot.media.offsetDots.y

```ts
y: number;
```

##### templateSnapshot.media.paper

```ts
paper: "gap" | "continuous";
```

纸张形态：缝标 / 连续纸。

##### templateSnapshot.media.presetId

```ts
presetId: 
  | "custom"
  | "media-40x30-gap"
  | "media-45x30-gap"
  | "media-48x30-gap"
  | "media-48x40-gap"
  | "media-30x40-gap";
```

介质预设 id；`custom` 表示自定义纸张。

##### templateSnapshot.media.print

```ts
print: {
  heightCorrectionPermille: number;
  heightMm: number;
  widthCorrectionPermille: number;
  widthMm: number;
} = LabelMediaPrint;
```

打印指引数值与校准修正。

##### templateSnapshot.media.print.heightCorrectionPermille

```ts
heightCorrectionPermille: number;
```

高度修正（千分比）：-100..100。

##### templateSnapshot.media.print.heightMm

```ts
heightMm: number;
```

指引中在汉码 App 输入的标签高（mm，1 位小数；范围见 LABEL\_PRINT\_GUIDE\_MM\_LIMITS）。

##### templateSnapshot.media.print.widthCorrectionPermille

```ts
widthCorrectionPermille: number;
```

宽度修正（千分比）：-100..100（±10%），来自首张测量协议，最多修正 2 次。

##### templateSnapshot.media.print.widthMm

```ts
widthMm: number;
```

指引中在汉码 App 输入的标签宽（mm，= 标称 mm × 校准修正，1 位小数；范围见 LABEL\_PRINT\_GUIDE\_MM\_LIMITS）。

##### templateSnapshot.size

```ts
size: {
  heightDots: number;
  widthDots: number;
};
```

画布尺寸（整数 dots）：宽 212–384、高 240–800；layout 下限由服务端校验。

##### templateSnapshot.size.heightDots

```ts
heightDots: number;
```

高（dots）。

##### templateSnapshot.size.widthDots

```ts
widthDots: number;
```

宽（dots）。

#### variant

```ts
variant: "png_1x" | "png_2x" | "label_pdf" | "batch_pdf" = LabelVariant;
```

输出变体。

#### widthDots

```ts
widthDots: number;
```

输出宽（dots）。
