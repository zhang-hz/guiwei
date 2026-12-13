# Function: sceneContentEtag()

```ts
function sceneContentEtag(body: Record<string, unknown>): string;
```

场景 ETag：对响应内容做内容哈希（排除每次请求生成的 `generatedAt`）。

为什么按内容而不是柜体版本：场景聚合柜体属性、房间名、格位容量、容器（名称/叠放/位置）
与物品（名称/位置/状态/数量/模型绑定）。物品/容器写操作不会更新 `cabinets` 行，
若 ETag 只取柜体 version/structureRevision/counts，这些内容变化会被条件读判成「未修改」，
客户端收到 304 后复用旧场景——「保存成功但 3D 没变，退出重进才刷新」的根因。
内容哈希保证：内容变则 ETag 必变；内容（除生成时间）完全一致则 ETag 稳定，可缓存。

## Parameters

### body

`Record`\<`string`, `unknown`\>

场景响应体（完整或摘要）；`generatedAt` 不参与哈希。

## Returns

`string`

弱 ETag `W/"<sha256 base64url 前 27 字符>"`。
