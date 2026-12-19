// Ragdojo web client entry point.
import './style.css';
import { initPhysics } from '../core/sim';
import { App } from './app';

const root = document.getElementById('root')!;
initPhysics().then(
  () => { new App(root); },
  err => {
    root.innerHTML = `<div style="padding:24px;font-family:system-ui;color:#fff">No se pudo cargar la física: ${String(err)}</div>`;
  },
);
