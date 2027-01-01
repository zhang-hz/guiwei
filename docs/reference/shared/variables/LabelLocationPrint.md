# Variable: LabelLocationPrint

```ts
const LabelLocationPrint: ZodEnum<{
  auto: "auto";
  full: "full";
  off: "off";
  relative: "relative";
}>;
```

位置打印模式（仅影响打印/预览内容，不写入模板 spec 或实体位置）：
`auto` 按当前位置自动解析；`off` 不打印位置；`full` 完整位置；`relative` 相对位置。
