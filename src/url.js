/** Deep links that SpecimoScreenHost understands (no React Native import, so it is testable in Node). */
/** `<scheme>://specimo/<screen>?state=…&data=…&locale=…` → { screen, state, data, locale } or null. */
function parseSpecimoUrl(url) {
  if (typeof url !== 'string') return null;
  const m = /^[a-z][\w+.-]*:\/\/specimo\/([^?#/]+)\/?(?:\?([^#]*))?/i.exec(url);
  if (!m) return null;
  const q = {};
  for (const part of (m[2] ?? '').split('&')) {
    if (!part) continue;
    const [k, v = ''] = part.split('=');
    q[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' '));
  }
  // inset=<top>,<bottom> in dp: the system bars the capture will crop away, so the screen sits below them.
  const [it, ib] = (q.inset ?? '').split(',').map(Number);
  const inset = Number.isFinite(it) && q.inset ? { top: it, bottom: Number.isFinite(ib) ? ib : 0 } : undefined;
  return { screen: decodeURIComponent(m[1]), state: q.state || 'default', data: q.data || undefined, ...(q.locale ? { locale: q.locale } : {}), ...(inset ? { inset } : {}) };
}

export { parseSpecimoUrl };
