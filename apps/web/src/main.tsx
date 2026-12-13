/**
 * 浏览器入口。
 *
 * 只做两件事：按设计系统的固定顺序引入全局样式，然后把根节点交给 `app/main` 装配。
 * 层顺序声明（styles/layers.css）由 tokens.css 以 @import 引入，不新增顶层样式模块：
 * 构建产物按 chunk 拼接 CSS，新增顶层 import 会改变 CSS 模块顺序、可能反转未分层规则的级联；
 * 因此新增样式一律挂在既有入口的 @import 链上（inlining 后模块图不变）。
 * 样式顺序仍为 品牌字体声明 → token（含层声明与动效降级）→ 基础 → 玻璃 → 组件 → 屏幕 → 宽屏壳层 → 应用壳层。
 * 页面级 CSS 由各自模块引入，构建期合并为单一样式文件，不集中到这里维护样式清单。
 * 字体：`styles/fonts.css` 是生成文件，声明自托管 Noto Sans SC 的三层 `@font-face`；
 * 构建期随 `cssCodeSplit: false` 合并进唯一 `style.css`，不新增字体样式请求。
 */
import "./styles/fonts.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/glass.css";
import "./styles/components.css";
import "./styles/screens.css";
import "./styles/responsive.css";
import "./styles/layout-wide.css";
import "./styles/tablet-navigation.css";
import "./app/styles/app-shell.css";
import { mountApp } from "./app/main";

const container = document.getElementById("root");
if (container) {
  mountApp(container);
}
