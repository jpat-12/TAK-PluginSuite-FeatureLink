// TAK items as TAK Server has them. WebTAK does not say how a plugin can read its map items, but TAK
// Server's own web API does, and a page inside WebTAK is already signed in to it. TAK Server only
// answers with items from the channels this user may see.
// Source: CotApi.java (GET /Marti/api/cot/sa) in the public TAK Server repository.
const number = (text) => { const n = Number(text); return text !== null && text !== '' && Number.isFinite(n) ? n : null; };
const UNKNOWN = 9999999; // CoT's way of saying "not known"

export function readEvent(event) {
  const point = event.querySelector('point');
  const [lat, lon] = [number(point?.getAttribute('lat') ?? null), number(point?.getAttribute('lon') ?? null)];
  const uid = event.getAttribute('uid');
  if (!uid || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const known = (name) => { const n = number(point.getAttribute(name)); return n === null || n >= UNKNOWN ? null : n; };
  const time = (name) => { const t = Date.parse(event.getAttribute(name)); return Number.isNaN(t) ? null : t; };
  const detail = (selector, name) => event.querySelector(`detail > ${selector}`)?.getAttribute(name) ?? '';
  return {
    uid, lat, lon,
    type: event.getAttribute('type') ?? '',
    how: event.getAttribute('how') ?? '',
    callsign: detail('contact', 'callsign') || uid,
    icon: detail('usericon', 'iconsetpath'),
    team: detail('__group', 'name'),
    role: detail('__group', 'role'),
    remarks: event.querySelector('detail > remarks')?.textContent ?? '',
    hae: known('hae'), ce: known('ce'), le: known('le'),
    time: time('time'), start: time('start'), stale: time('stale'),
    xml: new XMLSerializer().serializeToString(event),
  };
}

/** Items heard in the last `minutes`, newest report of each, in `bounds` ([west, south, east, north]). */
export async function recentItems(minutes, bounds = null) {
  const end = new Date();
  const params = new URLSearchParams({ start: new Date(end - minutes * 60000).toISOString(), end: end.toISOString() });
  if (bounds) ['left', 'bottom', 'right', 'top'].forEach((side, i) => params.set(side, String(bounds[i])));
  const response = await fetch(`/Marti/api/cot/sa?${params}`, { headers: { Accept: 'application/xml' }, signal: AbortSignal.timeout(30000) });
  if (response.status === 404) return []; // TAK Server's answer when nothing matches
  if (!response.ok) throw new Error(`TAK Server did not give its items (HTTP ${response.status}).`);
  const doc = new DOMParser().parseFromString(await response.text(), 'application/xml');
  if (doc.querySelector('parsererror') || doc.documentElement.nodeName !== 'events') {
    throw new Error('TAK Server gave an answer that is not a list of items. Reload WebTAK and sign in again.');
  }
  const newest = new Map();
  for (const event of doc.querySelectorAll('event')) {
    const item = readEvent(event);
    // Chat, deletions and requests are events too, but they are not things on a map.
    if (!item || !/^[abu]-/.test(item.type)) continue;
    if ((newest.get(item.uid)?.time ?? -Infinity) <= (item.time ?? 0)) newest.set(item.uid, item);
  }
  return [...newest.values()].sort((a, b) => a.callsign.localeCompare(b.callsign));
}
