/**
 * 分步 E2E 的稳定目标描述（选择器单一表达）。
 *
 * 约束：
 * - 优先 `data-testid`，其次 aria/role、label、placeholder；禁止依赖样式类名与 DOM 层级；
 * - 目标可在字符串中出现 `{{key}}` 占位符，由运行器在执行前替换为本次运行的真实 id/名称；
 * - 动态列表项用 `css('[data-testid^="trash-row-"]')` + `filterText`，不要在用例里手写 uuid。
 */

/** 目标定义：by 决定解析器；value 为选择器值。 */
export function testId(value, extra = {}) {
  return { by: 'testid', value, ...extra };
}

/** CSS 选择器（Playwright 语法；支持 :has-text()）。 */
export function css(value, extra = {}) {
  return { by: 'css', value, ...extra };
}

/** 无障碍角色 + 名称。 */
export function role(name, extra = {}) {
  return { by: 'role', value: name, role: 'button', ...extra };
}

/** 表单标签（label 文本）。 */
export function label(value, extra = {}) {
  return { by: 'label', value, ...extra };
}

/** 可见文本。 */
export function text(value, extra = {}) {
  return { by: 'text', value, ...extra };
}

/** 输入框 placeholder。 */
export function placeholder(value, extra = {}) {
  return { by: 'placeholder', value, ...extra };
}

/** 目标的可读标签，用于失败信息与报告。 */
export function describeTarget(target) {
  if (typeof target === 'string') return target;
  const suffix = target.filterText ? `[text~=${target.filterText}]` : '';
  return `${target.by}:${String(target.value)}${suffix}`;
}

/**
 * 解析目标为 Playwright Locator。
 *
 * `within` 支持先限定容器；`filterText` 用于动态列表行；`all` 保留全部匹配（默认取第一个）。
 */
export function resolveTarget(page, target) {
  if (typeof target === 'string') return page.locator(target).first();
  const base = resolveBase(page, target);
  let locator = base;
  if (target.filterText !== undefined) locator = locator.filter({ hasText: target.filterText });
  if (target.hasNotText !== undefined) locator = locator.filter({ hasNotText: target.hasNotText });
  return target.all === true ? locator : locator.first();
}

function resolveBase(page, target) {
  const scope = target.within ? resolveTarget(page, target.within) : null;
  const value = target.value;
  switch (target.by) {
    case 'testid':
      return scope ? scope.getByTestId(value) : page.getByTestId(value);
    case 'css':
      return scope ? scope.locator(value) : page.locator(value);
    case 'role':
      return scope
        ? scope.getByRole(target.role ?? 'button', { name: value, exact: target.exact ?? false })
        : page.getByRole(target.role ?? 'button', { name: value, exact: target.exact ?? false });
    case 'label':
      return scope ? scope.getByLabel(value, { exact: target.exact ?? false }) : page.getByLabel(value, { exact: target.exact ?? false });
    case 'text':
      return scope ? scope.getByText(value, { exact: target.exact ?? false }) : page.getByText(value, { exact: target.exact ?? false });
    case 'placeholder':
      return scope ? scope.getByPlaceholder(value) : page.getByPlaceholder(value);
    default:
      throw new Error(`未知目标类型：${String(target.by)}`);
  }
}
