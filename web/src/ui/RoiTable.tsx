import { useEffect, useMemo, useRef, useState } from 'react';
import { signalMetrics } from '../core/signal';
import { useStore } from './store';

interface Row {
  key: string; name: string; nameEn?: string; id: number; group: string; hemisphere?: string; source?: string;
  mean: number; p95: number; p99: number; max: number; pct: number;
  enMean?: number; anodic?: number;
}

export function RoiTable() {
  const model = useStore((s) => s.model);
  const result = useStore((s) => s.result);
  const montage = useStore((s) => s.montage);
  const display = useStore((s) => s.display);
  const open = useStore((s) => s.roiTableOpen);
  const targetRoi = useStore((s) => s.targetRoi);
  const roiVisible = useStore((s) => s.roiVisible);
  const cortexVisible = useStore((s) => s.cortexVisible);
  const selectedRoiKey = useStore((s) => s.selectedRoiKey);
  const probe = useStore((s) => s.probe);
  const set = useStore((s) => s.set);
  const [sortKey, setSortKey] = useState<keyof Row>('mean');
  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<'all' | 'functional' | 'cortical' | 'subcortical'>('all');
  const wrapRef = useRef<HTMLDivElement>(null);

  const rows = useMemo<Row[]>(() => {
    if (!model) return [];
    const raw = display.quantity === 'E' ? result.roiStatsE : result.roiStatsJ;
    if (!raw) return [];
    const sig = signalMetrics(montage);
    const acMode = display.component === 'ac' || display.component === 'ac_normal';
    const scale = acMode ? sig.scaleAc[display.acMetric] : Math.abs(sig.scaleDc);
    const dcSign = sig.scaleDc < 0 ? -1 : 1;
    const conv = display.quantity === 'J' && display.jUnit === 'mA_cm2' ? 0.1 : 1;
    const cortical = new Map<number, { mean: number; anodic: number }>();
    const gmSigma = model.manifest.tissues.find((t) => t.name === 'gm')?.sigma ?? 0.275;
    const enScale = display.quantity === 'J' ? gmSigma : 1;
    if (result.cortexSamples) {
      const acc = new Map<number, number[]>();
      const addLabels = (labels?: Uint16Array) => {
        if (!labels) return;
        for (let i = 0; i < labels.length; i++) {
          const rid = labels[i];
          const v = result.cortexSamples![i * 5 + 4];
          if (rid && Number.isFinite(v)) {
            if (!acc.has(rid)) acc.set(rid, []);
            acc.get(rid)!.push(v);
          }
        }
      };
      addLabels(model.cortexRoi);
      addLabels(model.cortexFunctional);
      for (const [rid, xs] of acc) {
        const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
        cortical.set(rid, { mean: mean * sig.scaleDc * conv * enScale, anodic: 100 * xs.filter((x) => x * dcSign > 0).length / xs.length });
      }
    }
    const base = model.manifest.rois.map((r) => {
      const o = r.id * 5;
      const useEAsJ = display.quantity === 'J' && r.key === 'pituitary' && !!result.roiStatsE;
      const src = useEAsJ ? result.roiStatsE! : raw;
      const factor = useEAsJ ? gmSigma : 1;
      const q = (x: number) => x * scale * conv * factor;
      const c = cortical.get(r.id);
      return { key: r.key, name: r.name_ru, nameEn: r.name_en, id: r.id, group: r.group, hemisphere: r.hemisphere, source: r.source, mean: q(src[o + 1] || 0), p95: q(src[o + 2] || 0), p99: q(src[o + 3] || 0), max: q(src[o + 4] || 0), pct: 0, enMean: c?.mean, anodic: c?.anodic };
    });
    const target = base.find((r) => r.key === targetRoi) ?? base[0];
    for (const r of base) r.pct = target?.mean ? 100 * r.mean / target.mean : 0;
    return base;
  }, [model, result.roiStatsE, result.roiStatsJ, result.cortexSamples, montage, display, targetRoi]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => (groupFilter === 'all' || r.group === groupFilter) && (!q || r.name.toLowerCase().includes(q) || r.nameEn?.toLowerCase().includes(q) || r.key.toLowerCase().includes(q) || r.source?.toLowerCase().includes(q)));
  }, [rows, query, groupFilter]);
  const sorted = useMemo(() => [...filtered].sort((a, b) => (b[sortKey] as number) - (a[sortKey] as number)), [filtered, sortKey]);
  const counts = useMemo(() => ({
    all: rows.length,
    functional: rows.filter((r) => r.group === 'functional').length,
    cortical: rows.filter((r) => r.group === 'cortical').length,
    subcortical: rows.filter((r) => r.group === 'subcortical').length,
  }), [rows]);

  useEffect(() => {
    if (!open || !probe || !wrapRef.current) return;
    const key = probe.zoneKey ?? probe.functionalZoneKey;
    if (!key) return;
    wrapRef.current.querySelector(`tr[data-roi="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [probe, open]);

  if (!model?.manifest.rois.length) return null;
  const unit = display.quantity === 'E' ? 'В/м' : display.jUnit === 'mA_cm2' ? 'мА/см²' : 'А/м²';
  const acMode = display.component === 'ac' || display.component === 'ac_normal';
  const fmt = (x: number) => Number(x.toPrecision(3)).toString();
  const head = (key: keyof Row, label: string) => <th onClick={() => setSortKey(key)}>{label}{sortKey === key ? ' ↓' : ''}</th>;
  const choose = (r: Row) => {
    const next = selectedRoiKey === r.key ? undefined : r.key;
    const patch: Parameters<typeof set>[0] = { selectedRoiKey: next };
    if (next) {
      if (r.group === 'subcortical') patch.roiVisible = { ...roiVisible, [r.key]: true };
      else if (r.hemisphere === 'L') patch.cortexVisible = { ...cortexVisible, left: true };
      else if (r.hemisphere === 'R') patch.cortexVisible = { ...cortexVisible, right: true };
    }
    set(patch);
  };
  return (
    <section className={`roitable card ${open ? 'open' : ''}`}>
      <h3 onClick={() => set({ roiTableOpen: !open })}>Структуры {open ? '▾' : '▸'}</h3>
      {open && (
        <>
          <input className="roi-search" placeholder="Поиск зоны (RU / EN)…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="roi-filters">
            {([['all','Все'],['functional','Функц.'],['cortical','Кора'],['subcortical','Подкорка']] as const).map(([k,label]) => <button key={k} className={groupFilter===k?'active':''} onClick={() => setGroupFilter(k)}>{label} {counts[k]}</button>)}
          </div>
          <label>целевая <select value={targetRoi} onChange={(e) => set({ targetRoi: e.target.value })}>
            {rows.map((r) => <option key={r.key} value={r.key}>{r.name}{r.nameEn ? ` / ${r.nameEn}` : ''}</option>)}
          </select></label>
          <div className="tablewrap" ref={wrapRef}><table>
            <thead><tr><th>структура</th>{head('mean','mean')}{head('p95','p95')}{head('p99','p99')}{head('max','max')}{head('pct','% цел.')}<th title="E_n усреднена по всей извилине">{display.quantity === 'J' ? 'J_n' : 'E_n'} mean</th><th>% анод.</th></tr></thead>
            <tbody>{sorted.map((r) => {
              const cls = `${r.key === probe?.zoneKey || r.key === probe?.functionalZoneKey ? 'roi-probe ' : ''}${r.key === selectedRoiKey ? 'roi-selected' : ''}`;
              return <tr key={r.key} data-roi={r.key} className={cls} onMouseEnter={() => set({ hoveredRoiKey: r.key })} onMouseLeave={() => { if (useStore.getState().hoveredRoiKey === r.key) set({ hoveredRoiKey: undefined }); }} onClick={choose.bind(null, r)}>
                <td title={r.group === 'functional' ? `${r.source ?? ''}: анатомическое приближение, не индивидуальный функциональный центр` : r.key === 'pituitary' ? 'J оценён через проводимость серого вещества' : undefined}>{r.name}{r.nameEn && <span className="roi-en"> {r.nameEn}</span>}</td><td>{fmt(r.mean)}</td><td>{fmt(r.p95)}</td><td>{fmt(r.p99)}</td><td>{fmt(r.max)}</td><td>{r.pct.toFixed(0)}%</td>
                <td>{acMode ? '—' : (r.enMean === undefined ? '—' : fmt(r.enMean))}</td><td>{acMode ? '—' : (r.anodic === undefined ? '—' : `${r.anodic.toFixed(0)}%`)}</td>
              </tr>;
            })}</tbody>
          </table></div>
          <div className="small">Единицы: {unit}; клик выбирает структуру и включает её видимость в 3D.</div>
        </>
      )}
    </section>
  );
}
