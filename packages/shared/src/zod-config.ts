/**
 * Zod 运行期本地化：把校验错误消息统一为中文。
 *
 * 职责：在共享契约被加载时把 Zod 默认消息切换为 `zhCN`，使服务端 422 的字段级错误、
 * `validateStructure` 的 errors 与前端即时校验提示使用同一套中文文案。
 *
 * 权威文档：`docs/architecture/implementation/data-and-api.md` §6.1（校验）、§6.2（Problem+JSON）；
 * 约定见 AGENTS.md §6「代码、文档、注释全部使用中文领域术语」。
 *
 * 约束：这是显式的进程级配置，不得在业务代码中重复设置或按请求切换；
 * 自定义 `message` 的结构约束优先于本地化默认文案。
 */
import { z } from 'zod';

z.config(z.locales.zhCN());
