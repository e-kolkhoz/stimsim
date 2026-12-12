import { useState } from 'react';
import { marked } from 'marked';
import methodology from '../../docs/METHODOLOGY.md?raw';
import about from '../../docs/ABOUT.md?raw';

const intro = 'StimSim считает распределение электрического поля и плотности тока в усреднённой модели головы (ICBM-NY) при транскраниальной электростимуляции. Это инструмент для понимания физики и первичной проверки гипотез, а не медицинское изделие и не источник окончательной истины. Модель не знает твою голову: толщина черепа, объём ликвора и положение электродов индивидуальны, и абсолютные значения могут отличаться в разы; относительные сравнения монтажей на одной модели надёжнее. Симулятор считает поле, а не эффект: механизмы tDCS и tRNS, пластичность и безопасность кожи лежат вне модели. Инструмент не предназначен для планирования стимуляции детей и подростков. Любые решения о собственной стимуляции пользователь принимает сам и под свою ответственность. Подробнее — «О модели» и «Методология».';

function md(text: string) {
  const html = marked.parse(text, { async: false, gfm: true }) as string;
  return html.replace(/<a href=/g, '<a target="_blank" rel="noopener noreferrer" href=');
}

export function Modals() {
  const [first, setFirst] = useState(() => !localStorage.getItem('stimsim-disclaimer-v1'));
  const [page, setPage] = useState<''|'about'|'method'>('');
  return <>
    <nav className="topdocs"><button onClick={() => setPage('about')}>О модели</button><button onClick={() => setPage('method')}>Методология</button></nav>
    {first && <div className="modalback"><div className="modal"><h2>Перед началом</h2><p>{intro}</p><button onClick={() => { localStorage.setItem('stimsim-disclaimer-v1','1'); setFirst(false); }}>Понятно</button></div></div>}
    {page && <div className="modalback" onClick={() => setPage('')}><div className="modal docs" onClick={(e) => e.stopPropagation()}><button className="close" onClick={() => setPage('')}>×</button><div dangerouslySetInnerHTML={{ __html: md(page === 'about' ? about : methodology) }} /></div></div>}
  </>;
}
