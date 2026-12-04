/**
 * DSGN-317: how the measured tree gets from the app to `specimo-rn capture` — through the device log, which needs no
 * native code, no network and no file permissions. The app prints numbered chunks; the capture reads them back.
 *
 *   SPECIMO_TREE <nonce> <report> <i>/<n> <chunk>
 *
 * `nonce` names the capture (from the deep link), so an older capture's lines are never mistaken for this one's.
 * `report` counts up as the screen settles and the app reports again; the latest complete report wins. Chunks are
 * URI-encoded JSON (plain ASCII, no base64 needed in the app). No React Native import: used by the app and by Node.
 */
const TAG = 'SPECIMO_TREE';
const CHUNK = 3000;

/** @returns {string[]} the lines to print */
export function encodeTreeLog(tree, nonce, report = 1) {
  const text = encodeURIComponent(JSON.stringify(tree));
  const n = Math.max(1, Math.ceil(text.length / CHUNK));
  return Array.from({ length: n }, (_, i) => `${TAG} ${nonce} ${report} ${i + 1}/${n} ${text.slice(i * CHUNK, (i + 1) * CHUNK)}`);
}

/** The latest complete report of that capture in a log dump, or null. Never a partial or damaged tree. */
export function parseTreeLog(text, nonce) {
  const reports = new Map(); // report → { n, chunks: Map<i, chunk>, bad }
  const re = new RegExp(`${TAG} ([0-9a-f]{8}) (\\d+) (\\d+)/(\\d+) (\\S+)`, 'g');
  for (const m of String(text ?? '').matchAll(re)) {
    if (m[1] !== nonce) continue;
    const id = Number(m[2]), i = Number(m[3]), n = Number(m[4]);
    const r = reports.get(id) ?? { n, chunks: new Map(), bad: false };
    if (r.n !== n || i < 1 || i > n || (r.chunks.has(i) && r.chunks.get(i) !== m[5])) r.bad = true;
    r.chunks.set(i, m[5]);
    reports.set(id, r);
  }
  for (const id of [...reports.keys()].sort((a, b) => b - a)) {
    const r = reports.get(id);
    if (r.bad || r.chunks.size !== r.n) continue;
    try {
      const tree = JSON.parse(decodeURIComponent(Array.from({ length: r.n }, (_, i) => r.chunks.get(i + 1)).join('')));
      if (tree && typeof tree === 'object') return tree;
    } catch {}
  }
  return null;
}

// ---- iOS: to the XCUITest helper, as accessibility values ----
// On iOS the capture is a UI test in another process, which reads the screen's accessibility tree. The app shows the
// tree as the values of invisible elements `specimo-tree-<index>-<count>`: base64url text in pieces of at most 500
// characters (a longer value is cut off on its way to the test). The Swift side is TreeCollector.swift.
const PIECE = 500;
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** UTF-8 bytes of a string, without TextEncoder (not in every React Native runtime). */
function utf8(text) {
  const out = [];
  for (const ch of unescape(encodeURIComponent(text))) out.push(ch.charCodeAt(0));
  return out;
}

/** @returns {string[]} the tree's JSON as base64url (no padding), in pieces of at most 500 characters */
export function encodeTreeChunks(tree) {
  const bytes = utf8(JSON.stringify(tree));
  let text = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    text += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    if (b !== undefined) text += B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    if (c !== undefined) text += B64[c & 63];
  }
  const n = Math.max(1, Math.ceil(text.length / PIECE));
  return Array.from({ length: n }, (_, i) => text.slice(i * PIECE, (i + 1) * PIECE));
}

/**
 * Props of the views that carry the pieces (or the one that says why there is no tree): 1 × 1, clear, out of the flow.
 * @param {string[] | null} chunks
 * @param {string} [reason]
 */
export function treeChunkViews(chunks, reason = 'no React tree') {
  const style = { position: 'absolute', top: 0, left: 0, width: 1, height: 1, opacity: 0.01 };
  const view = (testID, text) => ({ key: testID, testID, accessible: true, accessibilityValue: { text }, pointerEvents: 'none', collapsable: false, style });
  if (!chunks) return [view('specimo-tree-none', reason)];
  return chunks.map((c, i) => view(`specimo-tree-${i}-${chunks.length}`, c));
}
