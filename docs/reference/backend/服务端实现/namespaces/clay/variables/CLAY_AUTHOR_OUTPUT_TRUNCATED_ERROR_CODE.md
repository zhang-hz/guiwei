# Variable: CLAY\_AUTHOR\_OUTPUT\_TRUNCATED\_ERROR\_CODE

```ts
const CLAY_AUTHOR_OUTPUT_TRUNCATED_ERROR_CODE: "AUTHOR_OUTPUT_TRUNCATED" = 'AUTHOR_OUTPUT_TRUNCATED';
```

截断专用错误码：输出预算被思考与正文共同耗尽（`finishReason=length`）。

## Remarks

该错误码写入 Run/Job 错误摘要；公开 HTTP 错误仍按模型生成失败语义处理。
