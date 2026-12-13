/**
 * 空间旅程：真实新建房间 → 真实新建柜子 → 进入柜体页。
 *
 * 断言以服务端返回后的页面状态为准：房间列表出现新房间、柜体页 `data-state=ready`。
 * 名称由运行器按设备与时间生成，避免与历史数据重名触发二次确认。
 */

import { css, testId } from '../targets.mjs';

export const roomCabinet = {
  id: 'room-cabinet',
  title: '新建房间 → 新建柜子 → 柜体页',
  description: '房间管理新建房间；柜子定义选模板、命名并保存；进入 /cabinets/:id 并等待 3D 场景就绪',
  build(ctx) {
    const { roomName, cabinetName } = ctx.state;
    return [
      {
        name: '进入房间管理',
        action: { type: 'goto', path: '/rooms' },
        assert: { visible: [testId('rooms-screen'), css('[aria-label="新建房间"]')] },
      },
      {
        name: '打开新建房间面板',
        action: { type: 'click', target: css('[aria-label="新建房间"]') },
        assert: { visible: [testId('room-editor-name')] },
      },
      {
        name: '填写房间名',
        action: { type: 'fill', target: testId('room-editor-name'), value: roomName },
      },
      {
        name: '新建房间表单',
        action: { type: 'noop' },
        screenshot: '新建房间表单',
        assert: { value: [{ target: testId('room-editor-name'), equals: roomName }] },
      },
      {
        name: '保存房间',
        action: { type: 'click', target: testId('room-editor-save') },
        assert: {
          text: [{ target: testId('rooms-screen'), contains: roomName }],
          count: [{ target: css('[data-testid^="room-row-"]'), atLeast: 1 }],
        },
        screenshot: '房间列表',
      },
      {
        name: '进入柜子定义页',
        action: { type: 'goto', path: '/new-cabinet' },
        assert: { visible: [testId('new-cabinet-screen'), testId('new-cabinet-name'), testId('new-cabinet-preview')] },
      },
      {
        name: '选择书架模板',
        action: { type: 'click', target: testId('new-cabinet-template-bookshelf') },
        assert: { visible: [testId('new-cabinet-structure')] },
      },
      {
        name: '填写柜子名',
        action: { type: 'fill', target: testId('new-cabinet-name'), value: cabinetName },
      },
      {
        name: '选择本次新建的房间',
        action: { type: 'click', target: { by: 'role', role: 'button', value: roomName, within: testId('new-cabinet-rooms') } },
        assert: { text: [{ target: testId('new-cabinet-rooms'), contains: roomName }] },
      },
      {
        name: '柜子定义表单（模板/尺寸/结构）',
        action: { type: 'noop' },
        screenshot: '柜子定义表单',
        assert: {
          text: [{ target: testId('new-cabinet-rooms'), contains: roomName }],
          value: [{ target: testId('new-cabinet-name'), equals: cabinetName }],
        },
      },
      {
        name: '创建柜子并打开 3D',
        action: { type: 'click', target: testId('new-cabinet-save') },
        assert: { url: { contains: '/cabinets/' } },
      },
      {
        name: '柜体页 3D 场景就绪',
        action: { type: 'waitFor', target: css('[data-testid="cabinet-scene"][data-state="ready"]'), timeoutMs: 40_000 },
        screenshot: '柜体页',
        assert: {
          text: [{ target: testId('cabinet-scene'), contains: cabinetName }],
          visible: [testId('cabinet-scene')],
        },
      },
      {
        name: '记录柜体 id',
        action: { type: 'rememberUrl', key: 'cabinetId', pattern: '/cabinets/([^/?#]+)' },
      },
    ];
  },
};
