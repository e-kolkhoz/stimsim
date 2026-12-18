import { useState } from 'react';
import { encodeMaskRle, maskFromElectrodeSpec } from '../core/electrodeMask';
import { HF_TRNS_CREST_DEFAULT, signalMetrics } from '../core/signal';
import type { ElectrodeSpec } from '../core/types';
import { runSolve } from './controller';
import { ElectrodeMaskModal, MaskThumbnail } from './ElectrodeMaskModal';
import { formatProbeReadout } from './probe';
import { useStore } from './store';

function ElectrodeEditor({ index }: { index: 0 | 1 }) {
  const model = useStore((s) => s.model);
  const montage = useStore((s) => s.montage);
  const setMontage = useStore((s) => s.setMontage);
  const area = useStore((s) => s.result.stats?.areas[index]);
  const [editorOpen, setEditorOpen] = useState(false);
  const e = montage.electrodes[index];
  const update = (patch: Partial<ElectrodeSpec>) => {
    const electrodes = [...montage.electrodes] as typeof montage.electrodes;
    electrodes[index] = { ...electrodes[index], ...patch };
    setMontage({ ...montage, electrodes });
  };
  const sig = signalMetrics(montage);
  const polarityMark = montage.polarity_swapped ? (index === 0 ? '(−)' : '(+)') : (index === 0 ? '(+)' : '(−)');
  const displayCurrent = montage.mode === 'hf_trns' ? sig.acRms : Math.abs(sig.dc);
  const density = area ? displayCurrent / (area * 1e4) : undefined;
  const electrodeColor = montage.mode === 'hf_trns' ? '#e58a22' : (index === (montage.polarity_swapped ? 1 : 0) ? '#c93b32' : '#2e67c8');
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
        <select value={e.shape} onChange={(x) => {
          const shape = x.target.value as ElectrodeSpec['shape'];
          if (shape === 'custom') {
            update({ shape, mask: e.mask ?? encodeMaskRle(maskFromElectrodeSpec(e)) });
            setEditorOpen(true);
          } else update({ shape });
        }}>
          <option value="circle">круг</option>
          <option value="rect">прямоугольник</option>
          <option value="custom">свой (редактор)</option>
        </select>
      </label>
      {e.shape === 'circle' ? (
        <label>Диаметр, мм <input type="number" value={e.d_mm ?? 20} onChange={(x) => update({ d_mm: +x.target.value })} /></label>
      ) : e.shape === 'rect' ? (
        <div className="row2">
          <label>Ширина, мм <input type="number" value={e.w_mm ?? 50} onChange={(x) => update({ w_mm: +x.target.value })} /></label>
          <label>Высота, мм <input type="number" value={e.h_mm ?? 50} onChange={(x) => update({ h_mm: +x.target.value })} /></label>
        </div>
      ) : null}
      <div className="rot-row">
        {e.shape === 'custom' && <MaskThumbnail spec={e} color={electrodeColor} />}
        <button onClick={() => setEditorOpen(true)}>Редактор формы…</button>
      </div>
      <div className="buttons">
        <button onClick={() => update({ shape: 'circle', d_mm: 20 })}>Ø20</button>
        <button onClick={() => update({ shape: 'circle', d_mm: 32 })}>Ø32</button>
        <button onClick={() => update({ shape: 'rect', w_mm: 50, h_mm: 50 })}>50×50</button>
        <button onClick={() => update({ shape: 'rect', w_mm: 25, h_mm: 50 })}>25×50</button>
      </div>
      <label>Поворот, °
        <div className="rot-row">
          <input type="number" min="0" max="360" step="1" value={e.rot_deg} onChange={(x) => update({ rot_deg: Math.max(0, Math.min(360, +x.target.value)) })} />
          <input type="range" min="0" max="360" step="1" value={e.rot_deg} onChange={(x) => update({ rot_deg: +x.target.value })} />
        </div>
        <div className="buttons">{[0, 45, 90, 180].map((x) => <button key={x} onClick={() => update({ rot_deg: x })}>{x}°</button>)}</div>
      </label>
      <label>Контакт
        <select value={e.contact} onChange={(x) => update({ contact: x.target.value as 'sponge' | 'gel' })}>
          <option value="sponge">солевая губка</option>
          <option value="gel">гидрогель</option>
        </select>
      </label>
      <div className="small" title="Справочные ориентиры из литературы, не норма безопасности">
        площадь: {area ? `${(area * 1e6).toFixed(1)} мм²` : '—'} ·{' '}
        {montage.mode === 'tdcs' ? 'I/S' : 'I_rms/S'}: <span className={density && density > 0.3 ? 'dens-red' : density && density > 0.1 ? 'dens-amber' : ''}>{density ? `${density.toFixed(3)} мА/см²` : '—'}</span>
        {montage.mode === 'hf_trns' && area && <><br/>I_peak/S: {(sig.acPeak / (area * 1e4)).toFixed(3)} мА/см²</>}
      </div>
      {editorOpen && <ElectrodeMaskModal index={index} onClose={() => setEditorOpen(false)} />}
    </section>
  );
}

