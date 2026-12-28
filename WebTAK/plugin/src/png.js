const MAX_ICON_CHARS = 2 * 1024 * 1024;

/** True when base64 text is a PNG of a sane size. Same rule as CloudTAK's autoIconset.ts. */
export function isPlausiblePng(base64) {
  if (base64.length > MAX_ICON_CHARS) return false;
  try {
    const head = atob(base64.slice(0, 16));
    return head.charCodeAt(0) === 0x89 && head.slice(1, 4) === 'PNG';
  } catch { return false; }
}
