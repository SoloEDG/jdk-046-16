import type { Vec } from './geometry';

export type PortId = 'dawn' | 'jade' | 'ember';

export interface Contract {
  id: string;
  title: string;
  origin: PortId;
  target: PortId;
  cargoIds: readonly string[];
  duration: number;
  reward: number;
}

export interface ActiveOrder extends Contract {
  deadline: number;
}

/** 双喷口编号：A = 一号喷口（转移接力），B = 二号喷口（制动/补推）。 */
export type NozzleId = 'A' | 'B';

/** 喷口收尾原因：scheduled = 点火区间正常结束；fuel = 燃料耗尽；thermal = 超温保护。 */
export type FlameoutCause = 'scheduled' | 'fuel' | 'thermal';

/** 一次喷口熄火记录 */
export interface NozzleStop {
  time: number;
  cause: FlameoutCause;
}

/**
 * 单个喷口的玩家程序。
 * start/end 为相对起航时刻（mission clock 的 t0 = time + wait）的偏移，单位与星系时钟一致。
 * angleDeg 为世界坐标方向角：0° 指向 +X（星图右侧），顺时针为正（与 Canvas 坐标一致）。
 */
export interface NozzleProgram {
  id: NozzleId;
  name: string;
  angleDeg: number;
  /** 目标推力（推力单位，0..MAX_THRUST）；实际推力会随温度降额、随燃料归零。 */
  thrust: number;
  /** 点火区间起点（相对起航偏移） */
  start: number;
  /** 点火区间终点（相对起航偏移） */
  end: number;
  /** 热容量：越大则同样发热下温升越慢 */
  heatCapacity: number;
}

export interface FlightPlan {
  /** 等待发射时长（接单时钟 → 起航参考时刻 t0） */
  wait: number;
  /** 计划交会时长（相对 t0），用于推荐几何与航程时间窗 */
  coast: number;
  correction: Vec;
  guidedBrake: boolean;
  /** 双喷口程序；存在且非空时走持续点火引擎，否则回退旧两次脉冲模型 */
  nozzles?: readonly NozzleProgram[];
  /** 预演推进/采样步长；只决定帧密度，不影响核心结算（核心使用固定微步与事件精修） */
  step?: number;
}

export interface Burn {
  time: number;
  delta: Vec;
  label: string;
}

/** 某一帧上单个喷口的遥测 */
export interface NozzleTelemetry {
  id: NozzleId;
  /** 该时刻实际推力（已降额/熄火后为 0） */
  thrust: number;
  /** 玩家设定的目标推力 */
  targetThrust: number;
  /** 喷口温度 */
  temperature: number;
  /** 当前降额系数 0..1 */
  derate: number;
  /** 是否正在燃烧 */
  firing: boolean;
  /** 本窗口最终收尾原因（未收尾为 null） */
  flameoutCause: FlameoutCause | null;
  /** 提前/正常熄火时刻（绝对任务时钟） */
  flameoutTime: number | null;
  /** 该喷口累计消耗燃料 */
  fuelUsed: number;
  /** 累计点火时长 */
  burnTime: number;
}

export interface FlightFrame {
  time: number;
  position: Vec;
  velocity: Vec;
  fuel: number;
  mass: number;
  /** 双喷口遥测（新引擎航程携带） */
  nozzles?: readonly NozzleTelemetry[];
}

export type FlightEventKind = 'launch' | 'ignite' | 'derate' | 'flameout' | 'burn' | 'dock' | 'miss';

export interface FlightEvent {
  time: number;
  kind: FlightEventKind;
  label: string;
  /** 关联喷口（双喷口事件） */
  nozzle?: NozzleId;
  /** 熄火原因（kind === 'flameout'） */
  cause?: FlameoutCause;
}

export type FlightResult = 'delivered' | 'late' | 'missed' | 'outOfFuel' | 'incomplete';

/** 单个喷口在整段航程中的结算报告，供回放与机动界面判定率先熄火原因 */
export interface NozzleReport {
  id: NozzleId;
  name: string;
  program: NozzleProgram;
  /** 点火窗口的绝对时刻 */
  windowStart: number;
  windowEnd: number;
  /** 峰值温度 */
  peakTemperature: number;
  /** 最低降额系数 */
  minDerate: number;
  /** 累计燃料消耗 */
  fuelUsed: number;
  /** 累计燃烧时长 */
  burnTime: number;
  /** 实际收尾（熄火）信息；scheduled 表示区间结束正常收尾 */
  stop: NozzleStop | null;
  /** 是否发生过超温降额 */
  derated: boolean;
}

export interface Voyage {
  id: number;
  origin: PortId;
  order: ActiveOrder;
  frames: readonly FlightFrame[];
  events: readonly FlightEvent[];
  result: FlightResult;
  reward: number;
  /** 双喷口结算报告（新引擎航程携带） */
  nozzleReports?: readonly NozzleReport[];
}

export interface Ship {
  port: PortId;
  fuel: number;
}
