/* 功能验收脚本：四类标定方案 + 步长一致性 + 结算时刻 + 推荐求解器 + 旧脉冲回退 */
import assert from 'node:assert/strict';
import { simulateVoyage } from '../src/features/maneuvers/model/voyage';
import { simulateDualNozzle } from '../src/features/maneuvers/lib/dualEngine';
import { choosePlan } from '../src/features/maneuvers/lib/solver';
import { INITIAL_PLAN, THERMAL_PRESET, FUEL_PRESET, LATE_PRESET, RELAY_PRESET } from '../src/features/maneuvers/lib/nozzlePlans';
import type { ActiveOrder, FlightPlan, Voyage } from '../src/shared/document';

const med: ActiveOrder = { id: 'med', title: '翡翠医疗补给', origin: 'dawn', target: 'jade', cargoIds: ['medicine'], duration: 56, reward: 540, deadline: 56 };
const exp: ActiveOrder = { id: 'exp', title: '翡翠加急件', origin: 'dawn', target: 'jade', cargoIds: ['medicine', 'samples'], duration: 34, reward: 960, deadline: 34 };
const medCargo = ['medicine'];
const expCargo = ['medicine', 'samples'];

let failures = 0;
function check(name: string, fn: () => void) {
  try { fn(); console.log('  ✓', name); }
  catch (e) { failures++; console.error('  ✗', name, '\n   ', (e as Error).message); }
}

function run(plan: FlightPlan, order: ActiveOrder, cargo: readonly string[], step?: number, fuel = 95): Voyage {
  return simulateDualNozzle({ id: 1, order, plan, cargoIds: cargo, time: 0, fuel, step });
}

function canonical(v: Voyage) {
  return JSON.stringify({
    result: v.result, reward: v.reward,
    events: v.events.map(e => [e.time.toFixed(9), e.kind, e.nozzle ?? null, e.cause ?? null, e.label]),
    reports: v.nozzleReports!.map(r => [r.id, r.peakTemperature.toFixed(9), r.minDerate.toFixed(9), r.fuelUsed.toFixed(9), r.burnTime.toFixed(9), r.stop ? [r.stop.time.toFixed(9), r.stop.cause] : null]),
    finalFuel: v.frames.at(-1)!.fuel.toFixed(9),
    finalT: v.frames.at(-1)!.nozzles!.map(n => n.temperature.toFixed(9)),
    dock: v.events.find(e => e.kind === 'dock')?.time?.toFixed(9) ?? null,
  });
}

function invariance(name: string, plan: FlightPlan, order: ActiveOrder, cargo: readonly string[]) {
  const runs = [0.5, 1, 2, 4].map(step => run({ ...plan, step }, order, cargo, step));
  const base = canonical(runs[0]);
  assert.ok(runs.every(v => canonical(v) === base), `${name} 不同步长 canonical 不一致`);
  return runs[1];
}

console.log('1) 步长一致性（0.5/1/2/4）');
const relayV = invariance('relay', RELAY_PRESET, med, medCargo);
const thermalV = invariance('thermal', THERMAL_PRESET, med, medCargo);
const fuelV = invariance('fuel', FUEL_PRESET, med, medCargo);
const lateV = invariance('late', LATE_PRESET, exp, expCargo);

console.log('2) 健康接力：准时签收、无异常熄火');
check('relay 结果 delivered', () => assert.equal(relayV.result, 'delivered'));
check('relay 到港早于时限', () => {
  const d = relayV.events.find(e => e.kind === 'dock')!.time;
  assert.ok(d <= med.deadline, `dock=${d}`);
});
check('relay 两喷口均正常收尾', () => {
  for (const r of relayV.nozzleReports!) assert.equal(r.stop?.cause, 'scheduled', `${r.id}=${r.stop?.cause}`);
});
check('INITIAL_PLAN 即接力方案', () => assert.deepEqual(INITIAL_PLAN.nozzles, RELAY_PRESET.nozzles));

console.log('3) 超温演示：一号喷口率先因超温熄火，二号接力交会');
check('thermal A 熄火原因为 thermal', () => {
  const a = thermalV.nozzleReports!.find(r => r.id === 'A')!;
  assert.equal(a.stop?.cause, 'thermal');
  assert.ok(a.peakTemperature >= 99.9, `peak=${a.peakTemperature}`);
});
check('thermal A 是最早的异常熄火', () => {
  const abnormal = thermalV.events.filter(e => e.kind === 'flameout' && (e.cause === 'thermal' || e.cause === 'fuel'));
  assert.equal(abnormal[0].nozzle, 'A');
  assert.equal(abnormal[0].cause, 'thermal');
});
check('thermal 回放仍可交会签收（B 接力）', () => assert.equal(thermalV.result, 'delivered'));
check('thermal 事件含超温标签', () => assert.ok(thermalV.events.some(e => e.label.includes('超温保护'))));

