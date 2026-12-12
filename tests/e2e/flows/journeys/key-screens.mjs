/**
 * 关键步骤截图旅程（非主设备）：在同一真实账号下遍历各旅程的关键页面/弹层并截图。
 *
 * 用途：iPhone 430×932、iPad 竖/横屏只跑关键步骤，不重复完整数据写入；
 * 依赖主设备（iPhone 390 / PC）已创建的真实房间/柜子/物品，数据缺失时对应步骤记为 blocked。
 */

import { css, testId } from '../targets.mjs';

/** 宽屏（≥1024px）才会渲染管理台；其余设备显示「需要桌面浏览器」说明。 */
function isWideDevice(ctx) {
  const width = ctx.deviceProfile?.viewport?.width ?? 390;
  return width >= 1024;
}

export const keyScreens = {
  id: 'key-screens',
  title: '关键步骤截图（多设备）',
  description: '首页/空间/房间/柜子/添加/拍照/扫码/找物/待归位/回收站/通知/家庭/管理台/登出',
  build(ctx) {
    const wide = isWideDevice(ctx);
    return [
      {
        name: '首页关键截图',
        action: { type: 'goto', path: '/' },
        assert: { visible: [testId('home-screen')] },
        screenshot: '首页',
      },
      {
        name: '空间页关键截图',
        action: { type: 'goto', path: '/spaces' },
        assert: { visible: [testId('spaces-screen')] },
        screenshot: '空间页',
      },
      {
        name: '房间管理 + 新建房间面板',
        action: { type: 'goto', path: '/rooms' },
        assert: { visible: [testId('rooms-screen'), css('[aria-label="新建房间"]')] },
      },
      {
        name: '打开新建房间面板',
        action: { type: 'click', target: css('[aria-label="新建房间"]') },
        assert: { visible: [testId('room-editor-name')] },
        screenshot: '新建房间面板',
      },
      {
        name: '关闭新建房间面板',
        action: { type: 'press', key: 'Escape' },
      },
      {
        name: '柜子定义页关键截图',
        action: { type: 'goto', path: '/new-cabinet' },
        assert: { visible: [testId('new-cabinet-screen')] },
        screenshot: '柜子定义页',
      },
      {
        name: '读取真实柜子（API 选第一条）',
        action: { type: 'api', method: 'GET', path: '/cabinets', save: { firstCabinetId: 'items.0.id', firstCabinetName: 'items.0.name' } },
      },
      {
        name: '柜体页关键截图',
        action: { type: 'goto', path: '/cabinets/{{firstCabinetId}}' },
        when: (state) => Boolean(state.firstCabinetId),
        note: '主设备未创建柜子，无法截图柜体页',
        assert: { visible: [css('[data-testid="cabinet-scene"][data-state="ready"]')] },
        screenshot: '柜体页-就绪',
      },
      {
        name: '添加页入口关键截图',
        action: { type: 'goto', path: '/add' },
        assert: { visible: [testId('add-screen'), testId('add-manual-entry')] },
        screenshot: '添加页入口',
      },
      {
        name: '手动填写表单关键截图',
        action: { type: 'click', target: testId('add-manual-entry') },
        assert: { visible: [testId('add-form'), testId('add-name')] },
        screenshot: '手动填写表单',
      },
      {
        name: '位置选择器关键截图',
        action: { type: 'click', target: testId('add-location') },
        assert: { visible: [testId('sheet-dialog')] },
        screenshot: '位置选择器',
      },
      {
        name: '相册上传关键状态',
        action: { type: 'goto', path: '/add' },
        assert: { visible: [testId('add-album-entry')] },
      },
      {
        name: '选择相册图片',
        action: { type: 'uploadPhoto', target: testId('add-album-entry'), path: '{{photoPath}}' },
      },
      {
        name: '相册上传后等待识别结果',
        action: {
          type: 'waitFor',
          target: css('[data-testid="add-form"], [data-testid="add-upload-error"], [data-testid="add-recognition-error"]'),
          timeoutMs: 30_000,
        },
        screenshot: '相册上传后的识别状态（成功应为 AI 预填）',
      },
      {
        name: '仅当明确 AI 失败时由用户改用手动填写（关键步骤）',
        action: { type: 'clickIfVisible', target: css('[data-testid="add-recognition-manual"], [data-testid="add-upload-manual"]') },
        assert: { visible: [testId('add-form')] },
        screenshot: '相册上传后的表单',
      },
      {
        name: '扫码页关键截图',
        action: { type: 'goto', path: '/scan' },
        assert: { visible: [testId('scan-screen')] },
        screenshot: '扫码页',
      },
      {
        name: '扫码手动输入并解析',
        action: { type: 'click', target: testId('scan-manual-open') },
        assert: { visible: [testId('scan-manual-input')] },
      },
      {
        name: '输入未收录条码',
        action: { type: 'fill', target: testId('scan-manual-input'), value: '4006381333931' },
      },
      {
        name: '提交条码解析',
        action: { type: 'click', target: testId('scan-manual-submit') },
        assert: { visible: [css('[data-testid="scan-miss"], [data-testid="scan-unavailable"], [data-testid="scan-result"]')] },
        screenshot: '条码解析结果',
      },
      {
        name: '读取真实物品（API 选第一条）',
        action: { type: 'api', method: 'GET', path: '/items?limit=20&sort=updatedAt', save: { firstItemName: 'items.0.name' } },
      },
      {
        name: '找物关键词结果关键截图',
        action: { type: 'goto', path: '/find' },
        when: (state) => Boolean(state.firstItemName),
        note: '主设备未创建物品，找物没有可命中的真实数据',
        assert: { visible: [testId('find-screen')] },
      },
      {
        name: '切换关键词检索',
        action: { type: 'click', target: testId('find-mode-keyword') },
      },
      {
        name: '输入真实物品名',
        action: { type: 'fill', target: { by: 'label', value: '搜索' }, value: '{{firstItemName}}' },
      },
      {
        name: '等待找物结果',
        action: { type: 'press', key: 'Enter' },
        assert: { visible: [testId('find-results')] },
        screenshot: '找物结果',
      },
      {
        name: '待归位页关键截图',
        action: { type: 'goto', path: '/inbox' },
        assert: { visible: [testId('inbox-screen')] },
        screenshot: '待归位页',
      },
      {
        name: '回收站关键截图',
        action: { type: 'goto', path: '/trash' },
        assert: { visible: [testId('trash-screen')] },
        screenshot: '回收站页',
      },
      {
        name: '提醒中心关键截图',
        action: { type: 'goto', path: '/notifications' },
        assert: { visible: [testId('notifications-screen')] },
        screenshot: '提醒中心',
      },
      {
        name: '家庭页关键截图',
        action: { type: 'goto', path: '/family' },
        assert: { visible: [testId('family-screen'), testId('family-settings-entry')] },
        screenshot: '家庭页',
      },
      {
        name: '家庭设置关键截图',
        action: { type: 'goto', path: '/family/settings' },
        assert: { visible: [testId('family-settings-screen'), testId('settings-panel-basic')] },
        screenshot: '家庭设置',
      },
      {
        name: '账号页关键截图',
        action: { type: 'goto', path: '/account' },
        assert: { visible: [testId('account-screen'), testId('account-identity')] },
        screenshot: '账号页',
      },
      {
        name: '管理台关键截图（宽屏）',
        action: { type: 'goto', path: '/admin' },
        when: () => wide,
        whenMissing: 'skip',
        note: '窄屏不渲染管理台（显示桌面浏览器要求）',
        assert: { visible: [testId('admin-console'), testId('admin-nav')] },
      },
      {
        name: '管理台总览视图（宽屏）',
        action: { type: 'waitFor', target: testId('admin-view-overview'), timeoutMs: 30_000 },
        when: () => wide,
        whenMissing: 'skip',
        note: '窄屏不渲染管理台总览',
        screenshot: '管理台总览',
      },
      {
        name: '管理台物品页（宽屏）',
        action: { type: 'click', target: testId('admin-nav-items') },
        when: () => wide,
        whenMissing: 'skip',
        note: '窄屏不渲染管理台物品页',
        assert: { url: { contains: '/admin/items' } },
        screenshot: '管理台物品页',
      },
      {
        name: '管理台需要桌面浏览器（窄屏）',
        action: { type: 'goto', path: '/admin' },
        when: () => !wide,
        whenMissing: 'skip',
        note: '宽屏直接渲染管理台，不显示窄屏说明',
        assert: { visible: [testId('admin-desktop-required')] },
        screenshot: '管理台窄屏说明',
      },
      {
        name: '回到账号页准备登出',
        action: { type: 'goto', path: '/account' },
        assert: { visible: [testId('account-screen'), testId('account-sessions')] },
      },
      {
        name: '登出并回到登录页',
        action: { type: 'logout', target: { by: 'role', role: 'button', value: '退出登录' }, timeoutMs: 25_000 },
        assert: { visible: [testId('onboarding-screen')] },
        screenshot: '登出后登录页',
      },
    ];
  },
};