export function LeftPanel() {
  const montage = useStore((s) => s.montage);
  const setMontage = useStore((s) => s.setMontage);
  const presets = useStore((s) => s.presets);
  const presetId = useStore((s) => s.presetId);
  const setStore = useStore((s) => s.set);
  const auto = useStore((s) => s.autoSolve);
  const skinSurface = useStore((s) => s.skinSurface);
  const busy = useStore((s) => s.busySince !== undefined);
  const overlapWarning = useStore((s) => s.result.stats?.overlapWarning);
  const set = useStore((s) => s.set);
  const k = montage.crest_factor;
  const sig = signalMetrics(montage);
  const peak = sig.acPeak;
  const activePreset = presets.find((p) => p.id === presetId);
  const presetModified = !!activePreset && JSON.stringify(activePreset.montage) !== JSON.stringify(montage);
  return (
    <aside className="panel left">
      <h2>Монтаж</h2>
      <section className="card">
        <label>Пресет
          <select value={presetId ?? ''} onChange={(x) => {
            const p = presets.find((q) => q.id === x.target.value);
            if (p) { setMontage(structuredClone(p.montage)); setStore({ presetId: p.id }); }
          }}>
            <option value=''>—</option>
            {presets.map((p) => <option key={p.id} value={p.id}>{p.name_ru}{p.id === presetId && presetModified ? ' (изменено)' : ''}</option>)}
          </select>
        </label>
        <button onClick={() => { const p = presets.find((q) => q.id === presetId) ?? presets[0]; if (p) setMontage(structuredClone(p.montage)); }}>Сброс к пресету</button>
        {presetModified && <div className="small">Параметры монтажа изменены вручную.</div>}
        {presetId && presets.find((p) => p.id === presetId)?.note_ru && <div className="small">{presets.find((p) => p.id === presetId)?.note_ru}</div>}
      </section>
      <ElectrodeEditor index={0} />
      <ElectrodeEditor index={1} />
      {overlapWarning && <div className="overlapwarn">{overlapWarning}</div>}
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
        <button className="primary" disabled={!skinSurface || busy} onClick={() => runSolve(true)}>Рассчитать</button>
      </section>
      <section className="card">
        <h3>Воспроизводимость</h3>
        <button onClick={() => navigator.clipboard.writeText(location.href)}>Скопировать ссылку</button>{' '}
        <button onClick={() => {
          const st = useStore.getState();
          const sig = signalMetrics(st.montage);
          const payload = {
            stamp: { app: 'stimsim', model: st.model?.manifest.model_version, solver: st.solverVersion, date: new Date().toISOString() },
            montage: st.montage,
            signal: { dc: sig.dc, ac_rms: sig.acRms, ac_peak: sig.acPeak, ac_p2p: sig.acP2p },
            electrodes: st.montage.electrodes.map((e, i) => {
              const a = st.result.stats?.areas[i];
              const cur = st.montage.mode === 'hf_trns' ? sig.acRms : Math.abs(sig.dc);
              return { landmark: e.landmark, area_mm2: a ? a * 1e6 : null, i_over_s: a ? cur / (a * 1e4) : null };
            }),
            roi_table_basis: { roiStatsE: st.result.roiStatsE ? Array.from(st.result.roiStatsE) : null, roiStatsJ: st.result.roiStatsJ ? Array.from(st.result.roiStatsJ) : null },
            display: st.display,
          };
          const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
          const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'stimsim-result.json'; a.click(); URL.revokeObjectURL(a.href);
        }}>Сохранить результат (JSON)</button>
      </section>

    </aside>
  );
}

