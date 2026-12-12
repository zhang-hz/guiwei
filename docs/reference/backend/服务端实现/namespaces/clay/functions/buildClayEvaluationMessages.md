# Function: buildClayEvaluationMessages()

```ts
function buildClayEvaluationMessages(
   request: ClayEvaluationRequest, 
   images: readonly ClayEvaluationLoadedImage[], 
   referenceImages?: readonly ClayEvaluationLoadedImage[]
): LlmMessage[];
```

构造评价 user 消息（文本 + 五视图 + 参考照片分片）。

## Parameters

### request

`ClayEvaluationRequest`

### images

readonly [`ClayEvaluationLoadedImage`](../interfaces/ClayEvaluationLoadedImage.md)[]

### referenceImages?

readonly [`ClayEvaluationLoadedImage`](../interfaces/ClayEvaluationLoadedImage.md)[] = `[]`

## Returns

`LlmMessage`[]
