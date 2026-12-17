// Shared pieces for admin list pages: tabs with counts, a debounced search box and pagination.
import { useEffect, useRef, useState } from 'react';
import { num } from '../format';
import { Icon } from './Icons.web';

export function Tabs<K extends string>({ tabs, value, onChange, label }: {
  tabs: { key: K; label: string; count?: number }[];
  value: K;
  onChange: (k: K) => void;
  label: string;
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  function onKey(e: React.KeyboardEvent, i: number) {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    const next = tabs[(i + step + tabs.length) % tabs.length].key;
    onChange(next);
    refs.current[next]?.focus();
  }
  return (
    <div className="adm-tabs" role="tablist" aria-label={label}>
      {tabs.map((tb, i) => (
        <button key={tb.key} ref={(el) => { refs.current[tb.key] = el; }} role="tab" className="adm-tab" aria-selected={tb.key === value}
          tabIndex={tb.key === value ? 0 : -1} onClick={() => onChange(tb.key)} onKeyDown={(e) => onKey(e, i)}>
          {tb.label}
          {tb.count != null ? <span className="adm-count">{num(tb.count)}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** Calls onSearch 300 ms after typing stops, so the server is not asked on every key. */
export function SearchInput({ value, onSearch, placeholder, label }: { value: string; onSearch: (q: string) => void; placeholder: string; label: string }) {
  const [text, setText] = useState(value);
  const first = useRef(true);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const id = setTimeout(() => text.trim() !== value && onSearch(text.trim()), 300);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <div className="adm-search">
      <Icon name="search" />
      <input className="adm-input" type="search" aria-label={label} placeholder={placeholder} value={text} maxLength={80}
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onSearch(text.trim())} />
    </div>
  );
}

export function Pagination({ page, perPage, total, onPage, noun }: { page: number; perPage: number; total: number; onPage: (p: number) => void; noun: string }) {
  const pages = Math.max(1, Math.ceil(total / perPage));
  const from = total === 0 ? 0 : (page - 1) * perPage + 1;
  const to = Math.min(total, page * perPage);
  return (
    <div className="adm-pager">
      <span aria-live="polite">{total === 0 ? `No ${noun}` : `${num(from)}–${num(to)} of ${num(total)} ${noun}`}</span>
      {pages > 1 ? (
        <div className="adm-pager-btns">
          <button className="adm-btn adm-btn-secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
          <button className="adm-btn adm-btn-secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</button>
        </div>
      ) : null}
    </div>
  );
}