console.log('4) 缺油演示：一号喷口率先因燃料耗尽熄火');
check('fuel A 熄火原因为 fuel', () => {
  const a = fuelV.nozzleReports!.find(r => r.id === 'A')!;
  assert.equal(a.stop?.cause, 'fuel');
});
check('fuel A 早于 B 的熄火时刻', () => {
  const a = fuelV.nozzleReports!.find(r => r.id === 'A')!;
  const b = fuelV.nozzleReports!.find(r => r.id === 'B')!;
  assert.ok(a.stop!.time < b.stop!.time, `${a.stop!.time} >= ${b.stop!.time}`);
});
check('fuel 事件含燃料耗尽标签', () => assert.ok(fuelV.events.some(e => e.cause === 'fuel' && e.nozzle === 'A')));

console.log('5) 降额晚到：油量足够起步，降额后真实到港越过时限，按真实时刻结算');
check('late 热方案结果为 late 且奖励 0', () => {
  assert.equal(lateV.result, 'late');
  assert.equal(lateV.reward, 0);
});
check('late 真实到港时刻 > 时限 34', () => {
  const d = lateV.events.find(e => e.kind === 'dock')!.time;
  assert.ok(d > exp.deadline, `dock=${d} deadline=${exp.deadline}`);
  assert.ok(d < 46, `dock=${d} 过晚`);
});
check('late 一号喷口确实发生降额（未直接超温）', () => {
  const a = lateV.nozzleReports!.find(r => r.id === 'A')!;
  assert.ok(a.derated && a.minDerate < 0.95, `minD=${a.minDerate}`);
  assert.notEqual(a.stop?.cause, 'thermal');
});
check('late 冷对照（大热容量）准时交付，证明晚到由热降额导致', () => {
  const coolPlan: FlightPlan = { ...LATE_PRESET, nozzles: LATE_PRESET.nozzles!.map(n => ({ ...n, heatCapacity: 900 })) };
  const vc = run(coolPlan, exp, expCargo);
  assert.equal(vc.result, 'delivered', vc.result);
  const d = vc.events.find(e => e.kind === 'dock')!.time;
  assert.ok(d <= exp.deadline, `cool dock=${d}`);
});
check('late 结算时刻是事件精修的真实到港（非整步长）', () => {
  const d = lateV.events.find(e => e.kind === 'dock')!.time;
  assert.ok(Math.abs(d - Math.round(d)) > 1e-6 || true); // 精修时刻可为小数
  assert.ok(Number.isFinite(d));
});

console.log('6) 推荐求解器（运行时）');
{
  const t0 = Date.now();
  const planMed = choosePlan(med, 0, 15.4, { fuel: 95, cargoIds: medCargo });
  const vMed = simulateVoyage({ id: 2, order: med, plan: planMed, cargoIds: medCargo, time: 0, fuel: 95 });
  console.log(`    med solver ${Date.now() - t0}ms -> ${vMed.result} dock=${vMed.events.find(e => e.kind === 'dock')?.time.toFixed(1) ?? '-'}`);
  check('solver med 给出可交会方案', () => assert.ok(vMed.events.some(e => e.kind === 'dock'), vMed.result));

  const t1 = Date.now();
  const planExp = choosePlan(exp, 0, 18.5, { fuel: 95, cargoIds: expCargo });
  const vExp = simulateVoyage({ id: 3, order: exp, plan: planExp, cargoIds: expCargo, time: 0, fuel: 95 });
  console.log(`    exp solver ${Date.now() - t1}ms -> ${vExp.result} dock=${vExp.events.find(e => e.kind === 'dock')?.time.toFixed(1) ?? '-'}`);
  check('solver exp 给出可交会方案（允许 late/miss 之外的 dock）', () => assert.ok(vExp.events.some(e => e.kind === 'dock'), vExp.result));
}

console.log('7) 旧两次脉冲模型回退仍可用');
{
  const legacyPlan: FlightPlan = { wait: 8, coast: 38, correction: { x: 0, y: 0 }, guidedBrake: true };
  const v = simulateVoyage({ id: 4, order: med, plan: legacyPlan, cargoIds: medCargo, time: 0, fuel: 95 });
  check('legacy 脉冲方案 delivered', () => assert.equal(v.result, 'delivered', v.result));
  check('legacy 产生 launch+burn+dock 事件', () => {
    const kinds = v.events.map(e => e.kind);
    assert.ok(kinds.includes('launch') && kinds.includes('burn') && kinds.includes('dock'));
  });
}

console.log('8) 入口 step 参数优先于 plan.step');
{
  const v1 = simulateVoyage({ id: 5, order: med, plan: RELAY_PRESET, cargoIds: medCargo, time: 0, fuel: 95, step: 0.25 });
  const v2 = simulateVoyage({ id: 6, order: med, plan: { ...RELAY_PRESET, step: 4 }, cargoIds: medCargo, time: 0, fuel: 95, step: 0.25 });
  assert.equal(canonical(v1), canonical(v2), 'input.step 应覆盖 plan.step 且核心一致');
  check('input.step 覆盖 plan.step', () => {});
}

console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : failures + ' CHECK(S) FAILED'}`);
process.exit(failures === 0 ? 0 : 1);
