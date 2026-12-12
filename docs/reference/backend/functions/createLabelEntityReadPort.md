# Function: createLabelEntityReadPort()

```ts
function createLabelEntityReadPort(ports: {
  containers: LabelContainerReadPort;
  items: LabelItemReadPort;
}): LabelEntityReadPort;
```

组合物品/收纳盒端口为统一实体端口。

## Parameters

### ports

物品与收纳盒只读端口。

#### containers

[`LabelContainerReadPort`](../interfaces/LabelContainerReadPort.md)

#### items

[`LabelItemReadPort`](../interfaces/LabelItemReadPort.md)

## Returns

[`LabelEntityReadPort`](../interfaces/LabelEntityReadPort.md)

合并端口（按 created_at DESC,id DESC 归并两类型）。
