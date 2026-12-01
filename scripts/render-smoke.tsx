/* SSR 渲染冒烟：首屏 App + 有航程数据的 PlanPanel / NozzleTimelinePanel / ReplayPanel */
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import { App } from '../src/app/App';
import { PlanPanel } from '../src/features/maneuvers/ui/PlanPanel';
import { ReplayPanel } from '../src/features/replay/ui/ReplayPanel';
import { NozzleTimelinePanel } from '../src/features/replay/ui/NozzleTimelinePanel';
import { simulateVoyage } from '../src/features/maneuvers/model/voyage';
import { THERMAL_PRESET } from '../src/features/maneuvers/lib/nozzlePlans';
import type { ActiveOrder } from '../src/shared/document';

const med: ActiveOrder = { id: 'med', title: '翡翠医疗补给', origin: 'dawn', target: 'jade', cargoIds: ['medicine'], duration: 56, reward: 540, deadline: 56 };

// 1) 完整首屏（无订单）
const appHtml = renderToStaticMarkup(React.createElement(App));
console.log('App render bytes:', appHtml.length, '| 含双喷口标题:', appHtml.includes('双喷口机动'));

// 2) 接单 + 热演示航程后的机动面板与回放/时间线
const voyage = simulateVoyage({ id: 1, order: med, plan: THERMAL_PRESET, cargoIds: ['medicine'], time: 0, fuel: 95 });
const planHtml = renderToStaticMarkup(React.createElement(PlanPanel, {
  order: med, plan: THERMAL_PRESET, forecast: voyage, locked: false,
  onPlan: () => {}, onSuggest: () => {}, onLaunch: () => {},
}));
console.log('PlanPanel bytes:', planHtml.length,
  '| 一号喷口:', planHtml.includes('一号喷口'),
  '| 超温熄火徽章:', planHtml.includes('超温熄火'),
  '| 预设:', planHtml.includes('降额晚到'));

const timelineHtml = renderToStaticMarkup(React.createElement(NozzleTimelinePanel, {
  voyage, time: 20, locked: false, onSeek: () => {},
}));
console.log('Timeline bytes:', timelineHtml.length,
  '| SVG 曲线:', timelineHtml.includes('<path'),
  '| 率先熄火文案:', timelineHtml.includes('率先熄火'));

const replayHtml = renderToStaticMarkup(React.createElement(ReplayPanel, {
  voyage, cursor: 20, playing: false, locked: false, onSeek: () => {}, onPlay: () => {},
}));
console.log('ReplayPanel bytes:', replayHtml.length,
  '| 事件:', replayHtml.includes('超温保护'),
  '| 喷口摘要:', replayHtml.includes('replay-nz'));

console.log('RENDER SMOKE OK');
