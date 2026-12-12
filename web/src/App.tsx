import { useCallback, useEffect, useRef, useState } from 'react';
import { APP_VERSION, BUILD_DATE, GIT_SHA } from './version';
import { initApp, runSolve } from './ui/controller';
import { encodeShare } from './core/share';
import { LeftPanel, RightPanel } from './ui/Panels';
import { RoiTable } from './ui/RoiTable';
import { Modals } from './Modals';
import { useStore } from './ui/store';
import { ColorBar } from './viz/ColorBar';
import { Scene } from './viz/Scene';

const VIEWS: Record<string, [number, number, number]> = {
  'спереди': [0, -300, 0],
  'сзади': [0, 300, 0],
  'слева': [-300, 0, 0],
  'справа': [300, 0, 0],
  'сверху': [0, -30, 300],
};

export default function App() {
  const model = useStore((s) => s.model);
  const status = useStore((s) => s.status);
  const stats = useStore((s) => s.result.stats);
  const error = useStore((s) => s.error);
  const solverVersion = useStore((s) => s.solverVersion);
  const montage = useStore((s) => s.montage);
  const auto = useStore((s) => s.autoSolve);
  const [view, setView] = useState<[number, number, number] | null>(null);
  const timer = useRef<number>();
  useEffect(() => { initApp().catch((e) => useStore.getState().set({ status: 'ошибка', error: String(e) })); }, []);
  const display = useStore((s) => s.display);
  const montageJson = JSON.stringify(montage);
  const displayJson = JSON.stringify(display);
  useEffect(() => {
    if (!model || !auto) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { runSolve(); }, 300);
    return () => window.clearTimeout(timer.current);
  }, [montageJson, auto, model]);
  useEffect(() => {
    if (!model) return;
    const timer = window.setTimeout(() => {
      const enc = encodeShare(montage, display);
      history.replaceState(null, '', `#m=${enc}`);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [montageJson, displayJson, model, montage, display]);
  const setV = useCallback((name: string) => setView(VIEWS[name]), []);
  return (
    <div className="app">
      <LeftPanel />
      <Modals />
      <main className="viewport">
        {!model ? <div className="loading">{status || 'загрузка…'}</div> : <Scene view={view} />}
        <div className="viewbuttons">
          {Object.keys(VIEWS).map((n) => <button key={n} onClick={() => setV(n)}>{n}</button>)}
        </div>
        <RoiTable />
        <ColorBar />
        <div className="statusbar">
          {status}{error ? ` · ${error}` : ''}{stats ? ` · ${stats.iterations} итер · невязка ${stats.residual.toExponential(2)} · solve ${stats.solveMs.toFixed(0)} мс · init ${stats.initMs.toFixed(0)} мс` : ''}
        </div>
        <div className="disclaimerline">Инструмент для генерации гипотез, не медицинское изделие. Абсолютные значения — оценка с погрешностью в разы.</div>
      <footer>
          stimsim {APP_VERSION}{import.meta.env.DEV ? '-dev' : ''}
          {import.meta.env.DEV && <span className="devtag">dev</span>}
          {' '}· model {model?.manifest.model_version ?? '—'} · solver {solverVersion} · {GIT_SHA} · {BUILD_DATE}
        </footer>
      </main>
      <RightPanel />
    </div>
  );
}
