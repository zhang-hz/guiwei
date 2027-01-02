/**
 * 登录旅程：从真实登录页用密码登录，经真实 API 建立会话，回到首页。
 *
 * 这是每条设备运行的第一条旅程；后续旅程复用同一会话（与真实用户一致）。
 * 本地 http 下的 Secure Cookie 回传限制由运行时桥接解决（见 runtime.mjs 顶部说明）。
 */

import { css, label, testId } from '../targets.mjs';

export const loginHome = {
  id: 'login-home',
  title: '登录 → 首页',
  description: '打开登录页 → 使用密码登录 → 真实会话建立 → 首页真实聚合',
  build(ctx) {
    return [
      {
        name: '打开登录页',
        action: { type: 'goto', path: '/onboarding' },
        // 密码是登录页主路径，直接渲染用户名字段（不再有「使用密码登录」入口）。
        assert: { visible: [testId('onboarding-screen'), testId('auth-submit')] },
      },
      {
        name: '确认密码登录表单',
        action: { type: 'noop' },
        assert: { visible: [label('用户名'), label('密码')] },
      },
      {
        name: '输入用户名',
        action: { type: 'fill', target: label('用户名'), value: ctx.credentials.loginId },
      },
      {
        name: '输入密码',
        action: { type: 'fill', target: label('密码'), value: ctx.credentials.password },
      },
      {
        name: '登录表单填写完成',
        action: { type: 'noop' },
        screenshot: '登录表单',
        assert: { visible: [testId('auth-submit')] },
      },
      {
        name: '提交登录（真实 API）',
        action: { type: 'click', target: testId('auth-submit') },
        assert: { hidden: [css('.form-error')] },
      },
      {
        name: '捕获真实会话',
        action: { type: 'waitForSession' },
      },
      {
        name: '带会话重新进入首页',
        action: { type: 'reload' },
        assert: { visible: [testId('home-screen')], hidden: [testId('onboarding-screen')] },
      },
      {
        name: '标记已登录（此后 401 视为真实缺陷）',
        action: { type: 'markLoggedIn' },
      },
      {
        name: '首页渲染问候与真实聚合',
        action: { type: 'waitFor', urlPath: '/' },
        screenshot: '登录后首页',
        assert: {
          visible: [css('[data-testid="home-screen"] .page-head__title'), testId('home-screen')],
          notText: [{ contains: '用户名或密码不正确' }],
        },
      },
    ];
  },
};
