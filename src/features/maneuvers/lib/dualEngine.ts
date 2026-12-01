import type {
  ActiveOrder, FlightEvent, FlightFrame, FlightResult, FlightPlan,
  NozzleId, NozzleProgram, NozzleReport, NozzleStop, NozzleTelemetry, Voyage,
} from '../../../shared/document';
import { vec } from '../../../shared/geometry';
import { shipMass } from '../../cargo/lib/manifest';
import { portState } from '../../orbits/lib/ephemeris';
import { settleDock } from '../../orders/model/settlement';
import { canDock, dockMargin } from '../lib/capture';
import {
  ARRIVAL_TAIL, DEFAULT_PREVIEW_STEP, FUEL_FLOW, HEAT_GAIN,
  COOL_GAIN, INTEGRATION_STEP, MAX_THRUST, TEMP_AMBIENT, TEMP_LIMIT,
  derateFactor, makeNozzle,
} from '../model/constants';

const EPS = 1e-7;
const ROOT_ITERS = 48;

export interface DualSimInput {
  id: number;
  order: ActiveOrder;
  plan: FlightPlan;
  cargoIds: readonly string[];
  time: number;
  fuel: number;
  /** 预演步长；仅控制返回帧的采样密度，不影响核心结算 */
  step?: number;
}

/** 核心状态：位置/速度 + 各喷口累计耗燃 + 各喷口温度（燃料由初始油量减去累计消耗得到） */
interface Core {
  x: number; y: number;
  vx: number; vy: number;
  used: [number, number];
  theta: [number, number];
}

interface Deriv {
  dx: number; dy: number; dvx: number; dvy: number;
  du: [number, number]; dth: [number, number];
}

interface Runtime {
  p: NozzleProgram;
  burnTime: number;
  terminal: NozzleStop | null;
  peakTemp: number;
  minDerate: number;
  derateEventSent: boolean;
  fired: boolean;
}

interface SchedulePoint {
  time: number;
  kind: 'launch' | 'start' | 'end';
  index: number;
}

const NOZZLE_IDS: readonly NozzleId[] = ['A', 'B'];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const normalizeAngle = (deg: number) => ((deg % 360) + 360) % 360;

function normalizePrograms(plan: FlightPlan): NozzleProgram[] {
  return NOZZLE_IDS.map((id, i) => {
    const found = plan.nozzles?.find(item => item.id === id);
    const fallback = makeNozzle(id);
    if (!found) return fallback;
    // 夹紧到物理/界面范围，保证任何外部调用都不会产生奇异参数
    const merged: NozzleProgram = {
      ...fallback,
      ...found,
      id,
      name: found.name || fallback.name,
      angleDeg: normalizeAngle(found.angleDeg ?? 0),
      thrust: clamp(found.thrust ?? fallback.thrust, 0, MAX_THRUST),
      start: clamp(found.start ?? fallback.start, 0, 140),
      end: clamp(found.end ?? fallback.end, 0.5, 160),
      heatCapacity: clamp(found.heatCapacity ?? fallback.heatCapacity, 20, 200),
    };
    return merged.end <= merged.start
      ? { ...merged, end: merged.start + Math.max(0.5, i === 0 ? 6 : 4) }
      : merged;
  });
}

function fuelOf(s: Core, initialFuel: number) {
  return Math.max(0, initialFuel - s.used[0] - s.used[1]);
}

