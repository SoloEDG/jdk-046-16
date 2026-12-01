import type { Voyage } from '../../../shared/document';
import { clamp } from '../../../shared/time';
import { MAX_THRUST, NOZZLE_META } from '../../maneuvers/model/constants';

const W = 680;
const H = 236;
const PAD_L = 38;
const PAD_R = 14;
const PAD_T = 18;
const PAD_B = 26;

const CAUSE_COLOR: Record<string, string> = {
  thermal: '#e99d8e',
  fuel: '#e9b868',
  scheduled: '#5f7d74',
};

interface Props {
  voyage: Voyage;
  time: number;
  locked?: boolean;
  onSeek?: (time: number) => void;
}

export function ThrustChart({ voyage, time, locked, onSeek }: Props) {
  const frames = voyage.frames;
  const tMin = frames[0]?.time ?? 0;
  const tMax = frames.at(-1)?.time ?? 1;
  const span = Math.max(1e-6, tMax - tMin);
  const hasTelemetry = frames.some(f => f.nozzles && f.nozzles.length > 0);

  const x = (t: number) => PAD_L + ((t - tMin) / span) * (W - PAD_L - PAD_R);
  const y = (thrust: number) => H - PAD_B - (clamp(thrust, 0, MAX_THRUST) / MAX_THRUST) * (H - PAD_T - PAD_B);

  const curvePath = (id: 'A' | 'B') => {
    let path = '';
    for (const frame of frames) {
      const nz = frame.nozzles?.find(item => item.id === id);
      if (!nz) continue;
      const px = x(frame.time).toFixed(1);
      const py = y(nz.thrust).toFixed(1);
      path += path ? ` L ${px} ${py}` : `M ${px} ${py}`;
    }
    return path;
  };

  if (!hasTelemetry) return null;

  const dock = voyage.events.find(e => e.kind === 'dock');
  const deadline = voyage.order.deadline;
  const deadlineX = deadline >= tMin && deadline <= tMax ? x(deadline) : null;
  const playX = clamp(x(time), PAD_L, W - PAD_R);
  const gridTicks = [0, 7, 14, 21, 28];

  const handleClick = (event: React.MouseEvent<SVGSVGElement>) => {
    if (locked || !onSeek) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const xLogical = ((event.clientX - rect.left) / rect.width) * W;
    const fraction = (xLogical - PAD_L) / (W - PAD_L - PAD_R);
    onSeek(clamp(tMin + fraction * span, tMin, tMax));
  };

  return <div className="thrust-chart-wrap">
    <svg className="thrust-chart" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label="双喷口推力随时间曲线与熄火事件" onClick={handleClick}>
      {/* 网格与纵轴 */}
      {gridTicks.map(tick => (
        <g key={tick}>
          <line x1={PAD_L} x2={W - PAD_R} y1={y(tick)} y2={y(tick)} stroke="#22322f" strokeWidth={1} />
          <text x={PAD_L - 7} y={y(tick) + 3} textAnchor="end" className="chart-axis-text">{tick}</text>
        </g>
      ))}
      <text x={12} y={PAD_T + 4} className="chart-axis-title">推力</text>

      {/* 点火窗口带 */}
      {voyage.nozzleReports?.map(report => (
        <rect key={'band-' + report.id}
          x={x(report.windowStart)} y={PAD_T}
          width={Math.max(1, x(report.windowEnd) - x(report.windowStart))}
          height={H - PAD_T - PAD_B}
          fill={NOZZLE_META[report.id].color} opacity={0.055} />
      ))}

      {/* 时限线 */}
      {deadlineX !== null && <g>
        <line x1={deadlineX} x2={deadlineX} y1={PAD_T - 6} y2={H - PAD_B}
          stroke="#edc476" strokeWidth={1.4} strokeDasharray="5 4" />
        <text x={deadlineX + 3} y={PAD_T - 7} className="chart-deadline-text">时限 {deadline.toFixed(0)}</text>
      </g>}

      {/* 熄火事件线与标记 */}
      {voyage.events.filter(e => e.kind === 'flameout').map((event, index) => {
        const color = CAUSE_COLOR[event.cause ?? 'scheduled'] ?? CAUSE_COLOR.scheduled;
        const ex = x(event.time);
        const abnormal = event.cause === 'fuel' || event.cause === 'thermal';
        return <g key={`fo-${index}`}>
          <line x1={ex} x2={ex} y1={PAD_T} y2={H - PAD_B}
            stroke={color} strokeWidth={abnormal ? 1.3 : 0.8}
            strokeDasharray={abnormal ? '4 3' : '2 4'} opacity={abnormal ? 0.9 : 0.45} />
          <polygon points={`${ex},${H - PAD_B - 2} ${ex - 5},${H - PAD_B + 6} ${ex + 5},${H - PAD_B + 6}`}
            fill={color} />
          {abnormal && <text x={ex + 4} y={PAD_T + 10} fill={color} className="chart-event-text">
            {event.cause === 'thermal' ? '超温熄火' : '缺油熄火'}
          </text>}
          <title>{event.label}</title>
        </g>;
      })}

      {/* 交会标记 */}
      {dock && <g>
        <line x1={x(dock.time)} x2={x(dock.time)} y1={PAD_T} y2={H - PAD_B}
          stroke={dock.time > voyage.order.deadline ? '#e99d8e' : '#86d7ae'} strokeWidth={1.4} />
        <rect x={x(dock.time) - 4.5} y={H - PAD_B - 11} width={9} height={9}
          transform={`rotate(45 ${x(dock.time)} ${H - PAD_B - 6.5})`}
          fill={dock.time > voyage.order.deadline ? '#e99d8e' : '#86d7ae'} />
        <text x={x(dock.time) + 6} y={H - PAD_B - 12}
          fill={dock.time > voyage.order.deadline ? '#e99d8e' : '#86d7ae'} className="chart-event-text">
          交会 {dock.time.toFixed(1)}
        </text>
        <title>{dock.label}</title>
      </g>}

      {/* 推力曲线 */}
      {(['A', 'B'] as const).map(id => (
        <path key={id} d={curvePath(id)} fill="none"
          stroke={NOZZLE_META[id].color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      ))}

      {/* 回放播放头 */}
      <line x1={playX} x2={playX} y1={PAD_T - 6} y2={H - PAD_B}
        stroke="#e0eae8" strokeWidth={1} opacity={0.75} />
      <polygon points={`${playX},${PAD_T - 8} ${playX - 4},${PAD_T - 14} ${playX + 4},${PAD_T - 14}`} fill="#e0eae8" />

      {/* 时间轴 */}
      {[0, 0.25, 0.5, 0.75, 1].map(f => {
        const t = tMin + f * span;
        return <text key={f} x={x(t)} y={H - 8} textAnchor="middle" className="chart-axis-text">
          {t.toFixed(0)}
        </text>;
      })}
    </svg>
    <div className="chart-legend">
      <span><i style={{ background: NOZZLE_META.A.color }} />一号喷口推力</span>
      <span><i style={{ background: NOZZLE_META.B.color }} />二号喷口推力</span>
      <span><i className="legend-marker" style={{ background: CAUSE_COLOR.thermal }} />超温熄火</span>
      <span><i className="legend-marker" style={{ background: CAUSE_COLOR.fuel }} />缺油熄火</span>
      <span><i className="legend-diamond" style={{ background: '#86d7ae' }} />交会</span>
      <span className="chart-click-hint">{locked ? '实时航行中' : '点击曲线可跳转'}</span>
    </div>
  </div>;
}
