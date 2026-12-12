/**
 * 通知与家庭/管理台旅程。
 *
 * 通知数据由编排脚本以真实 PostgreSQL 行写入（worker 定时器未在 E2E 中运行）；
 * 已读动作与未读筛选走真实 API，不做前端 mock。
 */

import { css, testId } from '../targets.mjs';

export const notifications = {
  id: 'notifications',
  title: '通知已读',
  description: '提醒中心展示真实通知 → 点击已读 → 服务端 state=read → 未读筛选不再出现',
  build(ctx) {
    const { notificationTitle } = ctx.state;
    return [
      {
        name: '打开提醒中心',
        action: { type: 'goto', path: '/notifications' },
        assert: {
          visible: [testId('notifications-screen'), testId('notifications-list')],
          text: [{ target: testId('notifications-list'), contains: notificationTitle }],
        },
        screenshot: '提醒中心',
      },
      {
        name: '在目标通知上点击已读',
        action: {
          type: 'click',
          target: {
            by: 'role',
            role: 'button',
            value: '已读',
            within: css('[data-testid^="notification-row-"]', { filterText: notificationTitle }),
          },
        },
      },
      {
        name: '服务端已读状态生效',
        action: { type: 'noop' },
        assert: {
          custom: [
            async (context) => {
              const deadline = Date.now() + 10_000;
              let lastState = 'unknown';
              while (Date.now() < deadline) {
                const response = await context.runtime.api('GET', '/notify/notifications?limit=20');
                if (response.status() !== 200) return `读取通知失败：${response.status()}`;
                const body = await response.json();
                const target = (body.items ?? []).find((entry) => entry.title === notificationTitle);
                if (!target) return `通知列表中找不到「${notificationTitle}」`;
                lastState = target.state;
                if (target.state === 'read') return null;
                await new Promise((resolve) => setTimeout(resolve, 250));
              }
              return `通知 state=${lastState}，期望 read`;
            },
          ],
        },
        screenshot: '已读后列表',
      },
      {
        name: '未读筛选不再出现该通知',
        action: { type: 'click', target: testId('notifications-filter-unread') },
        assert: {
          notText: [{ target: testId('notifications-screen'), contains: notificationTitle }],
        },
        screenshot: '未读筛选',
      },
    ];
  },
};

export const familyInvite = {
  id: 'family-invite',
  title: '家庭邀请 / 成员',
  description: '家庭页展示真实成员 → 生成邀请链接 → 邀请进入列表',
  build(ctx) {
    const { memberName } = ctx.state;
    return [
      {
        name: '打开家庭页',
        action: { type: 'goto', path: '/family' },
        assert: {
          visible: [testId('family-screen')],
          text: [
            { target: testId('family-screen'), contains: '成员' },
            { target: testId('family-screen'), contains: memberName },
          ],
        },
        screenshot: '家庭页',
      },
      {
        name: '打开邀请面板',
        action: { type: 'click', target: testId('family-invite-primary') },
        assert: { visible: [testId('family-invite-sheet')] },
      },
      {
        name: '生成邀请链接',
        action: { type: 'click', target: testId('family-invite-create') },
        assert: { visible: [testId('family-invite-link')] },
        screenshot: '邀请链接',
      },
      {
        name: '邀请链接为站内 /join 地址',
        action: { type: 'noop' },
        assert: {
          text: [{ target: testId('family-invite-link'), contains: '/join/' }],
          custom: [
            async (context) => {
              const link = (await context.runtime.page.getByTestId('family-invite-link').innerText()).trim();
              return /^https?:\/\/.+\/join\/[^/]+/u.test(link) ? null : `邀请链接格式不符合预期：${link}`;
            },
          ],
        },
      },
      {
        name: '关闭邀请面板并确认邀请列表',
        action: { type: 'click', target: testId('family-invite-done') },
        assert: {
          visible: [testId('family-invitations')],
          count: [{ target: css('[data-testid^="family-invitation-"]'), atLeast: 1 }],
        },
      },
    ];
  },
};

