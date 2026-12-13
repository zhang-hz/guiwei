# Interface: OpsConfig

运维与离线 CLI 配置分组。

## Properties

### backupEncryptionKey

```ts
readonly backupEncryptionKey: string | undefined;
```

备份加密密钥；仅主机备份脚本使用，不进入业务进程日志。

***

### controlSocket

```ts
readonly controlSocket: string;
```

本机控制代理 Unix socket（宿主 systemd 单元监听；API 容器只读挂载运行目录）。

***

### libraryArtifactDir

```ts
readonly libraryArtifactDir: string;
```

Library Release artifact 根目录（导出/导入；不写 Git）。

***

### operatorId

```ts
readonly operatorId: string | undefined;
```

离线操作者身份；CLI 写审计时必填，服务进程可缺省。
