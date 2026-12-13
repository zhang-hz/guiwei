# Type Alias: BatchRenderResult

```ts
type BatchRenderResult = 
  | {
  body: BatchPreflightResponse;
  kind: "preflight";
}
  | {
  bytes: Buffer;
  contentType: "application/pdf";
  heightDots: number;
  kind: "pdf";
  pageCount: number;
  renderKey: string;
  widthDots: number;
};
```

批量渲染结果：dryRun 预检 JSON 或多页 PDF。
