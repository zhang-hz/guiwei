# Type Alias: ConfigContext

```ts
type ConfigContext = "api" | "worker" | "cli";
```

服务端进程角色。CLI 离线命令只依赖数据库与 operator 身份，不校验 Web/媒体相关必填项。
