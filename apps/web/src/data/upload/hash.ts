/**
 * 内容哈希：上传会话的 `sha256` 声明与服务端字节校验一致性的客户端输入。
 *
 * 使用 Web Crypto（浏览器与 Node 24 均可用），不引入第三方哈希实现；
 * 大文件一次性读入内存计算，首版上传为流式单请求、文件上限 100MB，内存占用可接受。
 */

/** 计算 Blob/ArrayBuffer 的 SHA-256 十六进制小写摘要。 */
export async function sha256Hex(data: Blob | ArrayBuffer): Promise<string> {
  const buffer = data instanceof Blob ? await data.arrayBuffer() : data;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
