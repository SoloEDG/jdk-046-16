import { Activity } from 'lucide-react';
import type { Voyage } from '../../../shared/document';
import { round } from '../../../shared/geometry';
import { formatTime } from '../../../shared/time';
import { sampleVoyage } from '../lib/sample';
import { ThrustChart } from './ThrustChart';

interface Props {
  voyage: Voyage;
  time: number;
  locked: boolean;
  onSeek: (time: number) => void;
}

/** 全宽双喷口推力时间线：回放/实时均可读出错峰接力的推力衔接与率先熄火原因 */
export function NozzleTimelinePanel({ voyage, time, locked, onSeek }: Props) {
  const sample = sampleVoyage(voyage, time);
  const firstBad = voyage.nozzleReports
    ?.filter(r => r.stop?.cause === 'fuel' || r.stop?.cause === 'thermal')
    .sort((a, b) => (a.stop?.time ?? 0) - (b.stop?.time ?? 0))[0];

  return <section className="panel nozzle-timeline">
    <div className="panel-head">
      <h2><Activity size={16} /> 双喷口推力衔接</h2>
      <span className="meta">
        {locked ? '实时推进中' : '航程回放'} · 当前 {formatTime(time)}
        {firstBad && firstBad.stop && (
          <em className={'timeline-first ' + (firstBad.stop.cause === 'thermal' ? 'rose' : 'amber')}>
            率先熄火：{firstBad.id === 'A' ? '一号喷口' : '二号喷口'} · {firstBad.stop.cause === 'thermal' ? '超温' : '缺油'} @ {formatTime(firstBad.stop.time)}
          </em>
        )}
      </span>
    </div>
    <div className="panel-body">
      <ThrustChart voyage={voyage} time={time} locked={locked} onSeek={onSeek} />
      <div className="timeline-readouts">
        {voyage.nozzleReports?.map(report => {
          const nz = sample.nozzles?.find(n => n.id === report.id);
          const tempPct = Math.min(100, Math.max(0, ((nz?.temperature ?? 18) - 18) / 82 * 100));
          return <div key={report.id} className="timeline-nz">
            <div className="timeline-nz-head">
              <span className="nz-dot" style={{ background: report.id === 'A' ? '#86d7ae' : '#8dc8e0' }} />
              <strong>{report.name}</strong>
              <span className="numeric">推力 {round(nz?.thrust ?? 0, 1)} / {round(report.program.thrust, 1)} u</span>
            </div>
            <div className="temp-meter" aria-label={`温度 ${round(nz?.temperature ?? 0, 0)} 度`}>
              <i style={{ width: `${tempPct}%`, background: tempPct > 78 ? '#e99d8e' : tempPct > 50 ? '#e9b868' : '#86d7ae' }} />
            </div>
            <div className="timeline-nz-foot">
              <span>温度 <b className={tempPct > 78 ? 'rose' : tempPct > 50 ? 'amber' : 'mint'}>{round(nz?.temperature ?? 0, 0)}°</b></span>
              <span>降额 <b>{Math.round((nz?.derate ?? 1) * 100)}%</b></span>
              <span>累计耗油 <b>{round(nz?.fuelUsed ?? report.fuelUsed, 1)}u</b></span>
              <span className={'timeline-stop ' + (report.stop?.cause === 'thermal' ? 'rose' : report.stop?.cause === 'fuel' ? 'amber' : 'mint')}>
                {report.stop?.cause === 'thermal' ? '超温提前熄火'
                  : report.stop?.cause === 'fuel' ? '燃料耗尽熄火'
                    : '区间结束正常收尾'}
                {report.stop ? ` ${formatTime(report.stop.time)}` : ''}
              </span>
            </div>
          </div>;
        })}
      </div>
    </div>
  </section>;
}
