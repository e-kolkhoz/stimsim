import { useCallback, useEffect, useRef, useState } from 'react';
import { APP_VERSION, BUILD_DATE, GIT_SHA } from './version';
import { initApp, runSolve } from './ui/controller';
import { encodeShare } from './core/share';
import { LeftPanel, RightPanel } from './ui/Panels';
import { RoiTable } from './ui/RoiTable';
import { Modals, type DocPage } from './Modals';
import { useStore } from './ui/store';
import { ColorBar } from './viz/ColorBar';
import { Scene } from './viz/Scene';

const VIEWS: Record<string, [number, number, number]> = {
  'спереди': [0, 300, 0],
  'сзади': [0, -300, 0],
  'слева': [-300, 0, 0],
  'справа': [300, 0, 0],
  'сверху': [0, -30, 300],
};

type MobileDrawer = 'none' | 'left' | 'right';

function BusyOverlay() {
  const busySince = useStore((s) => s.busySince);
  const status = useStore((s) => s.status);
  const model = useStore((s) => s.model);
  const [, tick] = useState(0);
  useEffect(() => {
    if (busySince === undefined) return;
    const t = window.setInterval(() => tick((x) => x + 1), 200);
    return () => window.clearInterval(t);
  }, [busySince]);
  if (!model || busySince === undefined) return null;
  const sec = (performance.now() - busySince) / 1000;
  return (
    <div className="busyoverlay">
      <div className="busytext">{status} · {sec.toFixed(1)} с</div>
      <div className="busybar"><div className="busybar-inner" /></div>
    </div>
  );
}

export default function App() {
  const model = useStore((s) => s.model);
  const status = useStore((s) => s.status);
  const stats = useStore((s) => s.result.stats);
  const error = useStore((s) => s.error);
  const solverVersion = useStore((s) => s.solverVersion);
  const skinSurface = useStore((s) => s.skinSurface);
  const montage = useStore((s) => s.montage);
  const auto = useStore((s) => s.autoSolve);
  const busy = useStore((s) => s.busySince !== undefined);
  const [view, setView] = useState<[number, number, number] | null>(null);
  const [docPage, setDocPage] = useState<DocPage>('');
  const [mobileDrawer, setMobileDrawer] = useState<MobileDrawer>('none');
  const timer = useRef<number>();
  useEffect(() => { initApp().catch((e) => useStore.getState().set({ status: 'ошибка', error: String(e) })); }, []);
  const display = useStore((s) => s.display);
  const montageJson = JSON.stringify(montage);
  const displayJson = JSON.stringify(display);
  useEffect(() => {
    if (!model || !skinSurface || !auto) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { runSolve(); }, 300);
    return () => window.clearTimeout(timer.current);
  }, [montageJson, auto, model, skinSurface]);
  useEffect(() => {
    if (!model) return;
    const timer = window.setTimeout(() => {
      const enc = encodeShare(montage, display);
      history.replaceState(null, '', `#m=${enc}`);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [montageJson, displayJson, model, montage, display]);
  const setV = useCallback((name: string) => setView(VIEWS[name]), []);
  const toggleDrawer = (side: Exclude<MobileDrawer, 'none'>) => {
    setMobileDrawer((cur) => cur === side ? 'none' : side);
  };
  return (
    <div className="app">
      <div className={`paneldrawer left ${mobileDrawer === 'left' ? 'open' : ''}`}>
        <button className="drawerclose" aria-label="Закрыть панель" onClick={() => setMobileDrawer('none')}>×</button>
        <LeftPanel />
      </div>
      <Modals page={docPage} onClose={() => setDocPage('')} />
      <main className="viewport">
        <div className="canvas-wrap">
          {!model ? <div className="loading">{status || 'загрузка…'}</div> : <Scene view={view} />}
          <BusyOverlay />
          <div className="topbar">
            <div className="topbar-group topbar-actions">
              <button className="mobileonly" onClick={() => toggleDrawer('left')}>Монтаж</button>
              <button className="mobileonly" onClick={() => toggleDrawer('right')}>Вид</button>
              <button onClick={() => setDocPage('about')}>О модели</button>
              <button onClick={() => setDocPage('method')}>Методология</button>
              <a className="btnlink" href="https://github.com/e-kolkhoz/stimsim" target="_blank" rel="noopener noreferrer">GitHub</a>
              <a className="btnlink boosty" href="https://boosty.to/e-kolkhoz" target="_blank" rel="noopener noreferrer">Boosty</a>
            </div>
            <div className="topbar-group viewbuttons">
              {Object.keys(VIEWS).map((n) => <button key={n} onClick={() => setV(n)}>{n}</button>)}
            </div>
          </div>
          <RoiTable />
          <ColorBar />
          <div className="statusbar">
            {status}{error ? ` · ${error}` : ''}{!busy && stats ? ` · ${stats.iterations} итер · невязка ${stats.residual.toExponential(2)} · solve ${stats.solveMs.toFixed(0)} мс · init ${stats.initMs.toFixed(0)} мс` : ''}
          </div>
        </div>
        <footer>
          stimsim {APP_VERSION}{import.meta.env.DEV ? '-dev' : ''}
          {import.meta.env.DEV && <span className="devtag">dev</span>}
          {' '}· model {model?.manifest.model_version ?? '—'} · solver {solverVersion} · {GIT_SHA} · {BUILD_DATE}
          {' '}· <a href="https://github.com/e-kolkhoz/stimsim" target="_blank" rel="noopener noreferrer">GitHub</a> · <a className="boosty" href="https://boosty.to/e-kolkhoz" target="_blank" rel="noopener noreferrer">Boosty</a>
        </footer>
      </main>
      <div className={`paneldrawer right ${mobileDrawer === 'right' ? 'open' : ''}`}>
        <button className="drawerclose" aria-label="Закрыть панель" onClick={() => setMobileDrawer('none')}>×</button>
        <RightPanel />
      </div>
      {mobileDrawer !== 'none' && <div className="drawerback" onClick={() => setMobileDrawer('none')} />}
    </div>
  );
}
