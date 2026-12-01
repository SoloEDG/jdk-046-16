import type { NozzleId, NozzleProgram } from '../../../shared/document';

export const FUEL_CAPACITY = 95;
/** 旧两次脉冲模型的默认步长（兼容保留） */
export const STEP = 2;
/** 双喷口核心积分的固定微步：与预演步长无关，保证不同步长下结算一致 */
export const INTEGRATION_STEP = 0.2;
/** 默认预演采样步长（可在界面切换 0.5 / 1 / 2 / 4） */
export const DEFAULT_PREVIEW_STEP = 1;
export const PREVIEW_STEPS = [0.5, 1, 2, 4] as const;

/** 航程在计划交会时刻之后保留的收尾时间 */
export const ARRIVAL_TAIL = 14;

/* ---------------- 双喷口持续点火模型 ---------------- */

/** 目标推力上限（推力单位）；短窗口高推力可逼近旧两次脉冲，长窗口低推力体现持续点火 */
export const MAX_THRUST = 28;
/** 每单位实际推力、每单位时间消耗的燃料（与旧冲量系数 |Δv|·m·0.29 自洽） */
export const FUEL_FLOW = 0.29;

/** 喷嘴环境/初始温度 */
export const TEMP_AMBIENT = 18;
/** 温度超过该值开始线性降额 */
export const TEMP_DERATE_START = 60;
/** 温度达到该值触发超温保护、提前熄火 */
export const TEMP_LIMIT = 100;
/** 降额下限（温度到 TEMP_LIMIT 前的最低实际推力比例；保持足够发热使超温保护可触发） */
export const DERATE_FLOOR = 0.5;

/** 发热系数：dT/dt 中 推力 × HEAT_GAIN / 热容量 */
export const HEAT_GAIN = 24;
/** 牛顿冷却系数：dT/dt 中 -COOL_GAIN·(T - 环境) / 热容量 */
export const COOL_GAIN = 1;

/** 各喷口默认热容量（越大越耐烧） */
export const DEFAULT_HEAT_CAPACITY: Record<NozzleId, number> = { A: 82, B: 108 };

export const NOZZLE_META: Record<NozzleId, { name: string; role: string; color: string }> = {
  A: { name: '一号喷口', role: '转移推进', color: '#86d7ae' },
  B: { name: '二号喷口', role: '交会制动', color: '#8dc8e0' },
};

/** 降额系数：温度低于起降点为 1，到超温线线性降到 DERATE_FLOOR，到线即 0（触发保护） */
export function derateFactor(temperature: number): number {
  if (temperature <= TEMP_DERATE_START) return 1;
  if (temperature >= TEMP_LIMIT) return 0;
  const k = (temperature - TEMP_DERATE_START) / (TEMP_LIMIT - TEMP_DERATE_START);
  return 1 - (1 - DERATE_FLOOR) * k;
}

export function makeNozzle(id: NozzleId, patch: Partial<NozzleProgram> = {}): NozzleProgram {
  return {
    id,
    name: NOZZLE_META[id].name,
    angleDeg: 0,
    thrust: id === 'A' ? 4 : 3.4,
    start: id === 'A' ? 0 : 12,
    end: id === 'A' ? 24 : 38,
    heatCapacity: DEFAULT_HEAT_CAPACITY[id],
    ...patch,
  };
}
