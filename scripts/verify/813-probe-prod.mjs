// #813 step7: 本番 hub の POST /data/batch（容量の検査 assertBatchQuota を入れた版）を、上限内の往復で確かめる。
// 600-probe-before/after.mjs を写した。kurokotest の鍵を使い、data/<uid>/_probe813/ の下だけを読み書きする（既存ファイルには触れない）。
// 流すのは: 新規の put 2件（ifNoneMatch:'*'）→ 1件を ifMatch で上書き（大きさを変える）→ 2件を ifMatch で delete。
// 各回 200・put の回は応答の etags に ETag が返る・最後に GET /usage の usedBytes が作る前の値に戻る事を見る。
// 413 そのものは本番で出さない（上限 100MB を超える本文が要る）。
// 出すのは 時刻・段・状態コード・ms・usedBytes の数値だけ（鍵・中身は出さない）。
// 使い方: node scripts/verify/813-probe-prod.mjs <結果の json の置き場>
import { readFileSync, writeFileSync } from 'node:fs';
const h = JSON.parse(readFileSync('/home/kuroko/.local/share/kuroko/bookshelf-canary.json', 'utf8'));
const API = h.apiBase, AUTH = { Authorization: `Bearer ${h.hubKey}` };
const OUT = process.argv[2] || '/tmp/813-probe-prod.json';
const DIR = '_probe813';
const results = [];
const now = () => new Date().toISOString().slice(11, 23);
const scrub = (s) => String(s).replace(/hk_[0-9a-f]+/gi, 'hk_***');
function rec(o) {
  results.push({ at: now(), ...o });
  writeFileSync(OUT, JSON.stringify(results, null, 1));
  console.log(`${now()} ${o.phase} ${o.label || ''} status=${o.status} ${o.ms ?? '-'}ms${o.usedBytes !== undefined ? ` usedBytes=${o.usedBytes}` : ''}${o.note ? ` ${o.note}` : ''}`);
}
async function usage(phase) {
  const t0 = Date.now();
  const r = await fetch(`${API}/usage`, { headers: AUTH });
  let usedBytes;
  try { usedBytes = (await r.json()).usedBytes; } catch (_) {}
  rec({ phase, label: 'GET /usage', status: r.status, ms: Date.now() - t0, usedBytes });
  return usedBytes;
}
async function listProbe() {
  const r = await fetch(`${API}/data/${DIR}?list=1`, { headers: AUTH });
  if (r.status === 404) return new Map();
  if (!r.ok) throw new Error(`list ${r.status}`);
  const j = await r.json();
  return new Map((j.entries || []).map((e) => [`${DIR}/${e.name}`, e.etag]));
}
async function batch(phase, label, entries) {
  const t0 = Date.now();
  let status, note = '', etags = {};
  try {
    const r = await fetch(`${API}/data/batch`, { method: 'POST', headers: { ...AUTH, 'Content-Type': 'application/json' }, body: JSON.stringify({ entries }), signal: AbortSignal.timeout(60_000) });
    status = r.status;
    const body = await r.text();
    if (status === 200) { try { etags = JSON.parse(body).etags || {}; } catch (_) {} }
    else note = `body=${scrub(body).slice(0, 120)}`;
  } catch (e) { status = `ERR ${e.name}`; }
  const puts = entries.filter((e) => e.op === 'put').map((e) => e.path);
  const etagOk = puts.every((p) => typeof etags[p] === 'string' && etags[p].length > 0);
  rec({ phase, label, status, ms: Date.now() - t0, note: `${note} puts=${puts.length} etagsReturned=${Object.keys(etags).length} etagOk=${etagOk}`.trim() });
  return { status, etags, etagOk };
}
const A = `${DIR}/a.json`, B = `${DIR}/b.json`;
const U0 = await usage('0');
const pre = await listProbe();
rec({ phase: '0', label: 'existing probe files', status: '-', note: `existing=${pre.size}` });
if (pre.size) { console.log('probe dir not empty — stop'); process.exit(2); }
const r1 = await batch('1', 'create 2 ifNoneMatch', [
  { op: 'put', path: A, content: JSON.stringify({ probe: 813, k: 'a', pad: 'x'.repeat(100) }), ifNoneMatch: '*' },
  { op: 'put', path: B, content: JSON.stringify({ probe: 813, k: 'b', pad: 'y'.repeat(50) }), ifNoneMatch: '*' },
]);
const U1 = await usage('1');
const r2 = await batch('2', 'overwrite a ifMatch (bigger)', [
  { op: 'put', path: A, content: JSON.stringify({ probe: 813, k: 'a2', pad: 'z'.repeat(300) }), ifMatch: r1.etags[A] },
]);
const U2 = await usage('2');
const r3 = await batch('3', 'delete a,b ifMatch', [
  { op: 'delete', path: A, ifMatch: r2.etags[A] },
  { op: 'delete', path: B, ifMatch: r1.etags[B] },
]);
// KV の usedBytes は書いた後すぐに揃わない事がある（600-probe-after と同じく読み直す・最大60秒）
let U3 = await usage('3');
for (let k = 0; k < 12 && U3 !== U0; k++) { await new Promise((r) => setTimeout(r, 5000)); U3 = await usage('3'); }
const post = await listProbe();
rec({ phase: '3', label: 'probe files after', status: '-', note: `remaining=${post.size}` });
rec({ phase: 'sum', label: 'summary', status: [r1.status, r2.status, r3.status].join('/'), note: `U0=${U0} U1=${U1}(+${U1 - U0}) U2=${U2}(+${U2 - U0}) U3=${U3} back=${U3 === U0} etag1=${r1.etagOk} etag2=${r2.etagOk}` });
