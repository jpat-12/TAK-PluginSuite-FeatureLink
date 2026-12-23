const CSS = `
.flw { display: flex; flex-direction: column; gap: 10px; height: 100%; padding: 14px; overflow: auto;
  background: #111114; color: #e8ebf2; font: 13px/1.45 'Segoe UI', system-ui, sans-serif; }
.flw * { box-sizing: border-box; }
.flw form { display: flex; gap: 8px; }
.flw input { flex: 1; min-width: 0; padding: 8px 10px; background: #0b0b0e; color: inherit;
  border: 1px solid #3a3a42; border-radius: 6px; font: inherit; }
.flw button { padding: 8px 12px; background: #1d4ed8; color: #fff; border: 0; border-radius: 6px;
  font: inherit; cursor: pointer; }
.flw button.quiet { background: transparent; border: 1px solid #3a3a42; color: #cfd6e6; }
.flw button:disabled { opacity: .5; cursor: default; }
.flw :focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
.flw-account { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.flw-status { color: #aab3c5; }
.flw-status.error { color: #ff9b9b; }
.flw-map { display: block; width: 100%; aspect-ratio: 1; max-height: 45vh; background: #0b0b0e;
  border: 1px solid #2a2a30; border-radius: 6px; margin-bottom: 10px; }
.flw-map .selected { stroke: #fff; }
.flw-list { list-style: none; margin: 0; padding: 0; border-top: 1px solid #242424; }
.flw-list li { border-bottom: 1px solid #242424; }
.flw-list summary { padding: 8px 4px; cursor: pointer; }
.flw-list dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 12px; margin: 0; padding: 0 4px 10px; }
.flw-list dt { color: #aab3c5; }
.flw-list dd { margin: 0; overflow-wrap: anywhere; }
.flw-foot { margin-top: auto; }
.flw-float { position: fixed; right: 16px; bottom: 16px; z-index: 9999; width: min(380px, calc(100vw - 32px));
  height: min(640px, calc(100vh - 32px)); border: 1px solid #3a3a42; border-radius: 8px; overflow: hidden; }
.flw-launch { position: fixed; right: 16px; bottom: 16px; z-index: 9998; padding: 10px 14px; border: 0;
  border-radius: 8px; background: #1d4ed8; color: #fff; font: 13px system-ui, sans-serif; cursor: pointer; }
`;

export function addStyles() {
  if (document.getElementById('flw-styles')) return;
  const style = document.createElement('style');
  style.id = 'flw-styles';
  style.textContent = CSS;
  document.head.append(style);
}
