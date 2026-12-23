const CSS = `
.flw { display: flex; flex-direction: column; gap: 10px; height: 100%; padding: 14px; overflow: auto;
  background: #111114; color: #e8ebf2; font: 13px/1.45 'Segoe UI', system-ui, sans-serif; text-align: left; }
.flw * { box-sizing: border-box; }
.flw [hidden] { display: none !important; }
.flw h3 { margin: 10px 0 0; font-size: 14px; font-weight: 600; color: inherit; }
.flw p { margin: 0; color: #aab3c5; }
.flw input:not([type=checkbox], [type=range]), .flw select, .flw textarea { width: 100%; min-width: 0; margin: 0; padding: 8px 10px;
  background: #0b0b0e; color: #e8ebf2; border: 1px solid #3a3a42; border-radius: 6px; font: inherit; color-scheme: dark; }
.flw input[type=range] { width: 100%; margin: 4px 0; }
.flw input[type=checkbox] { width: 16px; height: 16px; margin: 0; flex: none; }
.flw button { padding: 8px 12px; background: #1d4ed8; color: #fff; border: 0; border-radius: 6px; font: inherit; cursor: pointer; }
.flw button.quiet { background: transparent; border: 1px solid #3a3a42; color: #cfd6e6; }
.flw button.danger { color: #ff9b9b; }
.flw button:disabled { opacity: .5; cursor: default; }
.flw :focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
.flw-account, .flw-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.flw-tabs { display: flex; border-bottom: 1px solid #2a2a30; }
.flw .flw-tab { flex: 1; padding: 8px 2px; background: none; border-radius: 0; color: #aab3c5; border-bottom: 2px solid transparent; }
.flw .flw-tab[aria-pressed=true] { color: #fff; border-color: #60a5fa; }
.flw-page { display: flex; flex-direction: column; gap: 10px; }
.flw-page > button { align-self: flex-start; }
.flw-status { color: #aab3c5; overflow-wrap: anywhere; }
.flw-status.error { color: #ff9b9b; }
.flw-notice { padding: 8px 10px; background: #3a2c07; color: #ffd98a; border-radius: 6px; }
.flw-notice a { color: inherit; }
.flw-status:empty, .flw-notice:empty { display: none; }
.flw-line { display: flex; gap: 8px; }
.flw-field { display: flex; flex-direction: column; gap: 4px; }
.flw-field label { color: #aab3c5; }
.flw-check { display: flex; align-items: center; gap: 8px; cursor: pointer; overflow-wrap: anywhere; }
.flw-buttons { display: flex; flex-wrap: wrap; gap: 8px; }
.flw-buttons:not(:has(> :not([hidden]))) { display: none; }
.flw [data-empty]:empty::after { content: attr(data-empty); color: #aab3c5; }
.flw-layer { display: flex; flex-direction: column; gap: 8px; padding: 10px 0; border-bottom: 1px solid #2a2a30; }
.flw-layer details > :not(summary) { margin-top: 8px; }
.flw summary { cursor: pointer; color: #cfd6e6; }
.flw-list { list-style: none; margin: 0; padding: 0; max-height: 40vh; overflow: auto; }
.flw-list li { padding: 6px 4px; border-bottom: 1px solid #242424; }
.flw-result { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.flw .flw-item { width: 100%; padding: 2px 0; background: none; color: inherit; text-align: left; border-radius: 0; }
.flw dl { display: grid; grid-template-columns: minmax(80px, auto) 1fr; gap: 4px 12px; margin: 10px 0; }
.flw dt { color: #aab3c5; }
.flw dd { margin: 0; overflow-wrap: anywhere; }
.flw form:not(.flw-line) { display: flex; flex-direction: column; gap: 10px; margin-top: 10px; }
.flw-foot { margin-top: auto; }
.flw-foot:empty { display: none; }
.flw-overlay { position: absolute; left: 0; top: 0; pointer-events: none; }
body.flw-picking * { cursor: crosshair !important; }
.flw-card { position: fixed; left: 72px; top: 72px; z-index: 10000; width: min(320px, calc(100vw - 16px)); height: auto;
  max-height: min(460px, calc(100vh - 16px)); border: 1px solid #3a3a42; border-radius: 8px; box-shadow: 0 6px 24px rgba(0,0,0,.5); }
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
