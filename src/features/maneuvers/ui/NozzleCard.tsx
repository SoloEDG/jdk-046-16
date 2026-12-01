import { Flame, Gauge, Thermometer } from 'lucide-react';
import type { NozzleProgram, NozzleReport } from '../../../shared/document';
import { MAX_THRUST, NOZZLE_META, TEMP_DERATE_START, TEMP_LIMIT } from '../model/constants';
import { RangeField } from './RangeField';

interface Props {
  program: NozzleProgram;
  report?: NozzleReport;
  disabled?: boolean;
  onChange: (patch: Partial<NozzleProgram>) => void;
}

function OutcomeBadge({ report }: { report?: NozzleReport }) {
  if (!report?.stop) return <span className="nz-badge nz-badge-idle">待预演</span>;
  const t = 'T+' + report.stop.time.toFixed(1);
  if (report.stop.cause === 'thermal') {
    return <span className="nz-badge nz-badge-thermal" title={`峰值 ${report.peakTemperature.toFixed(0)}°，超温阈值 ${TEMP_LIMIT}°`}>
      <Flame size={11} /> 超温熄火 {t}
    </span>;
  }
  if (report.stop.cause === 'fuel') {
    return <span className="nz-badge nz-badge-fuel">燃料耗尽 {t}</span>;
  }
  return <span className="nz-badge nz-badge-ok">正常收尾 {t}</span>;
}

export function NozzleCard({ program, report, disabled, onChange }: Props) {
  const meta = NOZZLE_META[program.id];
  return <div className="nozzle-card" style={{ ['--nz-color' as string]: meta.color }}>
    <div className="nz-head">
      <span className="nz-dot" style={{ background: meta.color, boxShadow: `0 0 8px ${meta.color}66` }} />
      <div className="nz-title">
        <strong>{program.name}</strong>
        <small>{meta.role} · 热容量 C={program.heatCapacity}</small>
      </div>
      <OutcomeBadge report={report} />
    </div>

    <div className="nz-body">
      <div className="nz-compass" aria-hidden="true">
        <svg viewBox="0 0 40 40" width="42" height="42">
          <circle cx="20" cy="20" r="17" fill="#0d1518" stroke="#344340" strokeWidth="1" />
          <line x1="20" y1="2.5" x2="20" y2="6" stroke="#55736a" strokeWidth="1.4" />
          <g transform={`rotate(${program.angleDeg} 20 20)`}>
            <line x1="20" y1="20" x2="33" y2="20" stroke={meta.color} strokeWidth="2" strokeLinecap="round" />
            <polygon points="34,20 28,17 28,23" fill={meta.color} />
          </g>
          <circle cx="20" cy="20" r="2.4" fill="#e0eae8" />
        </svg>
        <span className="nz-angle">{Math.round(program.angleDeg)}°</span>
      </div>
      <div className="nz-fields">
        <RangeField label="喷口方向" value={program.angleDeg} min={0} max={360} step={1} unit="°"
          onChange={angleDeg => onChange({ angleDeg })} />
        <RangeField label="目标推力" value={program.thrust} min={0} max={MAX_THRUST} step={0.5} decimals={1}
          onChange={thrust => onChange({ thrust })} />
      </div>
    </div>

    <div className="nz-fields nz-window">
      <RangeField label="点火开始（相对起航）" value={program.start} min={0} max={Math.min(120, program.end - 0.5)}
        step={0.5} decimals={1} unit="s" onChange={start => onChange({ start })} />
      <RangeField label="点火结束（相对起航）" value={program.end} min={program.start + 0.5} max={150}
        step={0.5} decimals={1} unit="s" onChange={end => onChange({ end })} />
      <RangeField label="热容量" value={program.heatCapacity} min={30} max={200} step={5} decimals={0}
        onChange={heatCapacity => onChange({ heatCapacity })} />
    </div>

    {report && <div className="nz-report-line">
      <Thermometer size={12} className={report.peakTemperature >= TEMP_LIMIT - 12 ? 'rose' : ''} />
      <span>峰值温度 <strong className={report.peakTemperature >= TEMP_DERATE_START ? 'amber' : 'mint'}>{report.peakTemperature.toFixed(0)}°</strong></span>
      <Gauge size={12} />
      <span>最低降额 <strong className={report.minDerate < 0.999 ? 'amber' : 'mint'}>{Math.round(report.minDerate * 100)}%</strong></span>
      <span className="nz-used">耗油 {report.fuelUsed.toFixed(1)}u</span>
    </div>}
  </div>;
}
