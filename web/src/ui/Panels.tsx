import { HF_TRNS_CREST_DEFAULT, signalMetrics } from '../core/signal';
import type { ElectrodeSpec } from '../core/types';
import { runSolve } from './controller';
import { useStore } from './store';

function ElectrodeEditor({ index }: { index: 0 | 1 }) {
  const model = useStore((s) => s.model);
  const montage = useStore((s) => s.montage);
  const setMontage = useStore((s) => s.setMontage);
  const area = useStore((s) => s.result.stats?.areas[index]);
  const e = montage.electrodes[index];
  const update = (patch: Partial<ElectrodeSpec>) => {
    const electrodes = [...montage.electrodes] as typeof montage.electrodes;
    electrodes[index] = { ...electrodes[index], ...patch };
    setMontage({ ...montage, electrodes });
  };
  const sig = signalMetrics(montage);
  const polarityMark = montage.polarity_swapped ? (index === 0 ? '(−)' : '(+)') : (index === 0 ? '(+)' : '(−)');
  const displayCurrent = montage.mode === 'hf_trns' ? sig.acPeak : Math.abs(sig.dc);
  const density = area ? displayCurrent / (area * 1e4) : undefined;
  return (
    <section className="card">
      <h3>Электрод {index + 1} {polarityMark}</h3>
      <label>Точка
        <select value={e.landmark} onChange={(x) => update({ landmark: x.target.value })}>
          {(() => {
            const ls = model?.manifest.landmarks ?? [];
            const grouped = ls.some((l) => l.group);
            if (!grouped) return ls.map((l) => <option key={l.name} value={l.name}>{l.name}</option>);
            const groups: [string, typeof ls][] = [
              ['10-20', ls.filter((l) => l.system === '10-20')],
              ['10-10 (остальные)', ls.filter((l) => l.group !== 'extracephalic' && l.system !== '10-20')],
              ['Экстрацефальные', ls.filter((l) => l.group === 'extracephalic')],
            ];
            return groups.filter(([, a]) => a.length).map(([name, a]) => (
              <optgroup key={name} label={name}>{a.map((l) => <option key={l.name} value={l.name}>{l.name_ru ? `${l.name} — ${l.name_ru}` : l.name}</option>)}</optgroup>
            ));
          })()}
        </select>
      </label>
      <label>Форма
        <select value={e.shape} onChange={(x) => update({ shape: x.target.value as 'circle' | 'rect' })}>
          <option value="circle">круг</option>
          <option value="rect">прямоугольник</option>
        </select>
      </label>
      {e.shape === 'circle' ? (
        <label>Диаметр, мм <input type="number" value={e.d_mm ?? 20} onChange={(x) => update({ d_mm: +x.target.value })} /></label>
      ) : (
        <div className="row2">
          <label>Ширина, мм <input type="number" value={e.w_mm ?? 50} onChange={(x) => update({ w_mm: +x.target.value })} /></label>
          <label>Высота, мм <input type="number" value={e.h_mm ?? 50} onChange={(x) => update({ h_mm: +x.target.value })} /></label>
        </div>
      )}
      <div className="buttons">
        <button onClick={() => update({ shape: 'circle', d_mm: 20 })}>Ø20</button>
        <button onClick={() => update({ shape: 'circle', d_mm: 32 })}>Ø32</button>
        <button onClick={() => update({ shape: 'rect', w_mm: 50, h_mm: 50 })}>50×50</button>
        <button onClick={() => update({ shape: 'rect', w_mm: 25, h_mm: 50 })}>25×50</button>
      </div>
      <label>Поворот
        <select value={e.rot_deg} onChange={(x) => update({ rot_deg: +x.target.value })}>
          <option value={0}>0°</option>
          <option value={90}>90°</option>
        </select>
      </label>
      <label>Контакт
        <select value={e.contact} onChange={(x) => update({ contact: x.target.value as 'sponge' | 'gel' })}>
          <option value="sponge">солевая губка</option>
          <option value="gel">гидрогель</option>
        </select>
      </label>
      <div className="small">площадь: {area ? `${(area * 1e6).toFixed(1)} мм²` : '—'} · I/S: {density ? `${density.toFixed(3)} мА/см²` : '—'}</div>
    </section>
  );
}

export function LeftPanel() {
  const montage = useStore((s) => s.montage);
  const setMontage = useStore((s) => s.setMontage);
  const auto = useStore((s) => s.autoSolve);
  const set = useStore((s) => s.set);
  const k = montage.crest_factor;
  const sig = signalMetrics(montage);
  const peak = sig.acPeak;
  return (
    <aside className="panel left">
      <h2>Монтаж</h2>
      <ElectrodeEditor index={0} />
      <ElectrodeEditor index={1} />
      <section className="card">
        <h3>Сигнал</h3>
        <label>Режим
          <select value={montage.mode} onChange={(x) => setMontage({ ...montage, mode: x.target.value as 'tdcs' | 'hf_trns' })}>
            <option value="tdcs">tDCS</option>
            <option value="hf_trns">hf-tRNS</option>
          </select>
        </label>
        <div className="row2">
          <label>Ток, мА <input type="number" step="0.1" value={montage.current_mA} onChange={(x) => setMontage({ ...montage, current_mA: +x.target.value })} /></label>
          {montage.mode === 'hf_trns' && (
            <label>ед.
              <select value={montage.current_unit} onChange={(x) => setMontage({ ...montage, current_unit: x.target.value as 'peak' | 'p2p' | 'rms' })}>
                <option value="peak">peak</option><option value="p2p">p2p</option><option value="rms">RMS</option>
              </select>
            </label>
          )}
        </div>
        {montage.mode === 'hf_trns' && (
          <>
            <label>crest factor <input type="number" step="0.001" value={k} onChange={(x) => setMontage({ ...montage, crest_factor: +x.target.value || HF_TRNS_CREST_DEFAULT })} /></label>
            <div className="small">peak {peak.toFixed(3)} мА · RMS {(peak / k).toFixed(3)} мА · p2p {(peak * 1.921).toFixed(3)} мА</div>
          </>
        )}
        {montage.mode === 'tdcs' && <button onClick={() => setMontage({ ...montage, polarity_swapped: !montage.polarity_swapped })}>Сменить полярность</button>}
        <label className="check"><input type="checkbox" checked={auto} onChange={(x) => set({ autoSolve: x.target.checked })} /> авто-пересчёт</label>
        <button className="primary" onClick={runSolve}>Рассчитать</button>
      </section>
      <section className="card small">О модели — появится на этапе 4.</section>
    </aside>
  );
}

