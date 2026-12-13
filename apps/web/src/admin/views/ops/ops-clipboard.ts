/**
 * 运维中心剪贴板工具：复制主机命令 / 原始消息。
 *
 * 职责：把 Clipboard API 的异步失败收敛为布尔结果，供界面给出「已复制」或
 * 「请手动选中」的降级提示；不做 DOM 选区兜底（命令文本始终可选中）。
 *
 * 边界：只在用户手势（点击）中调用；不读取剪贴板、不写 secrets（页面只提供
 * 与 ops 命令面一致的公开命令）；不持久化复制内容。
 *
 * 依赖方向：只依赖浏览器 Clipboard API；不得被非浏览器环境（SSR/测试渲染）
 * 直接调用而不做存在性判断。
 */

/**
 * 尝试把文本写入系统剪贴板。
 *
 * @param text 要复制的文本（命令或已脱敏主机消息）。
 * @returns `true` 表示写入成功；Clipboard API 不存在或被拒绝时返回 `false`，调用方应提示手动复制。
 */
export async function copyOpsText(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || navigator.clipboard === undefined) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
