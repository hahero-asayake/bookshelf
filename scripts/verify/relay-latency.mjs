#!/usr/bin/env node
// ハブの Kindle の中継 (/kindle/relay) で、送ってから受け取れるまでの秒を測る (イシュー#983)。
// アプリと同じ順に動く: 先に GET を pre-polls 回 (アプリが送られる前から待つ形)、次に POST、
// その後 GET を同じ間隔で続け、POST から items が返るまでの秒を出す。
// 置くのは作り物の1件 ({probe:true}) だけ。受け取ればハブが消す。受け取れなくても TTL で消える。
//
// 使い方:
//   node scripts/verify/relay-latency.mjs --hub <ハブのURL> [--pre-polls 10] [--interval-ms 3000]
//        [--max-wait-ms 90000] [--out <結果の JSON の置き場>]
// --out が無ければ環境変数 BOOKSHELF_VERIFY_OUT。URL と出力先はファイルに書かない。
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { outPath } from './_env.mjs';

export function parseArgs(argv) {
    const a = { prePolls: 10, intervalMs: 3000, maxWaitMs: 90000, hub: '', out: '' };
    for (let i = 0; i < argv.length; i++) {
        const k = argv[i], v = argv[i + 1];
        if (k === '--hub') { a.hub = v; i++; }
        else if (k === '--pre-polls') { a.prePolls = Number(v); i++; }
        else if (k === '--interval-ms') { a.intervalMs = Number(v); i++; }
        else if (k === '--max-wait-ms') { a.maxWaitMs = Number(v); i++; }
        else if (k === '--out') { a.out = v; i++; }
        else throw new Error(`知らない引数: ${k}`);
    }
    if (!a.hub) throw new Error('--hub <ハブのURL> が要ります');
    a.hub = a.hub.replace(/\/+$/, '');
    for (const n of ['prePolls', 'intervalMs', 'maxWaitMs']) {
        if (!Number.isFinite(a[n]) || a[n] < 0) throw new Error(`${n} は0以上の数`);
    }
    return a;
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function get(hub, id, t0) {
    const s = Date.now();
    try {
        const r = await fetch(`${hub}/kindle/relay/${id}`, { cache: 'no-store' });
        const body = await r.json().catch(() => null);
        return { at: (s - t0) / 1000, ms: Date.now() - s, status: r.status,
            got: !!(body && Array.isArray(body.items)), cfRay: r.headers.get('cf-ray') || '' };
    } catch (e) {
        return { at: (s - t0) / 1000, ms: Date.now() - s, status: 0, got: false, error: String(e) };
    }
}

export async function measure({ hub, prePolls, intervalMs, maxWaitMs }) {
    const id = randomUUID();
    const t0 = Date.now();
    const gets = [];
    for (let i = 0; i < prePolls; i++) {
        gets.push({ phase: 'pre', ...(await get(hub, id, t0)) });
        await sleep(intervalMs);
    }
    const ps = Date.now();
    const pr = await fetch(`${hub}/kindle/relay`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, items: [{ probe: true }] }),
    });
    const post = { at: (ps - t0) / 1000, ms: Date.now() - ps, status: pr.status };
    let deliveredSec = null;
    while (Date.now() - ps <= maxWaitMs) {
        const g = await get(hub, id, t0);
        gets.push({ phase: 'post', ...g });
        if (g.got) { deliveredSec = (Date.now() - ps) / 1000; break; }
        await sleep(intervalMs);
    }
    const after = gets.filter(g => g.phase === 'post');
    return {
        startedAt: new Date(t0).toISOString(), prePolls, intervalMs, maxWaitMs,
        post, deliveredSec, delivered: deliveredSec !== null,
        getsAfterPost: after.length, missesAfterPost: after.filter(g => !g.got).length,
        non2xx: gets.filter(g => g.status < 200 || g.status >= 300).length,
        gets,
    };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const a = parseArgs(process.argv.slice(2));
    const out = outPath(a.out);
    const r = await measure(a);
    writeFileSync(out, JSON.stringify(r, null, 2));
    console.log(`POST ${r.post.status} → ${r.delivered ? `届くまで ${r.deliveredSec.toFixed(1)} 秒` : `${a.maxWaitMs / 1000} 秒で届かず`}`
        + ` (POST の後の GET ${r.getsAfterPost} 回・うち「無い」${r.missesAfterPost} 回・2xx 以外 ${r.non2xx} 件)`);
    console.log(`結果: ${out}`);
}