export function RightPanel() {
  const display = useStore((s) => s.display);
  const montage = useStore((s) => s.montage);
  const setDisplay = useStore((s) => s.setDisplay);
  const setSlice = useStore((s) => s.setSlice);
  const bbox = useStore((s) => s.bbox);
  const probe = useStore((s) => s.probe);
  const model = useStore((s) => s.model);
  const roiVisible = useStore((s) => s.roiVisible);
  const cortexVisible = useStore((s) => s.cortexVisible);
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
          <select value={display.component} onChange={(x) => setDisplay({ component: x.target.value as 'dc_signed' | 'dc_abs' | 'ac' | 'ac_normal' })}>
            <option value="dc_signed">DC знаковая (нормаль)</option><option value="dc_abs">DC модуль</option><option value="ac">AC модуль</option><option value="ac_normal">AC нормаль |n|</option>
          </select>
        </label>
        {display.component === 'dc_signed' && <div className="small">На коре — нормаль к складкам (вход/выход). На мозжечке и подкорке — оценка по сглаженной оболочке (детализация складок недостаточна; не трактуется как возбуждение/торможение).</div>}
        {display.component === 'ac_normal' && <div className="small">Проекция |E_n| / |J_n| на нормаль (ориентация пирамидных нейронов). Тангенциальные аксоны и дендриты также чувствуют полное поле («AC модуль»); на подкорке — оценка по оболочке.</div>}
        {(display.component === 'ac' || display.component === 'ac_normal') && (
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
        <label className="check"><input type="checkbox" checked={display.smoothCortex} onChange={(x) => setDisplay({ smoothCortex: x.target.checked })} /> сглаживание коры</label>
        <label>кожа α <input type="range" min="0" max="1" step="0.05" value={display.skinOpacity} onChange={(x) => setDisplay({ skinOpacity: +x.target.value })} /></label>
      </section>
      <section className="card">
        <h3>Проба</h3>
        {probe && Number.isFinite(probe.tissueId) ? (
          <div className="probe">
            {(() => {
              const r = formatProbeReadout(probe, montage, display.jUnit);
              const fmt = (x: number) => (x === 0 ? '0' : Number(x.toPrecision(3)).toString());
              const fmtSigned = (x: number) => `${x >= 0 ? '+' : '−'}${fmt(Math.abs(x))}`;
              return (
                <>
                  <b>{probe.targetName}</b>
                  {probe.zoneName && <span className="probe-zone probe-link" onMouseEnter={() => probe.zoneKey && set({ hoveredRoiKey: probe.zoneKey })} onMouseLeave={() => { if (useStore.getState().hoveredRoiKey === probe.zoneKey) set({ hoveredRoiKey: undefined }); }}>{probe.zoneName}{probe.zoneNameEn && <span className="roi-en"> · {probe.zoneNameEn}</span>}</span>}
                  {!probe.zoneName && probe.zoneNameEn && <span className="probe-zone roi-en probe-link" onMouseEnter={() => probe.zoneKey && set({ hoveredRoiKey: probe.zoneKey })} onMouseLeave={() => { if (useStore.getState().hoveredRoiKey === probe.zoneKey) set({ hoveredRoiKey: undefined }); }}>{probe.zoneNameEn}</span>}
                  {probe.functionalZoneName && <span className="probe-func probe-link" title="Анатомическое приближение, не индивидуальный функциональный центр" onMouseEnter={() => probe.functionalZoneKey && set({ hoveredRoiKey: probe.functionalZoneKey })} onMouseLeave={() => { if (useStore.getState().hoveredRoiKey === probe.functionalZoneKey) set({ hoveredRoiKey: undefined }); }}>Маска: {probe.functionalZoneName}{probe.functionalZoneNameEn ? ` (${probe.functionalZoneNameEn})` : ''}</span>}
                  {r.mode === 'tdcs' ? (
                    <>
                      <span>|J| (DC/RMS): <b>{fmt(r.jAbs)} {r.jUnitLabel}</b></span>
                      {r.jSigned !== undefined && <span>J_n: <b className={r.jSigned >= 0 ? 'probe-pos' : 'probe-neg'}>{fmtSigned(r.jSigned)} {r.jUnitLabel}</b> ({r.jSigned >= 0 ? 'вход' : 'выход'}){probe.normalKind === 'envelope' && <em title="Нормаль к сглаженной оболочке структуры: отражает вход/выход тока через форму, а не ориентацию нейронов"> (по оболочке)</em>}</span>}
                      <span>|E| (DC/RMS): {fmt(r.eAbs)} В/м</span>
                      {r.eSigned !== undefined && <span>E_n: {fmtSigned(r.eSigned)} В/м{probe.normalKind === 'envelope' && <em title="Нормаль к сглаженной оболочке структуры: отражает вход/выход тока через форму, а не ориентацию нейронов"> (по оболочке)</em>}</span>}
                    </>
                  ) : (
                    <>
                      <span>|J| RMS: <b>{fmt(r.jRms)} {r.jUnitLabel}</b> · peak {fmt(r.jPeak)}</span>
                      <span>|E| RMS: {fmt(r.eRms)} В/м · peak {fmt(r.ePeak)}</span>
                      {r.jNRms !== undefined && <span>|J_n| RMS: <b>{fmt(r.jNRms)} {r.jUnitLabel}</b> · peak {fmt(r.jNPeak!)}{probe.normalKind === 'envelope' && <em> (по оболочке)</em>}</span>}
                      {r.eNRms !== undefined && <span>|E_n| RMS: {fmt(r.eNRms)} В/м · peak {fmt(r.eNPeak!)}{probe.normalKind === 'envelope' && <em> (по оболочке)</em>}</span>}
                    </>
                  )}
                  {probe.nearestLandmarks.length > 0 && <span className="small">Рядом: {probe.nearestLandmarks.map((l) => `${l.name} (${Math.round(l.distMm)} мм)`).join(', ')}</span>}
                  <span className="small">{tissue?.name_ru ?? `ткань ${probe.tissueId}`} · MNI ({probe.point.map((v) => Math.round(v)).join(', ')}) мм</span>
                </>
              );
            })()}
          </div>
        ) : <div className="small">Кликните по мозгу, структуре или срезу.</div>}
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
        <div className="small">В режимах «DC знаковая» и «AC нормаль» плоский срез показывает модуль в серой шкале: нормаль поверхности в плоскости не определена.</div>
      </section>
      {model && model.manifest.rois.length > 0 && (
        <section className="card">
          <h3>Структуры в 3D</h3>
          <label className="check">
            <input type="checkbox" checked={cortexVisible.left} onChange={(x) => set({ cortexVisible: { ...cortexVisible, left: x.target.checked } })} />
            Левое полушарие
          </label>
          <label className="check">
            <input type="checkbox" checked={cortexVisible.right} onChange={(x) => set({ cortexVisible: { ...cortexVisible, right: x.target.checked } })} />
            Правое полушарие
          </label>
          {model.manifest.rois.filter((r) => r.group === 'subcortical').map((r) => (
            <label key={r.key} className="check" title={r.name_en} onMouseEnter={() => set({ hoveredRoiKey: r.key })} onMouseLeave={() => { if (useStore.getState().hoveredRoiKey === r.key) set({ hoveredRoiKey: undefined }); }}>
              <input type="checkbox" checked={roiVisible[r.key] ?? true} onChange={(x) => set({ roiVisible: { ...roiVisible, [r.key]: x.target.checked } })} />
              <span style={{ color: r.color }}>●</span> {r.name_ru}
            </label>
          ))}
        </section>
      )}
    </aside>
  );
}
