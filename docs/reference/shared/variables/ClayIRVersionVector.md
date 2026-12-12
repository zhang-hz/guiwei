# Variable: ClayIRVersionVector

```ts
const ClayIRVersionVector: ZodObject<{
  compilerVersion: ZodString;
  format: ZodLiteral<"guiwei.clay.version-vector">;
  irVersion: ZodLiteral<2>;
  kitVersion: ZodString;
  presetVersion: ZodString;
  rendererVersion: ZodString;
  sandboxVersion: ZodString;
  viewSetVersion: ZodString;
}, $strict>;
```

Clay IR 版本向量：缓存键、revision 身份与跨端兼容判定的唯一结构。

至少包含 IR 版本、Kit 语义版本、编译器版本、沙箱版本、渲染实现版本、展示预设版本与
视图集版本；任一项变化都使匹配的派生缓存失效。运行面只接受当前 IR 版本。
