import type { ActiveOrder, FlightPlan, NozzleProgram } from '../../../shared/document';
import { portState } from '../../orbits/lib/ephemeris';
import { MAX_THRUST, makeNozzle } from '../model/constants';

export interface WindowSpec {
  /** 相对起航 t0 的点火区间 [start, end]（时间单位与星系时钟一致） */
  start: number;
  end: number;
}

export interface GuidedSpec {
  wait: number;
  /** 计划交会时刻相对 t0 的偏移（BVP 终点 T） */
  coast: number;
  windows: [WindowSpec, WindowSpec];
  heatCapacity: [number, number];
  /** 推力余量系数：求解推力 × 该系数（>1 留出抗降额余量） */
  thrustMargin?: number;
  step?: number;
}

export interface SolvedNozzle {
  angleDeg: number;
  thrust: number;
  /** 该喷口所需加速度向量（供调试/校验） */
  accel: { x: number; y: number };
  feasible: boolean;
}

export interface GuidedSolution {
  plan: FlightPlan;
  nozzles: [SolvedNozzle, SolvedNozzle];
  /** 名义（无降额）到港时刻 */
  arrivalTime: number;
}

const normAngle = (deg: number) => ((deg % 360) + 360) % 360;

/**
 * 有限时长持续燃烧的边界值解。
 *
 * 设 t0 = time + wait，终点 ta = t0 + coast（目标港在 ta 的星历状态）。
 * 每个喷口在其窗口内提供恒定加速度 a_i = (T_i/m)·dir_i。对终点 T=coast：
 *   v(T) = v0 + Σ a_i·d_i
 *   p(T) = p0 + v0·T + Σ a_i·W_i
 * 其中 d_i = 窗口时长，W_i = ∫窗口 (T-τ)dτ = d_i·(T - 窗口中点)。
 * 两个矢量方程（4 标量）恰好解出两个喷口的加速度矢量，再换算为方向角与目标推力。
 * 该解在无热降额时让飞船在 ta 精确抵达目标港位置与速度（可交会）。
 */
export function solveGuided(order: ActiveOrder, time: number, mass: number, spec: GuidedSpec): GuidedSolution | null {
  const { wait, coast: T, windows } = spec;
  if (!(T > 0)) return null;
  const t0 = time + wait;
  const source = portState(order.origin, t0);
  const target = portState(order.target, t0 + T);

  const d = windows.map(w => Math.max(0, w.end - w.start));
  const W = windows.map(w => {
    const dur = w.end - w.start;
    return dur * (T - (w.start + w.end) / 2);
  });
  if (d[0] <= 0 || d[1] <= 0) return null;

  const dp = {
    x: target.position.x - source.position.x - source.velocity.x * T,
    y: target.position.y - source.position.y - source.velocity.y * T,
  };
  const dv = {
    x: target.velocity.x - source.velocity.x,
    y: target.velocity.y - source.velocity.y,
  };

  // 逐坐标解 2×2 线性方程组：W_A·aA + W_B·aB = dp；d_A·aA + d_B·aB = dv
  const det = W[0] * d[1] - W[1] * d[0];
  if (Math.abs(det) < 1e-6) return null;

  const accel: [{ x: number; y: number }, { x: number; y: number }] = [
    {
      x: (dp.x * d[1] - W[1] * dv.x) / det,
      y: (dp.y * d[1] - W[1] * dv.y) / det,
    },
    {
      x: (W[0] * dv.x - d[0] * dp.x) / det,
      y: (W[0] * dv.y - d[0] * dp.y) / det,
    },
  ];

  const margin = spec.thrustMargin ?? 1;
  const solved = accel.map((a): SolvedNozzle => {
    const magnitude = Math.hypot(a.x, a.y);
    const thrust = magnitude * mass * margin;
    return {
      angleDeg: normAngle((Math.atan2(a.y, a.x) * 180) / Math.PI),
      thrust: Math.min(MAX_THRUST, thrust),
      accel: a,
      feasible: thrust <= MAX_THRUST + 1e-6 && thrust > 0.05,
    };
  }) as [SolvedNozzle, SolvedNozzle];

  if (!solved[0].feasible || !solved[1].feasible) return null;

  const programs: [NozzleProgram, NozzleProgram] = [
    makeNozzle('A', {
      angleDeg: solved[0].angleDeg,
      thrust: round1(solved[0].thrust),
      start: round1(windows[0].start),
      end: round1(windows[0].end),
      heatCapacity: spec.heatCapacity[0],
    }),
    makeNozzle('B', {
      angleDeg: solved[1].angleDeg,
      thrust: round1(solved[1].thrust),
      start: round1(windows[1].start),
      end: round1(windows[1].end),
      heatCapacity: spec.heatCapacity[1],
    }),
  ];

  const plan: FlightPlan = {
    wait,
    coast: T,
    correction: { x: 0, y: 0 },
    guidedBrake: true,
    nozzles: programs,
    step: spec.step ?? 1,
  };

  return { plan, nozzles: solved, arrivalTime: t0 + T };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** 生成一组错峰接力窗口模板：A 先烧（转移），B 后起并与 A 短暂重叠形成推力衔接 */
export function relayWindows(coast: number, overlap = true): [WindowSpec, WindowSpec] {
  const aEnd = coast * 0.66;
  const bStart = overlap ? coast * 0.52 : coast * 0.72;
  return [
    { start: 0, end: round1(aEnd) },
    { start: round1(bStart), end: round1(coast) },
  ];
}
