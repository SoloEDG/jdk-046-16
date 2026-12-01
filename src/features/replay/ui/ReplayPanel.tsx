import { History, Pause, Play, Rewind } from 'lucide-react';
import type { Voyage } from '../../../shared/document';
import { round } from '../../../shared/geometry';
import { formatTime } from '../../../shared/time';
import { sampleVoyage } from '../lib/sample';
import { startTime, endTime } from '../model/playback';
import { FlightEvents } from './FlightEvents';

interface Props {
  voyage: Voyage | null;
  cursor: number | null;
  playing: boolean;
  locked: boolean;
  /** 实时航行时由外部传入当前时钟；回放时为空 */
  liveTime?: number | null;
  onSeek: (time: number | null) => void;
  onPlay: () => void;
}

export function ReplayPanel({ voyage, cursor, playing, locked, liveTime, onSeek, onPlay }: Props) {
  const time = liveTime ?? cursor ?? (voyage ? endTime(voyage) : 0);
  const sample = voyage && sampleVoyage(voyage, time);
  return <section className="panel">
    <div className="panel-head"><h2><History size={16} /> 航程回放</h2><span className="meta">{voyage ? 'FL-' + String(voyage.id).padStart(3, '0') : '无记录'}</span></div>
    <div className="panel-body">
      {voyage && sample ? <>
        <div className="replay-controls">
          <button title="跳至起航" aria-label="跳至起航" disabled={locked} onClick={() => onSeek(startTime(voyage))}><Rewind size={15} /></button>
          <button title={playing ? '暂停回放' : '播放回放'} aria-label={playing ? '暂停回放' : '播放回放'} disabled={locked} onClick={onPlay}>
            {playing ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <span className="numeric">{formatTime(time)}</span>
          <button className="return-live" disabled={locked || cursor === null} onClick={() => onSeek(null)}>返回实时</button>
        </div>
        <input disabled={locked} type="range" min={startTime(voyage)} max={endTime(voyage)} step="any" value={time}
          aria-label="回放进度" onChange={event => onSeek(event.currentTarget.valueAsNumber)} />
        <div className="replay-stats"><span>燃料 <strong>{round(sample.fuel)} u</strong></span><span>船重 <strong>{round(sample.mass)} t</strong></span></div>
        {voyage.nozzleReports && <div className="replay-nozzle-strip">
          {voyage.nozzleReports.map(report => {
            const sampled = sample.nozzles?.find(n => n.id === report.id);
            const cause = report.stop?.cause;
            const cls = cause === 'thermal' ? 'rose' : cause === 'fuel' ? 'amber' : 'mint';
            return <div key={report.id} className="replay-nz">
              <span className="replay-nz-name" style={{ color: report.id === 'A' ? '#86d7ae' : '#8dc8e0' }}>{report.id} · {report.name}</span>
              <span className={'replay-nz-badge ' + cls}>
                {cause === 'thermal' ? `超温熄火 ${formatTime(report.stop!.time)}`
                  : cause === 'fuel' ? `缺油熄火 ${formatTime(report.stop!.time)}`
                    : `正常收尾 ${formatTime(report.stop?.time ?? report.windowEnd)}`}
              </span>
              <span className="replay-nz-live numeric">推力 {round(sampled?.thrust ?? 0)} · 温度 {round(sampled?.temperature ?? 0, 0)}°</span>
            </div>;
          })}
        </div>}
        <fieldset disabled={locked}><FlightEvents events={voyage.events} time={time} onSeek={onSeek} /></fieldset>
      </> : <p className="empty">完成首趟航程后可回看航迹、推力衔接与点火记录。</p>}
    </div>
  </section>;
}
