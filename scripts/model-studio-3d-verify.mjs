#!/usr/bin/env node
/**
 * 已退役：旧模型工作室 3D 页面验证脚本。
 *
 * 职责：保留稳定退出入口，明确告知该验证面已随旧管理台模型工作室页面与旧目录/发布表
 * （catalog_entries 等，0039 已删除）一起退役；不再连接数据库、不写测试数据、不启动浏览器。
 *
 * 边界：不执行任何验证、不读取环境变量、不访问网络；不保留旧 UI/旧表可执行路径。
 * 替代：模型库目录/工作台由 Web 端模型库页面承载，浏览器旅程与截图门禁统一经
 * `ops test` 的 e2e/render/unit 适配器执行（见 docs/architecture/backend/testing-and-quality.md）。
 *
 * 退出码：2 = 已退役（调用方据此判定该验证面不可用，而不是静默通过）。
 */
process.stderr.write(
  '[model-studio-3d-verify] 已退役：旧模型工作室页面与旧目录/发布表已删除（0039）；' +
    '请改用 `ops test` 的 e2e/render 适配器验证模型库页面。\n',
);
process.exitCode = 2;
