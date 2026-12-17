// Single-series line chart with a hover crosshair. "Show table" lists every value.
import { useState, type MouseEvent } from 'react';
import { labelEvery, niceTicks, PAD, useWidth } from './common.web';

export type LinePoint = { label: string; long: string; value: number };

export function LineChart({ data, color, height = 220, format = String, title, seriesLabel }: {
  data: LinePoint[]; color: string; height?: number; format?: (n: number) => string; title: string; seriesLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const { top, ticks } = niceTicks(Math.max(0, ...data.map((d) => d.value)));
  const w = Math.max(0, width - PAD.left - PAD.right);
  const h = height - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (data.length <= 1 ? w / 2 : (i / (data.length - 1)) * w);
  const y = (v: number) => PAD.top + h - (v / top) * h;
  const every = labelEvery(data.length, w);
  const path = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d.value).toFixed(1)}`).join('');

  function onMove(e: MouseEvent<SVGSVGElement>) {
    const box = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - box.left - PAD.left;
    if (!data.length) return;
    setHover(Math.max(0, Math.min(data.length - 1, Math.round((px / Math.max(1, w)) * (data.length - 1)))));
  }

  return (
    <div>
      <div className="adm-legend" style={{ marginBottom: 8 }}>
        <span style={{ marginLeft: 'auto' }}>
          <button className="adm-linkbtn" onClick={() => setTable((v) => !v)} aria-expanded={table}>{table ? 'Show chart' : 'Show table'}</button>
        </span>
      </div>
      {table ? (
        <div className="adm-scroll" style={{ maxHeight: height }}>
          <table className="adm-table">
            <caption style={{ position: 'absolute', left: -9999 }}>{title}</caption>
            <thead><tr><th>Time</th><th>{seriesLabel}</th></tr></thead>
            <tbody>{data.map((d) => <tr key={d.long}><td>{d.long}</td><td>{format(d.value)}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="adm-chart" ref={ref}>
          {width > 0 ? (
            <svg height={height} role="img" aria-label={`${title}. Use "Show table" for the numbers.`} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
              {ticks.map((t) => (
                <g key={t}>
                  <line x1={PAD.left} x2={PAD.left + w} y1={y(t)} y2={y(t)} stroke="#e8ece9" strokeWidth={1} />
                  <text className="adm-axis" x={PAD.left - 8} y={y(t) + 4} textAnchor="end">{format(t)}</text>
                </g>
              ))}
              {data.map((d, i) => (i % every === 0 ? (
                <text key={d.long} className="adm-axis" x={x(i)} y={height - 6} textAnchor="middle">{d.label}</text>
              ) : null))}
              <path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {hover != null ? (
                <g>
                  <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + h} stroke="#c9d1cc" strokeWidth={1} />
                  <circle cx={x(hover)} cy={y(data[hover].value)} r={4.5} fill={color} stroke="#fff" strokeWidth={2} />
                </g>
              ) : null}
            </svg>
          ) : <div style={{ height }} />}
          {hover != null && data[hover] ? (
            <div className="adm-tip" style={{ left: x(hover), top: y(data[hover].value) }}>
              <b>{data[hover].long}</b><div>{seriesLabel}: {format(data[hover].value)}</div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