export function RightPanel() {
  const display = useStore((s) => s.display);
  const setDisplay = useStore((s) => s.setDisplay);
  const setSlice = useStore((s) => s.setSlice);
  const bbox = useStore((s) => s.bbox);
  const probe = useStore((s) => s.probe);
  const model = useStore((s) => s.model);
  const roiVisible = useStore((s) => s.roiVisible);
  const set = useStore((s) => s.set);
  const tissue = probe && model?.manifest.tissues.find((t) => t.id === Math.round(probe.tissueId));
  return (
    <aside className="panel right">
      <h2>Отображение</h2>
      <section className="card">
        <div className="row2">
          <label>Величина
            <select value={display.quantity} onChange={(x) => setDisplay({ quantity: x.target.value as 'J' | 'E' })}>
              <option value="J">J</option><option value="E">E</option>
            </select>
          </label>
          {display.quantity === 'J' && (
            <label>ед.
              <select value={display.jUnit} onChange={(x) => setDisplay({ jUnit: x.target.value as 'A_m2' | 'mA_cm2' })}>
                <option value="mA_cm2">мА/см²</option><option value="A_m2">А/м²</option>
              </select>
            </label>
          )}
        </div>
        <label>Компонента
          <select value={display.component} onChange={(x) => setDisplay({ component: x.target.value as 'dc_signed' | 'dc_abs' | 'ac' })}>
            <option value="dc_signed">DC знаковая</option><option value="dc_abs">DC модуль</option><option value="ac">AC</option>
          </select>
        </label>
        {display.component === 'ac' && (
          <label>AC метрика
            <select value={display.acMetric} onChange={(x) => setDisplay({ acMetric: x.target.value as 'rms' | 'peak' | 'p2p' })}>
              <option value="rms">RMS</option><option value="peak">peak</option><option value="p2p">p2p</option>
            </select>
          </label>
        )}
        <label>Шкала
          <select value={display.scaleMode} onChange={(x) => setDisplay({ scaleMode: x.target.value as 'auto_p99' | 'manual' })}>
            <option value="auto_p99">авто p99</option><option value="manual">ручная</option>
          </select>
        </label>
        {display.scaleMode === 'manual' && <label>макс. <input type="number" step="0.01" value={display.scaleMax} onChange={(x) => setDisplay({ scaleMax: +x.target.value })} /></label>}
        <label>кора α <input type="range" min="0.1" max="1" step="0.05" value={display.cortexOpacity} onChange={(x) => setDisplay({ cortexOpacity: +x.target.value })} /></label>
        <label>кожа α <input type="range" min="0" max="1" step="0.05" value={display.skinOpacity} onChange={(x) => setDisplay({ skinOpacity: +x.target.value })} /></label>
      </section>
      <section className="card">
        <h3>Срезы</h3>
        {(['x', 'y', 'z'] as const).map((a, i) => (
          <div key={a} className="slice">
            <label className="check"><input type="checkbox" checked={display.slices[a].enabled} onChange={(x) => setSlice(a, { enabled: x.target.checked })} /> {a.toUpperCase()}</label>
            <input type="range" min={bbox.min[i]} max={bbox.max[i]} step="0.5" value={display.slices[a].offset} onChange={(x) => setSlice(a, { offset: +x.target.value })} />
            <span>{display.slices[a].offset.toFixed(1)}</span>
          </div>
        ))}
        <button onClick={() => setDisplay({ sliceFlip: !display.sliceFlip })}>Перевернуть сторону отсечения</button>
        <div className="small">На плоском срезе знаковая компонента показана модулем: нормаль коры в плоскости не определена.</div>
      </section>
      {model && model.manifest.rois.length > 0 && (
        <section className="card">
          <h3>Подкорка</h3>
          {model.manifest.rois.filter((r) => r.group !== 'кора' && r.group !== 'cortex').map((r) => (
            <label key={r.key} className="check">
              <input type="checkbox" checked={roiVisible[r.key] ?? false} onChange={(x) => set({ roiVisible: { ...roiVisible, [r.key]: x.target.checked } })} />
              <span style={{ color: r.color }}>●</span> {r.name_ru}
            </label>
          ))}
        </section>
      )}
      <section className="card">
        <h3>Probe</h3>
        {probe && Number.isFinite(probe.tissueId) ? (
          <div className="probe">
            <b>{tissue?.name_ru ?? `ткань ${probe.tissueId}`}</b>
            <span>φ {probe.phi.toFixed(5)} В</span>
            <span>|E| {probe.eMag.toFixed(4)} В/м</span>
            <span>|J| {probe.jMag.toFixed(4)} А/м²</span>
            {probe.eN !== undefined && <span>E_n {probe.eN.toFixed(4)} В/м</span>}
          </div>
        ) : <div className="small">Кликните по коре, оболочке или срезу.</div>}
      </section>
    </aside>
  );
}
