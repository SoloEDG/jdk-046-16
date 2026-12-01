import type { FlightPlan } from '../../../shared/document';

/**
 * 出厂默认双喷口程序：为首个订单（曙光港 → 翡翠站 · 医疗补给，满载医药 15.4t，
 * 满油 95u）离线标定的错峰接力方案——一号喷口转移燃烧、二号喷口交会制动，
 * 热裕度充足，预演应准时签收。
 */
export const INITIAL_PLAN: FlightPlan = {
  wait: 2,
  coast: 42,
  correction: { x: 0, y: 0 },
  guidedBrake: true,
  step: 1,
  nozzles: [
    { id: 'A', name: '一号喷口', angleDeg: 34.99, thrust: 12, start: 0, end: 13, heatCapacity: 110 },
    { id: 'B', name: '二号喷口', angleDeg: 163.48, thrust: 11.3, start: 28, end: 42, heatCapacity: 140 },
  ],
};

/** 健康错峰接力（与默认同构，供预设按钮重新载入） */
export const RELAY_PRESET: FlightPlan = INITIAL_PLAN;

/**
 * 超温演示：一号喷口小热容量 + 高推力，在转移段温度触顶、超温保护提前熄火（率先熄火，
 * 原因 thermal）；二号喷口错峰点火接力，最终仍可交会签收。
 * 标定订单：翡翠医疗补给（med，时限 56）。
 */
export const THERMAL_PRESET: FlightPlan = {
  wait: 2,
  coast: 42,
  correction: { x: 0, y: 0 },
  guidedBrake: true,
  step: 1,
  nozzles: [
    { id: 'A', name: '一号喷口', angleDeg: 36.57, thrust: 14.4, start: 0, end: 17, heatCapacity: 36 },
    { id: 'B', name: '二号喷口', angleDeg: 166.67, thrust: 13.3, start: 30, end: 42, heatCapacity: 130 },
  ],
};

/**
 * 缺油演示：一号喷口大推力长窗口、大热容量（不超温），约 T+25 耗尽共享燃料、
 * 率先熄火（原因 fuel）；二号喷口窗口在其后，无油可点。标定订单：翡翠医疗补给。
 */
export const FUEL_PRESET: FlightPlan = {
  wait: 0,
  coast: 58,
  correction: { x: 0, y: 0 },
  guidedBrake: true,
  step: 1,
  nozzles: [
    { id: 'A', name: '一号喷口', angleDeg: 44.4, thrust: 13, start: 0, end: 30, heatCapacity: 200 },
    { id: 'B', name: '二号喷口', angleDeg: 186.9, thrust: 5, start: 34, end: 58, heatCapacity: 130 },
  ],
};

/**
 * 降额晚到演示：标定订单为翡翠加急件（exp，时限 34，货重 18.5t，满油 95u）。
 * 名义（无热降额）到港约 T+31.9 准时；一号喷口热容量偏小，燃烧中温度升到 ~83°、
 * 推力降额至 ~73%，叠加末段耗燃，真实到港约 T+38.1，按真实到港时刻结算为「逾期到港」。
 * 对应需求：起火时油量足够，开始降额后更晚入站，按真实到港时刻结算。
 */
export const LATE_PRESET: FlightPlan = {
  wait: 0,
  coast: 34,
  correction: { x: 0, y: 0 },
  guidedBrake: true,
  step: 1,
  nozzles: [
    { id: 'A', name: '一号喷口', angleDeg: 21, thrust: 23.3, start: 0, end: 8, heatCapacity: 60 },
    { id: 'B', name: '二号喷口', angleDeg: 138.5, thrust: 23.1, start: 26, end: 34, heatCapacity: 150 },
  ],
};

export interface PlanPreset {
  id: string;
  label: string;
  title: string;
  plan: FlightPlan;
}

export const PLAN_PRESETS: readonly PlanPreset[] = [
  { id: 'relay', label: '错峰接力', title: '健康双喷口接力，准时签收', plan: RELAY_PRESET },
  { id: 'thermal', label: '超温熄火', title: '一号喷口超温率先熄火，二号接力', plan: THERMAL_PRESET },
  { id: 'fuel', label: '缺油熄火', title: '一号喷口燃料耗尽率先熄火', plan: FUEL_PRESET },
  { id: 'late', label: '降额晚到', title: '热降额后真实到港越过时限，按实际时刻结算', plan: LATE_PRESET },
];

/** 返回预设的深拷贝，避免界面编辑污染常量 */
export function clonePlan(plan: FlightPlan): FlightPlan {
  return { ...plan, correction: { ...plan.correction }, nozzles: plan.nozzles?.map(n => ({ ...n })) };
}