function derivatives(s: Core, active: readonly boolean[], programs: readonly NozzleProgram[], mass: number): Deriv {
  const dirs = programs.map(p => {
    const rad = (p.angleDeg * Math.PI) / 180;
    return { x: Math.cos(rad), y: Math.sin(rad) };
  });
  const d: Deriv = {
    dx: s.vx, dy: s.vy, dvx: 0, dvy: 0,
    du: [0, 0], dth: [0, 0],
  };
  for (let i = 0; i < 2; i++) {
    const p = programs[i];
    const theta = s.theta[i];
    // 任何时候都有牛顿冷却
    d.dth[i] = (-COOL_GAIN * (theta - TEMP_AMBIENT)) / p.heatCapacity;
    if (!active[i]) continue;
    const derate = derateFactor(theta);
    const thrust = p.thrust * derate;
    if (thrust <= 0) continue;
    d.dvx += (dirs[i].x * thrust) / mass;
    d.dvy += (dirs[i].y * thrust) / mass;
    d.du[i] += thrust * FUEL_FLOW;
    d.dth[i] += (HEAT_GAIN * thrust) / p.heatCapacity;
  }
  return d;
}

function shift(s: Core, k: Deriv, scale: number): Core {
  return {
    x: s.x + k.dx * scale, y: s.y + k.dy * scale,
    vx: s.vx + k.dvx * scale, vy: s.vy + k.dvy * scale,
    used: [s.used[0] + k.du[0] * scale, s.used[1] + k.du[1] * scale],
    theta: [s.theta[0] + k.dth[0] * scale, s.theta[1] + k.dth[1] * scale],
  };
}

function advance(s: Core, h: number, active: readonly boolean[], programs: readonly NozzleProgram[], mass: number): Core {
  const k1 = derivatives(s, active, programs, mass);
  const k2 = derivatives(shift(s, k1, h / 2), active, programs, mass);
  const k3 = derivatives(shift(s, k2, h / 2), active, programs, mass);
  const k4 = derivatives(shift(s, k3, h), active, programs, mass);
  return {
    x: s.x + (h / 6) * (k1.dx + 2 * k2.dx + 2 * k3.dx + k4.dx),
    y: s.y + (h / 6) * (k1.dy + 2 * k2.dy + 2 * k3.dy + k4.dy),
    vx: s.vx + (h / 6) * (k1.dvx + 2 * k2.dvx + 2 * k3.dvx + k4.dvx),
    vy: s.vy + (h / 6) * (k1.dvy + 2 * k2.dvy + 2 * k3.dvy + k4.dvy),
    used: [
      s.used[0] + (h / 6) * (k1.du[0] + 2 * k2.du[0] + 2 * k3.du[0] + k4.du[0]),
      s.used[1] + (h / 6) * (k1.du[1] + 2 * k2.du[1] + 2 * k3.du[1] + k4.du[1]),
    ],
    theta: [
      s.theta[0] + (h / 6) * (k1.dth[0] + 2 * k2.dth[0] + 2 * k3.dth[0] + k4.dth[0]),
      s.theta[1] + (h / 6) * (k1.dth[1] + 2 * k2.dth[1] + 2 * k3.dth[1] + k4.dth[1]),
    ],
  };
}

function frameFromCore(time: number, s: Core, fuel: number, mass: number, telemetry?: readonly NozzleTelemetry[]): FlightFrame {
  return {
    time,
    position: vec(s.x, s.y),
    velocity: vec(s.vx, s.vy),
    fuel,
    mass,
    ...(telemetry ? { nozzles: telemetry } : {}),
  };
}

/**
 * 双喷口持续点火航程仿真。
 *
 * 确定性保证：物理核心始终以固定微步 INTEGRATION_STEP 推进，阈值穿越用二分精修到事件时刻；
 * 入参 step 只决定 frames 的采样密度。因此用不同 step 重算时，事件时刻、熄火原因、
 * 油量/温度终值、到港时刻与交会结算完全一致。
 */
