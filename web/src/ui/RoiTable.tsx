import { useMemo, useState } from 'react';
import { signalMetrics } from '../core/signal';
import { useStore } from './store';

interface Row {
  key: string; name: string; id: number; group: string;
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
  const set = useStore((s) => s.set);
  const [sortKey, setSortKey] = useState<keyof Row>('mean');
  const rows = useMemo<Row[]>(() => {
    if (!model) return [];
    const raw = display.quantity === 'E' ? result.roiStatsE : result.roiStatsJ;
    if (!raw) return [];
    const sig = signalMetrics(montage);
    const scale = display.component === 'ac' ? sig.scaleAc[display.acMetric] : Math.abs(sig.scaleDc);
    const conv = display.quantity === 'J' && display.jUnit === 'mA_cm2' ? 0.1 : 1;
    const cortical = new Map<number, { mean: number; anodic: number }>();
    const gmSigma = model.manifest.tissues.find((t) => t.name === 'gm')?.sigma ?? 0.275;
    const enScale = display.quantity === 'J' ? gmSigma : 1;
    if (model.cortexRoi && result.cortexSamples) {
      const acc = new Map<number, number[]>();
      for (let i = 0; i < model.cortexRoi.length; i++) {
        const rid = model.cortexRoi[i];
        const v = result.cortexSamples[i * 5 + 4];
        if (rid && Number.isFinite(v)) {
          if (!acc.has(rid)) acc.set(rid, []);
          acc.get(rid)!.push(v);
        }
      }
      for (const [rid, xs] of acc) {
        const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
        const pos = xs.filter((x) => x > 0).length;
        cortical.set(rid, { mean: mean * scale * conv * enScale, anodic: 100 * pos / xs.length });
      }
    }
    const base = model.manifest.rois.map((r) => {
      const o = r.id * 5;
      const useEAsJ = display.quantity === 'J' && r.key === 'pituitary' && !!result.roiStatsE;
      const src = useEAsJ ? result.roiStatsE! : raw;
      const factor = useEAsJ ? gmSigma : 1;
      const q = (x: number) => x * scale * conv * factor;
      const c = cortical.get(r.id);
      return { key: r.key, name: r.name_ru, id: r.id, group: r.group, mean: q(src[o + 1] || 0), p95: q(src[o + 2] || 0), p99: q(src[o + 3] || 0), max: q(src[o + 4] || 0), pct: 0, enMean: c?.mean, anodic: c?.anodic };
    });
    const target = base.find((r) => r.key === targetRoi) ?? base[0];
    for (const r of base) r.pct = target?.mean ? 100 * r.mean / target.mean : 0;
    return base;
  }, [model, result.roiStatsE, result.roiStatsJ, result.cortexSamples, montage, display, targetRoi]);
  const sorted = useMemo(() => [...rows].sort((a, b) => (b[sortKey] as number) - (a[sortKey] as number)), [rows, sortKey]);
  if (!model?.manifest.rois.length) return null;
  const unit = display.quantity === 'E' ? 'В/м' : display.jUnit === 'mA_cm2' ? 'мА/см²' : 'А/м²';
  const fmt = (x: number) => Number(x.toPrecision(3)).toString();
  const head = (key: keyof Row, label: string) => <th onClick={() => setSortKey(key)}>{label}{sortKey === key ? ' ↓' : ''}</th>;
  return (
    <section className={`roitable card ${open ? 'open' : ''}`}>
      <h3 onClick={() => set({ roiTableOpen: !open })}>Структуры {open ? '▾' : '▸'}</h3>
      {open && (
        <>
          <label>целевая <select value={targetRoi} onChange={(e) => set({ targetRoi: e.target.value })}>
            {rows.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
          </select></label>
          <div className="tablewrap"><table>
            <thead><tr><th>структура</th>{head('mean','mean')}{head('p95','p95')}{head('p99','p99')}{head('max','max')}{head('pct','% цел.')}<th title="E_n усреднена по всей извилине: гребни и стенки борозд частично компенсируются; смотри также |E| и долю анодного направления">{display.quantity === 'J' ? 'J_n' : 'E_n'} mean</th><th>% анод.</th></tr></thead>
            <tbody>{sorted.map((r) => (
              <tr key={r.key} onClick={() => set({ roiVisible: { ...roiVisible, [r.key]: true } })}>
                <td title={r.key === 'pituitary' ? 'В 6-тканевой модели область турецкого седла размечена как ликвор; J оценён через проводимость серого вещества' : undefined}>{r.name}</td><td>{fmt(r.mean)}</td><td>{fmt(r.p95)}</td><td>{fmt(r.p99)}</td><td>{fmt(r.max)}</td><td>{r.pct.toFixed(0)}%</td>
                <td>{display.component === 'ac' ? '—' : (r.enMean === undefined ? '—' : fmt(r.enMean))}</td><td>{display.component === 'ac' ? '—' : (r.anodic === undefined ? '—' : `${r.anodic.toFixed(0)}%`)}</td>
              </tr>))}</tbody>
          </table></div>
          <div className="small">Единицы: {unit}; величины масштабированы на текущий ток/метрику. Клик по строке включает структуру в 3D.</div>
        </>
      )}
    </section>
  );
}
