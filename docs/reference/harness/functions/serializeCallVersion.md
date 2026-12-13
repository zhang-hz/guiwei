# Function: serializeCallVersion()

```ts
function serializeCallVersion(descriptor: CallVersionDescriptor): string;
```

生成不可变调用版本字符串。

## Parameters

### descriptor

[`CallVersionDescriptor`](../interfaces/CallVersionDescriptor.md)

Provider、模型、Prompt/Schema 版本与生成参数。

## Returns

`string`

形如 `cv1:deepseek/deepseek-chat#p=clay-author/5#s=clay-author-tools/1#g=m=2048,t=0.2` 的稳定字符串；
身份段以 `/` 分隔 provider/model，版本段以 `#` 分隔并保留注册表原始值（允许 `/`）；
设置思考参数时附带 `e=<low|high|max>` 与 `th=<1|0>`，用于让审计区分思考配置；
写入 `runs.call_version`、`ai_usage.call_version`、缓存键与评测报告。

## Throws

Error 身份字段为空或含空白/`#`/`/`、版本字段为空或含空白/`#` 时抛出
（配置错误应在启动/请求边界暴露）。
