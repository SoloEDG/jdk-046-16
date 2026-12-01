import type { ActiveOrder, FlightPlan, Voyage } from '../../../shared/document';
import { simulateDualNozzle } from '../lib/dualEngine';
import { solveGuided, type WindowSpec } from './guidance';
import { dockMargin } from '../lib/capture';
import { DEFAULT_PREVIEW_STEP } from '../model/constants';

export interface ChooseOptions {
  fuel?: number;
  cargoIds?: readonly string[];
}

interface Candidate {
  plan: FlightPlan;
  voyage: Voyage;
  score: number;
}

/** 错峰窗口模板：A 位于起航后 [0, aEnd]；B 位于到港前 [T-bDur, T]。短窗口逼近旧脉冲。 */
const TEMPLATES: readonly { aEnd: number; bDur: number }[] = [
  { aEnd: 6, bDur: 6 },
  { aEnd: 8, bDur: 8 },
  { aEnd: 10, bDur: 10 },
  { aEnd: 12, bDur: 12 },
  { aEnd: 14, bDur: 14 },
  { aEnd: 16, bDur: 16 },
  { aEnd: 12, bDur: 18 },
  { aEnd: 18, bDur: 12 },
];

/**
 * 推荐方案：在 wait/交会时长/错峰窗口模板上枚举，用有限燃烧 BVP 生成各喷口
 * 方向与目标推力，再用真实双喷口引擎（含热降额/耗燃）验证并打分。
 * 返回的方案可直接进入机动界面继续微调。
 */
export function choosePlan(
  order: ActiveOrder,
  time: number,
  mass: number,
  options: ChooseOptions = {},
): FlightPlan {
  const fuel = options.fuel ?? 95;
  const cargoIds = options.cargoIds ?? order.cargoIds;
  const candidates: Candidate[] = [];

  for (const wait of [0, 2, 4, 6, 8, 10]) {
    for (const T of [20, 24, 28, 32, 34, 38, 44, 52, 62]) {
      // 名义到港不得超出订单截止（是否准时最终由真实引擎按实际到港打分）
      if (time + wait + T > order.deadline) continue;
      for (const tpl of TEMPLATES) {
        const windows: [WindowSpec, WindowSpec] = [
          { start: 0, end: tpl.aEnd },
          { start: T - tpl.bDur, end: T },
        ];
        if (windows[1].start < 0) continue;
        const sol = solveGuided(order, time, mass, {
          wait, coast: T, windows,
          heatCapacity: [110, 140],
          step: DEFAULT_PREVIEW_STEP,
        });
        if (!sol) continue;
        // 燃料可行性交给真实引擎与评分处理（BVP 名义耗燃偏保守，且提前交会会少烧）
        const voyage = simulateDualNozzle({
          id: 0, order, plan: sol.plan, cargoIds, time, fuel,
          step: DEFAULT_PREVIEW_STEP,
        });
        candidates.push({ plan: sol.plan, voyage, score: scoreVoyage(voyage, order, time) });
      }
    }
  }

  if (candidates.length === 0) return fallbackPlan(order, time, mass);

  candidates.sort((a, b) => b.score - a.score);
  return refineControls(candidates[0].plan, order, time, fuel, cargoIds) ?? candidates[0].plan;
}

function scoreVoyage(voyage: Voyage, order: ActiveOrder, _time: number): number {
  const dock = voyage.events.find(e => e.kind === 'dock');
  let minMargin = Infinity;
  for (const frame of voyage.frames) minMargin = Math.min(minMargin, dockMargin(frame, order.target));

  let score = -minMargin * 60;
  if (dock) {
    score += 1200;
    const slack = order.deadline - dock.time;
    score += slack >= 0 ? 600 + slack * 3 : -500 - (-slack) * 12;
  }
  score += voyage.frames.at(-1)!.fuel * 0.15;
  for (const report of voyage.nozzleReports ?? []) {
    if (report.stop?.cause === 'fuel' || report.stop?.cause === 'thermal') score -= 350;
    score -= Math.max(0, report.peakTemperature - 52) * 6;
  }
  return score;
}

function refineControls(
  seed: FlightPlan,
  order: ActiveOrder,
  time: number,
  fuel: number,
  cargoIds: readonly string[],
): FlightPlan | null {
  let plan = seed;
  let bestScore = scoreVoyage(
    simulateDualNozzle({ id: 0, order, plan, cargoIds, time, fuel, step: 1 }),
    order, time,
  );
  const angleDeltas = [8, 3];
  const thrustDeltas = [1.2, 0.4];
  for (let round = 0; round < 2; round++) {
    for (const ni of [0, 1] as const) {
      for (const kind of ['angle', 'thrust'] as const) {
        const delta = kind === 'angle' ? angleDeltas[round] : thrustDeltas[round];
        for (const dir of [-1, 1]) {
          const nozzle = plan.nozzles![ni];
          const next = { ...nozzle };
          if (kind === 'angle') next.angleDeg = ((nozzle.angleDeg + dir * delta) % 360 + 360) % 360;
          else next.thrust = Math.min(28, Math.max(0, nozzle.thrust + dir * delta));
          const candidate: FlightPlan = { ...plan, nozzles: plan.nozzles!.map((n, i) => i === ni ? next : n) };
          const score = scoreVoyage(
            simulateDualNozzle({ id: 0, order, plan: candidate, cargoIds, time, fuel, step: 1 }),
            order, time,
          );
          if (score > bestScore + 1e-6) { bestScore = score; plan = candidate; }
        }
      }
    }
  }
  return plan;
}

function fallbackPlan(order: ActiveOrder, time: number, mass: number): FlightPlan {
  const T = Math.max(18, Math.min(34, order.deadline - time - 2));
  const wait = Math.min(4, Math.max(0, order.deadline - time - T));
  const sol = solveGuided(order, time, mass, {
    wait, coast: T,
    windows: [{ start: 0, end: 8 }, { start: T - 8, end: T }],
    heatCapacity: [110, 140],
  });
  if (sol) return { ...sol.plan, step: DEFAULT_PREVIEW_STEP };
  return {
    wait: 4, coast: 34, correction: { x: 0, y: 0 }, guidedBrake: true, step: DEFAULT_PREVIEW_STEP,
    nozzles: [
      { id: 'A', name: '一号喷口', angleDeg: 0, thrust: 10, start: 0, end: 14, heatCapacity: 110 },
      { id: 'B', name: '二号喷口', angleDeg: 180, thrust: 10, start: 20, end: 34, heatCapacity: 140 },
    ],
  };
}
