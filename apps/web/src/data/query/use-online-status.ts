/**
 * 浏览器在线状态出口（数据层兼容路径）。
 *
 * 唯一实现已迁到 `lib/use-online-status`，这里只做再导出，保证旧的
 * `data/index` 消费点不出现第二套 online/offline 判定。
 *
 * 用途：断网时展示缓存内容、禁用写操作并解释。`navigator.onLine` 只能表达“链路是否可达”，
 * 不能保证服务端可用；因此写操作仍以服务端失败为准，这里的禁用只是避免必然失败的提交。
 */
export { isBrowserOnline, useOnlineStatus } from "../../lib/use-online-status";
