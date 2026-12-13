# Interface: PublishGateOptions

发布门禁选项。

## Properties

### requireApproved?

```ts
readonly requireApproved?: boolean;
```

是否要求 revision 已 `approved`，默认 true。

#### Remarks

家庭预览确认是「批准 revision + 设当前指针」的同一命令：门禁先校验归属/
RuntimeProfile/资产，随后由命令在事务内把 revision 置 `approved` 再移动指针，
因此该路径传 `false`；系统发布与任何只读校验保持默认 true。