export function simulateDualNozzle(input: DualSimInput): Voyage {
  const { id, order, plan, cargoIds, time: startTime, fuel: initialFuel } = input;
  const step = Number.isFinite(input.step) && (input.step ?? 0) > 0
    ? input.step!
    : Number.isFinite(plan.step) && (plan.step ?? 0) > 0 ? plan.step! : DEFAULT_PREVIEW_STEP;

  const programs = normalizePrograms(plan);
  const mass = shipMass(cargoIds);

  const t0 = startTime + Math.max(0, plan.wait || 0);
  const maxWindowEnd = Math.max(plan.coast || 0, ...programs.map(p => p.end));
  const limit = t0 + maxWindowEnd + ARRIVAL_TAIL;

  const rts: Runtime[] = programs.map(p => ({
    p, burnTime: 0, terminal: null, peakTemp: TEMP_AMBIENT, minDerate: 1,
    derateEventSent: false, fired: false,
  }));

  const points: SchedulePoint[] = [{ time: t0, kind: 'launch', index: -1 }];
  programs.forEach((p, i) => {
    points.push({ time: t0 + p.start, kind: 'start', index: i });
    points.push({ time: t0 + p.end, kind: 'end', index: i });
  });
  points.sort((a, b) => a.time - b.time || (a.kind === 'launch' ? -1 : 0));

  const originState = portState(order.origin, startTime);
  let s: Core = {
    x: originState.position.x, y: originState.position.y,
    vx: originState.velocity.x, vy: originState.velocity.y,
    used: [0, 0], theta: [TEMP_AMBIENT, TEMP_AMBIENT],
  };

  const events: FlightEvent[] = [];
  const frames: FlightFrame[] = [];
  const lastEmit = { t: startTime };

  const telemetryAt = (t: number, core: Core): NozzleTelemetry[] => rts.map((rt, i) => {
    const theta = core.theta[i];
    const absStart = t0 + rt.p.start;
    const absEnd = t0 + rt.p.end;
    const scheduled = t >= absStart - EPS && t < absEnd - EPS;
    const firing = !rt.terminal && scheduled && rt.p.thrust > 0;
    const derate = derateFactor(theta);
    return {
      id: rt.p.id,
      thrust: firing ? rt.p.thrust * derate : 0,
      targetThrust: rt.p.thrust,
      temperature: theta,
      derate: firing ? derate : 1,
      firing,
      flameoutCause: rt.terminal?.cause ?? null,
      flameoutTime: rt.terminal?.time ?? null,
      fuelUsed: core.used[i],
      burnTime: rt.burnTime,
    };
  });

  const recordFrame = (t: number, core: Core, force: boolean) => {
    if (!force && t - lastEmit.t < step - EPS) return;
    frames.push(frameFromCore(t, core, fuelOf(core, initialFuel), mass, telemetryAt(t, core)));
    lastEmit.t = t;
  };

  frames.push(frameFromCore(startTime, s, initialFuel, mass, telemetryAt(startTime, s)));

  const buildReports = (endTime: number): NozzleReport[] => rts.map((rt, i) => ({
    id: rt.p.id,
    name: rt.p.name,
    program: rt.p,
    windowStart: t0 + rt.p.start,
    windowEnd: t0 + rt.p.end,
    peakTemperature: rt.peakTemp,
    minDerate: rt.minDerate,
    fuelUsed: s.used[i],
    burnTime: rt.burnTime,
    stop: rt.terminal ?? { time: endTime, cause: 'scheduled' as const },
    derated: rt.minDerate < 1 - 1e-6,
  }));

  const finishDock = (dockTime: number, dockCore: Core): Voyage => {
    s = dockCore;
    frames.push(frameFromCore(dockTime, s, fuelOf(s, initialFuel), mass, telemetryAt(dockTime, s)));
    const { result, reward } = settleDock(order, cargoIds, dockTime);
    const label = result === 'delivered' ? '交会 · 已卸货'
      : result === 'late' ? '交会 · 逾期到港' : '交会 · 货件不齐';
    events.push({ time: dockTime, kind: 'dock', label });
    return {
      id, origin: order.origin, order, frames, events, result, reward,
      nozzleReports: buildReports(dockTime),
    };
  };

  const canFireAt = (rt: Runtime, t: number) => {
    if (rt.terminal || rt.p.thrust <= 0) return false;
    return t >= t0 + rt.p.start - EPS && t < t0 + rt.p.end - EPS;
  };

  /** 在 [0,1] 比例区间内二分查找穿越根；pred 在端点异号 */
  const bisectRoot = (pred: (tau: number) => number, endSignPositive: boolean): number => {
    let lo = 0, hi = 1;
    for (let k = 0; k < ROOT_ITERS; k++) {
      const mid = (lo + hi) / 2;
      const v = pred(mid);
      const crossed = endSignPositive ? v >= 0 : v <= 0;
      if (crossed) hi = mid;
      else lo = mid;
    }
    return (lo + hi) / 2;
  };

  const syncPeaks = (t: number) => {
    rts.forEach((rt, i) => {
      rt.peakTemp = Math.max(rt.peakTemp, s.theta[i]);
      if (!canFireAt(rt, t)) return;
      const derate = derateFactor(s.theta[i]);
      rt.minDerate = Math.min(rt.minDerate, derate);
      if (derate > 0 && derate <= 0.97 && !rt.derateEventSent) {
        rt.derateEventSent = true;
        events.push({
          time: t, kind: 'derate', nozzle: rt.p.id,
          label: `${rt.p.name} 温度偏高 · 推力降额至 ${Math.round(derate * 100)}%`,
        });
      }
    });
  };

  const applyPoint = (pt: SchedulePoint) => {
    if (pt.kind === 'launch') {
      events.push({ time: pt.time, kind: 'launch', label: '起航 · 双喷口持续点火程序启动' });
      return;
    }
    const i = pt.index;
    const rt = rts[i];
    const p = programs[i];
    if (pt.kind === 'start') {
      if (p.thrust <= 0) return;
      if (fuelOf(s, initialFuel) <= EPS) {
        rt.terminal = { time: pt.time, cause: 'fuel' };
        events.push({
          time: pt.time, kind: 'flameout', nozzle: p.id, cause: 'fuel',
          label: `${p.name} 未能点火 · 燃料耗尽`,
        });
        return;
      }
      events.push({
        time: pt.time, kind: 'ignite', nozzle: p.id,
        label: `${p.name} 点火 · 目标推力 ${p.thrust.toFixed(1)}`,
      });
      return;
    }
    if (!rt.terminal) {
      rt.terminal = { time: pt.time, cause: 'scheduled' };
      if (rt.fired) {
        events.push({
          time: pt.time, kind: 'flameout', nozzle: p.id, cause: 'scheduled',
          label: `${p.name} 点火区间结束 · 正常收尾`,
        });
      }
    }
  };

  let t = startTime;
  let pointIndex = 0;
  let guard = 0;

  // 停泊/等待阶段（t < t0）：飞船随原点港沿轨道运动，与旧脉冲模型一致；
  // 到 t0 时把状态精确对齐到港口星历，保证玩家程序的方向/推力几何基准正确。
  if (t < t0 - EPS) {
    while (t < t0 - EPS && guard++ < 200000) {
      const h = Math.min(INTEGRATION_STEP, t0 - t);
      t += h;
      const docked = portState(order.origin, t);
      s = {
        ...s,
        x: docked.position.x, y: docked.position.y,
        vx: docked.velocity.x, vy: docked.velocity.y,
      };
      recordFrame(t, s, false);
    }
    t = t0;
    const atLaunch = portState(order.origin, t0);
    s = { ...s, x: atLaunch.position.x, y: atLaunch.position.y, vx: atLaunch.velocity.x, vy: atLaunch.velocity.y };
    recordFrame(t, s, true);
  }

  while (t < limit - EPS && guard++ < 200000) {
    const nextPoint = points[pointIndex];
    const boundary = Math.min(limit, nextPoint ? nextPoint.time : Infinity);
    const h = Math.min(INTEGRATION_STEP, boundary - t);

    if (h <= EPS) {
      while (pointIndex < points.length && points[pointIndex].time <= t + 1e-6) {
        applyPoint(points[pointIndex++]);
      }
      if (t >= limit - EPS) break;
      continue;
    }

    const active = rts.map(rt => canFireAt(rt, t));
    const s0 = s;
    const sEnd = advance(s0, h, active, programs, mass);
    const tEnd = t + h;

    interface Candidate { at: number; kind: 'dock' | 'fuel' | 'thermal'; index: number }
    const candidates: Candidate[] = [];
    const propagate = (tau: number) => advance(s0, h * tau, active, programs, mass);

    // 交会捕获穿越
    if (canDock(frameFromCore(tEnd, sEnd, fuelOf(sEnd, initialFuel), mass), order.target)) {
      const tau = bisectRoot(tau => dockMargin(
        frameFromCore(t + h * tau, propagate(tau), fuelOf(propagate(tau), initialFuel), mass),
        order.target,
      ) <= 0 ? -1 : 1, false);
      candidates.push({ at: t + h * tau, kind: 'dock', index: -1 });
    }

    // 燃料耗尽穿越
    if (fuelOf(sEnd, initialFuel) <= EPS && active.some(Boolean)) {
      const tau = bisectRoot(tau => fuelOf(propagate(tau), initialFuel) - EPS, true);
      candidates.push({ at: t + h * tau, kind: 'fuel', index: -1 });
    }

    // 超温穿越（逐喷口）
    for (let i = 0; i < 2; i++) {
      if (!active[i] || sEnd.theta[i] < TEMP_LIMIT - 1e-6) continue;
      const tau = bisectRoot(tau => propagate(tau).theta[i] - TEMP_LIMIT, true);
      candidates.push({ at: t + h * tau, kind: 'thermal', index: i });
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => a.at - b.at);
      const c = candidates[0];
      const tau = clamp((c.at - t) / h, 0, 1);
      const sCross = advance(s0, h * tau, active, programs, mass);
      const dtAdv = h * tau;

      if (c.kind === 'dock') return finishDock(c.at, sCross);

      // 推进到最早穿越时刻并记账
      t = c.at;
      s = sCross;
      for (let i = 0; i < 2; i++) if (active[i]) { rts[i].burnTime += dtAdv; rts[i].fired = true; }

      if (c.kind === 'fuel') {
        for (let i = 0; i < 2; i++) {
          if (!active[i]) continue;
          rts[i].terminal = { time: t, cause: 'fuel' };
          events.push({
            time: t, kind: 'flameout', nozzle: programs[i].id, cause: 'fuel',
            label: `${programs[i].name} 燃料耗尽 · 熄火`,
          });
        }
        syncPeaks(t);
        recordFrame(t, s, true);
        continue;
      }

      // thermal
      const i = c.index;
      s.theta[i] = TEMP_LIMIT;
      rts[i].terminal = { time: t, cause: 'thermal' };
      events.push({
        time: t, kind: 'flameout', nozzle: programs[i].id, cause: 'thermal',
        label: `${programs[i].name} 提前熄火 · 超温保护 ${TEMP_LIMIT.toFixed(0)}°`,
      });
      syncPeaks(t);
      recordFrame(t, s, true);
      continue;
    }

    // 无穿越：接受整个微步
    t = tEnd;
    s = sEnd;
    for (let i = 0; i < 2; i++) if (active[i]) { rts[i].burnTime += h; rts[i].fired = true; }
    syncPeaks(t);
    recordFrame(t, s, false);

    // 处理到达的调度点（起航 / 点火区间起止）
    while (pointIndex < points.length && points[pointIndex].time <= t + 1e-6) {
      applyPoint(points[pointIndex++]);
    }
  }

  // 到达航程时限：未交会，按真实末端状态结算
  t = limit;
  recordFrame(t, s, true);
  events.push({ time: limit, kind: 'miss', label: '错过交会 · 拖船返航' });
  return {
    id, origin: order.origin, order, frames, events,
    result: 'missed' as FlightResult, reward: 0,
    nozzleReports: buildReports(limit),
  };
}