export const adminConsole = {
  id: 'admin',
  title: '管理台页签',
  description: 'PC 管理台总览 → 物品/低库存/柜子/成员/任务/审计/存储 → 返回客户端；窄屏显示桌面浏览器要求',
  build(ctx) {
    const wide = (ctx.deviceProfile?.viewport?.width ?? 390) >= 1024;
    if (!wide) {
      return [
        {
          name: '打开管理台（窄屏）',
          action: { type: 'goto', path: '/admin' },
          assert: {
            visible: [testId('admin-desktop-required')],
            text: [{ target: testId('admin-desktop-required'), contains: '管理台需要桌面浏览器' }],
          },
          screenshot: '管理台窄屏说明',
        },
        {
          name: '返回客户端',
          action: { type: 'click', target: testId('admin-desktop-required-back') },
          assert: { visible: [testId('home-screen')] },
        },
      ];
    }
    return [
      {
        name: '打开管理台总览',
        action: { type: 'goto', path: '/admin' },
        assert: { visible: [testId('admin-console'), testId('admin-nav')] },
        screenshot: '管理台总览',
      },
      {
        name: '等待总览视图',
        action: { type: 'waitFor', target: testId('admin-view-overview'), timeoutMs: 30_000 },
        assert: { text: [{ target: testId('admin-view-title'), contains: '总览' }] },
      },
      {
        name: '切换到物品页',
        action: { type: 'click', target: testId('admin-nav-items') },
        assert: {
          url: { contains: '/admin/items' },
          text: [{ target: testId('admin-view-title'), contains: '物品' }],
        },
      },
      {
        name: '切换到低库存页',
        action: { type: 'click', target: testId('admin-nav-low-stock') },
        assert: {
          url: { contains: '/admin/low-stock' },
          text: [{ target: testId('admin-view-title'), contains: '低库存' }],
        },
        screenshot: '管理台低库存',
      },
      {
        name: '切换到柜子页',
        action: { type: 'click', target: testId('admin-nav-cabinets') },
        assert: { url: { contains: '/admin/cabinets' }, visible: [testId('admin-view-cabinets')] },
      },
      {
        name: '切换到成员页',
        action: { type: 'click', target: testId('admin-nav-members') },
        assert: {
          url: { contains: '/admin/members' },
          visible: [testId('admin-view-members'), testId('admin-table'), testId('admin-member-add-user')],
          text: [{ target: testId('admin-view-members'), contains: '用户名' }],
        },
        screenshot: '管理台成员',
      },
      {
        name: '切换到任务页',
        action: { type: 'click', target: testId('admin-nav-jobs') },
        assert: { url: { contains: '/admin/ops/jobs' }, visible: [testId('admin-view-jobs')] },
      },
      {
        name: '切换到审计页',
        action: { type: 'click', target: testId('admin-nav-audit') },
        assert: { url: { contains: '/admin/ops/audit' }, visible: [testId('admin-view-audit')] },
        screenshot: '管理台审计',
      },
      {
        name: '切换到运维中心',
        action: { type: 'click', target: testId('admin-nav-ops-center') },
        assert: {
          url: { contains: '/admin/ops/center' },
          visible: [
            testId('admin-view-ops-center'),
            css('[data-testid="admin-ops-health"], [data-testid="admin-ops-center-empty"]'),
          ],
        },
        screenshot: '管理台运维中心',
      },
      {
        name: '切换到存储页',
        action: { type: 'click', target: testId('admin-nav-storage') },
        assert: { url: { contains: '/admin/ops/storage' }, visible: [testId('admin-view-storage')] },
      },
      {
        name: '返回客户端',
        action: { type: 'click', target: testId('admin-back-to-client') },
        assert: { url: { equals: '/' }, visible: [testId('home-screen')] },
        screenshot: '返回客户端首页',
      },
    ];
  },
};

export const logout = {
  id: 'logout',
  title: '登出',
  description: '账号页退出登录 → 回到登录页（会话已吊销）',
  build() {
    return [
      {
        name: '打开账号页',
        action: { type: 'goto', path: '/account' },
        // 账号安全（含退出登录）只在 /account；家庭页不再承载。
        assert: { visible: [testId('account-screen'), testId('account-sessions')] },
      },
      {
        name: '退出登录',
        action: { type: 'logout', target: { by: 'role', role: 'button', value: '退出登录' }, timeoutMs: 25_000 },
        assert: {
          visible: [testId('onboarding-screen')],
          url: { equals: '/onboarding' },
        },
        screenshot: '登出后的登录页',
      },
    ];
  },
};
