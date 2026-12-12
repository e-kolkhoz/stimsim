import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';
import { useStore } from './ui/store';

(window as unknown as { __stimsim: typeof useStore }).__stimsim = useStore;

createRoot(document.getElementById('root')!).render(
  <StrictMode><App /></StrictMode>,
);
