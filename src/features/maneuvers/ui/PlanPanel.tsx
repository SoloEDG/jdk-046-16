import { Rocket, SlidersHorizontal, WandSparkles, Gauge } from 'lucide-react';
import type { ActiveOrder, FlightPlan, NozzleId, NozzleProgram, Voyage } from '../../../shared/document';
import { round } from '../../../shared/geometry';
import { formatTime } from '../../../shared/time';
import { RESULT_LABEL } from '../../orders';
import { DEFAULT_PREVIEW_STEP, PREVIEW_STEPS } from '../model/constants';
import { PLAN_PRESETS, clonePlan } from '../lib/nozzlePlans';
import { RangeField } from './RangeField';
import { NozzleCard } from './NozzleCard';

interface Props {
  order: ActiveOrder | null;
  plan: FlightPlan;
  forecast: Voyage | null;
  locked: boolean;
  onPlan: (plan: FlightPlan) => void;
  onSuggest: () => void;
  onLaunch: () => void;
}

export function PlanPanel({ order, plan, forecast, locked, onPlan, onSuggest, onLaunch }: Props) {
  const first = forecast?.frames[0];
  const final = forecast?.frames.at(-1);
  const dock = forecast?.events.find(event => event.kind === 'dock');
  const cost = first && final ? first.fuel - final.fuel : 0;
  const step = plan.step ?? DEFAULT_PREVIEW_STEP;
  const dockTime = dock?.time ?? null;
  const onTime = dockTime !== null && order ? dockTime <= order.deadline : null;
  const firstFlameout = forecast?.events
    .filter(event => event.kind === 'flameout' && (event.cause === 'fuel' || event.cause === 'thermal'))
    .sort((a, b) => a.time - b.time)[0];

  const updateNozzle = (id: NozzleId, patch: Partial<NozzleProgram>) => {
    onPlan({
      ...plan,
      nozzles: plan.nozzles?.map(n => {
        if (n.id !== id) return n;
        const next = { ...n, ...patch };
        if (next.end <= next.start) next.end = Math.min(160, next.start + 4);
        return next;
      }),
    });
  };

  const reportFor = (id: NozzleId) => forecast?.nozzleReports?.find(report => report.id === id);
  const canLaunch = Boolean(order && forecast && !locked);

  return <section className="panel plan-panel">
    <div className="panel-head">
      <h2><SlidersHorizontal size={16} /> 双喷口机动</h2>
      <button disabled={!order || locked} onClick={onSuggest}><WandSparkles size={14} /> 推荐方案</button>
    </div>
    <div className="panel-body">
      <fieldset disabled={!order || locked}>
        <div className="plan-top-row">
          <RangeField label="等待发射" value={plan.wait} min={0} max={70} step={0.5} decimals={1} unit="s"
            onChange={wait => onPlan({ ...plan, wait })} />
          <div className="step-field">
            <span className="range-field-label"><Gauge size={13} /> 预演步长</span>
            <div className="step-segment" role="group" aria-label="预演推进步长">
              {PREVIEW_STEPS.map(value => (
                <button key={value} type="button"
                  className={step === value ? 'step-btn active' : 'step-btn'}
                  aria-pressed={step === value}
                  onClick={() => onPlan({ ...plan, step: value })}>{value}</button>
              ))}
            </div>
            <small className="step-hint">步长只改帧密度，油量/温度/到港/结算与步长无关</small>
          </div>
        </div>

        <div className="nozzle-grid">
          {(['A', 'B'] as const).map(id => {
            const program = plan.nozzles?.find(n => n.id === id);
            if (!program) return null;
            return <NozzleCard key={id} program={program} report={reportFor(id)}
              onChange={patch => updateNozzle(id, patch)} />;
          })}
        </div>

        <div className="preset-row" aria-label="方案预设">
          {PLAN_PRESETS.map(preset => (
            <button key={preset.id} type="button" className="preset-chip" title={preset.title}
              onClick={() => onPlan(clonePlan(preset.plan))}>{preset.label}</button>
          ))}
        </div>
      </fieldset>

      <div className="launch">
        <div aria-live="polite" className="launch-metric">
          <strong>{forecast ? round(cost) + ' u' : '—'}</strong>
          <span className="launch-sub">
            {forecast ? '预计耗油' : '接单后生成航迹'}
            {dockTime !== null && <> · 到港 <b className={onTime ? 'mint' : 'rose'}>{formatTime(dockTime)}</b></>}
            {order && <> · 时限 <b className="amber">{formatTime(order.deadline)}</b></>}
          </span>
          <span className={'launch-result ' + (forecast ? 'result-' + forecast.result : '')}>
            {forecast ? RESULT_LABEL[forecast.result] : '等待订单'}
            {firstFlameout && <em className="flameout-hint"> · 率先熄火：{firstFlameout.nozzle === 'A' ? '一号' : '二号'}喷口·{firstFlameout.cause === 'fuel' ? '缺油' : '超温'}</em>}
          </span>
        </div>
        <button className="primary" disabled={!canLaunch} onClick={onLaunch}><Rocket size={17} /> 执行航程</button>
      </div>
    </div>
  </section>;
}
