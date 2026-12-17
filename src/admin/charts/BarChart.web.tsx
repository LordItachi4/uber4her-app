// Stacked bar chart (one bar per hour or day). Hover a bar for its numbers; "Show table" lists them all.
import { useState } from 'react';
import { labelEvery, niceTicks, PAD, useWidth } from './common.web';

export type BarSeries = { key: string; label: string; color: string };
export type BarPoint = { label: string; long: string; values: Record<string, number> };

export function BarChart({ series, data, height = 220, format = String, title }: {
  series: BarSeries[]; data: BarPoint[]; height?: number; format?: (n: number) => string; title: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const totals = data.map((d) => series.reduce((a, s) => a + (d.values[s.key] ?? 0), 0));
  const { top, ticks } = niceTicks(Math.max(0, ...totals));
  const w = Math.max(0, width - PAD.left - PAD.right);
  const h = height - PAD.top - PAD.bottom;
  const slot = data.length ? w / data.length : 0;
  const barW = Math.max(2, Math.min(28, slot - 2));
  const y = (v: number) => PAD.top + h - (v / top) * h;
  const every = labelEvery(data.length, w);

  return (
    <div>
      <div className="adm-legend" style={{ marginBottom: 8 }}>
        {series.map((s) => (
          <span key={s.key}><i className="adm-swatch" style={{ background: s.color }} />{s.label}</span>
        ))}
        <span style={{ marginLeft: 'auto' }}>
          <button className="adm-linkbtn" onClick={() => setTable((v) => !v)} aria-expanded={table}>{table ? 'Show chart' : 'Show table'}</button>
        </span>
      </div>
      {table ? (
        <div className="adm-scroll" style={{ maxHeight: height }}>
          <table className="adm-table">
            <caption style={{ position: 'absolute', left: -9999 }}>{title}</caption>
            <thead><tr><th>Time</th>{series.map((s) => <th key={s.key}>{s.label}</th>)}</tr></thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.long}><td>{d.long}</td>{series.map((s) => <td key={s.key}>{format(d.values[s.key] ?? 0)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="adm-chart" ref={ref} onMouseLeave={() => setHover(null)}>
          {width > 0 ? (
            <svg height={height} role="img" aria-label={`${title}. Use "Show table" for the numbers.`}>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={PAD.left} x2={PAD.left + w} y1={y(t)} y2={y(t)} stroke="#e8ece9" strokeWidth={1} />
                  <text className="adm-axis" x={PAD.left - 8} y={y(t) + 4} textAnchor="end">{format(t)}</text>
                </g>
              ))}
              {data.map((d, i) => {
                const x = PAD.left + i * slot + (slot - barW) / 2;
                let acc = 0;
                return (
                  <g key={d.long} opacity={hover == null || hover === i ? 1 : 0.55}>
                    {series.map((s) => {
                      const v = d.values[s.key] ?? 0;
                      if (!v) return null;
                      const y0 = y(acc);
                      acc += v;
                      const y1 = y(acc);
                      // 2 px surface gap between stacked segments.
                      const segH = Math.max(1, y0 - y1 - (acc > v ? 2 : 0));
                      return <rect key={s.key} x={x} y={y1} width={barW} height={segH} rx={Math.min(3, barW / 3)} fill={s.color} />;
                    })}
                    {i % every === 0 ? (
                      <text className="adm-axis" x={x + barW / 2} y={height - 6} textAnchor="middle">{d.label}</text>
                    ) : null}
                    <rect x={PAD.left + i * slot} y={PAD.top} width={slot} height={h} fill="transparent"
                      onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} />
                  </g>
                );
              })}
              <line x1={PAD.left} x2={PAD.left + w} y1={y(0)} y2={y(0)} stroke="#c9d1cc" strokeWidth={1} />
            </svg>
          ) : <div style={{ height }} />}
          {hover != null && data[hover] ? (
            <div className="adm-tip" style={{ left: PAD.left + hover * slot + slot / 2, top: y(totals[hover]) }}>
              <b>{data[hover].long}</b>
              {series.map((s) => (
                <div key={s.key}><i className="adm-swatch" style={{ background: s.color, marginRight: 6 }} />{s.label}: {format(data[hover].values[s.key] ?? 0)}</div>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
