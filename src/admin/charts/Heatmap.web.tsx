// Weekday x hour grid (Windhoek time): darker green = more ride requests. Hover a cell for its numbers;
// "Show table" lists every hour that had a request.
import { useRef, useState } from 'react';

export type HeatCell = { day: number; hour: number; requests: number; completed: number }; // day 1 = Monday

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
// One hue, light to dark (sequential). Empty hours use the page background.
const RAMP = ['#e3efe7', '#b5d4bf', '#7fb393', '#4a8d64', '#1f6b3a'];
const EMPTY = '#f1f3f1';
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;

export function Heatmap({ cells, title }: { cells: HeatCell[]; title: string }) {
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<{ c: HeatCell; x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const max = Math.max(0, ...cells.map((c) => c.requests));
  const at = new Map(cells.map((c) => [`${c.day}-${c.hour}`, c]));
  const shade = (n: number) => (n <= 0 || max <= 0 ? EMPTY : RAMP[Math.min(RAMP.length - 1, Math.ceil((n / max) * RAMP.length) - 1)]);
  const busiest = [...cells].sort((a, b) => b.requests - a.requests || a.day - b.day || a.hour - b.hour)[0];

  return (
    <div>
      <div className="adm-legend" style={{ marginBottom: 8 }}>
        <span className="adm-heat-scale" aria-hidden="true">
          Fewer {RAMP.map((c) => <i key={c} className="adm-swatch" style={{ background: c }} />)} More requests
        </span>
        <span style={{ marginLeft: 'auto' }}>
          <button className="adm-linkbtn" onClick={() => setTable((v) => !v)} aria-expanded={table}>{table ? 'Show chart' : 'Show table'}</button>
        </span>
      </div>
      {table ? (
        <div className="adm-scroll" style={{ maxHeight: 260 }}>
          <table className="adm-table">
            <caption style={{ position: 'absolute', left: -9999 }}>{title}</caption>
            <thead><tr><th>Day</th><th>Hour</th><th>Requests</th><th>Completed</th></tr></thead>
            <tbody>
              {cells.map((c) => (
                <tr key={`${c.day}-${c.hour}`}><td>{DAYS[c.day - 1]}</td><td>{hh(c.hour)}–{hh((c.hour + 1) % 24)}</td><td>{c.requests}</td><td>{c.completed}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="adm-heat-wrap">
          <div className="adm-heat" ref={box} role="img" onMouseLeave={() => setHover(null)}
            aria-label={`${title}. ${busiest ? `Busiest: ${DAYS[busiest.day - 1]} ${hh(busiest.hour)} with ${busiest.requests} requests. ` : ''}Use "Show table" for the numbers.`}>
            {DAYS.map((d, i) => (
              <div key={d} className="adm-heat-row">
                <span className="adm-axis adm-heat-day">{d.slice(0, 3)}</span>
                {Array.from({ length: 24 }, (_, h) => {
                  const c = at.get(`${i + 1}-${h}`) ?? { day: i + 1, hour: h, requests: 0, completed: 0 };
                  return (
                    <span key={h} className="adm-heat-cell" style={{ background: shade(c.requests) }}
                      onMouseEnter={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        const b = box.current!.getBoundingClientRect();
                        setHover({ c, x: r.left - b.left + r.width / 2, y: r.top - b.top });
                      }} />
                  );
                })}
              </div>
            ))}
            <div className="adm-heat-row">
              <span className="adm-heat-day" />
              {Array.from({ length: 24 }, (_, h) => <span key={h} className="adm-axis adm-heat-hour">{h % 3 === 0 ? String(h).padStart(2, '0') : ''}</span>)}
            </div>
            {hover ? (
              <div className="adm-tip" style={{ left: hover.x, top: hover.y }}>
                <b>{DAYS[hover.c.day - 1]} {hh(hover.c.hour)}–{hh((hover.c.hour + 1) % 24)}</b>
                <div>{hover.c.requests} requested · {hover.c.completed} completed</div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
