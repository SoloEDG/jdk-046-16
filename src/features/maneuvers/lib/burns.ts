import type { ActiveOrder, Burn, FlightPlan } from '../../../shared/document';
import { add, length, scale, sub } from '../../../shared/geometry';
import { portState } from '../../orbits';

/** 旧两次脉冲模型：转移点火 + 可选交会制动（双喷口引擎不可用时的兼容回退） */
export function makeBurns(order: ActiveOrder, plan: FlightPlan, time: number): Burn[] {
  const launch = time + plan.wait;
  const approach = launch + plan.coast;
  const source = portState(order.origin, launch);
  const target = portState(order.target, approach);
  const transfer = add(scale(sub(target.position, source.position), 1 / plan.coast), plan.correction);
  const initial = { time: launch, delta: sub(transfer, source.velocity), label: '转移点火' };
  if (!plan.guidedBrake) return [initial];
  return [initial, { time: approach, delta: sub(target.velocity, transfer), label: '交会制动' }];
}

export const fuelFor = (burn: Burn, mass: number) => length(burn.delta) * mass * .29;
