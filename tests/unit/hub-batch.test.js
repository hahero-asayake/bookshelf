// hub worker POST /data/batch の楽観ロック (イシュー#376・#374 ADR-132 で発見)。
//  - 単発 PUT /data は If-Match→412 で楽観ロックが効くが、handleBatch は無条件に適用していた。
//  - 本テストは経路を通す形: default export の fetch ハンドラ (cf-worker/asayake-hub.js) を叩く。
// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest';
import worker from '../../cf-worker/asayake-hub.js';

const KEY = 'hk_abc123';
const UID = 'u1';

function makeKV(initial = {}) {
    const store = new Map(Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
    return {
        store,
        async get(k, t) { const v = store.get(k); if (v == null) return null; return t === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { store.set(k, v); },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { keys: [...store.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })), list_complete: true }; }
    };
}

// R2 の put({onlyIf}) を本番同様に評価する最小モック。etag は put ごとに連番発行 (値の形式自体は無関係)。
function makeR2() {
    const store = new Map(); // key -> { body, etag, size }
    let seq = 0;
    return {
        store,
        async get(k) {
            const o = store.get(k);
            return o ? { body: o.body, httpEtag: `"${o.etag}"`, etag: o.etag, size: o.size, text: async () => o.body } : null;
        },
        async head(k) {
            const o = store.get(k);
            return o ? { etag: o.etag, size: o.size } : null;
        },
        async put(k, body, opts = {}) {
            const o = store.get(k);
            if (opts.onlyIf instanceof Headers) {
                // If-None-Match:'*' (新規作成専用・イシュー#381)。本番R2と同じ意味: 既に存在すれば失敗(null)。
                if (opts.onlyIf.get('If-None-Match') === '*' && o) return null;
            } else if (opts.onlyIf && opts.onlyIf.etagMatches !== undefined) {
                if (!o || o.etag !== opts.onlyIf.etagMatches) return null; // onlyIf 失敗 (本番 R2 と同じ: null 返却)
            }
            const etag = `e${++seq}`;
            const size = new TextEncoder().encode(body).length;
            store.set(k, { body, etag, size });
            return { httpEtag: `"${etag}"`, etag, size };
        },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) {
            return { objects: [...store.entries()].filter(([k2]) => k2.startsWith(prefix)).map(([key, v]) => ({ key, size: v.size })), truncated: false };
        }
    };
}

let KV, R2, env;
beforeEach(() => {
    KV = makeKV({
        [`key:${KEY}`]: { uid: UID, siteId: 'site1', created: 1 },
        [`uid:${UID}`]: { uid: UID, siteId: 'site1', createdAt: 0 }
    });
    R2 = makeR2();
    env = { KV, BUCKET: R2, GOOGLE_CLIENT_ID: 'c', HUB_DOMAIN: 'hub.test' };
});

function batch(entries, key = KEY) {
    return worker.fetch(new Request('https://hub.test/data/batch', {
        method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: JSON.stringify({ entries })
    }), env, {});
}
const usedBytes = async () => Number(await KV.get(`usage:${UID}`) || 0);

describe('後方互換: ifMatch/ifNoneMatch を送らない旧アプリのバッチ', () => {
    it('従来どおり無条件で適用され200(ETag相違があっても黙って上書きする既存挙動を保つ)', async () => {
        R2.store.set('data/u1/a.txt', { body: 'old', etag: 'stale', size: 3 });
        const res = await batch([{ op: 'put', path: 'a.txt', content: 'new' }, { op: 'delete', path: 'nope.txt' }]);
        expect(res.status).toBe(200);
        expect(R2.store.get('data/u1/a.txt').body).toBe('new');
    });
});

describe('ifMatch 一致: 成功して新しい内容が反映される', () => {
    it('既存ファイルの期待ETagが一致すれば200で書き込まれる', async () => {
        await R2.put('data/u1/a.txt', 'v1'); // etag=e1
        const head = await R2.head('data/u1/a.txt');
        const res = await batch([{ op: 'put', path: 'a.txt', content: 'v2', ifMatch: `"${head.etag}"` }]);
        expect(res.status).toBe(200);
        expect(R2.store.get('data/u1/a.txt').body).toBe('v2');
    });
});

describe('ifMatch 不一致 (段階1で検出): バッチ全体を書かずに412', () => {
    it('1件でも不一致ならconflictsを返し、一致した他のentryも書かれない', async () => {
        await R2.put('data/u1/a.txt', 'v1');
        await R2.put('data/u1/b.txt', 'v1');
        const headA = await R2.head('data/u1/a.txt');
        const res = await batch([
            { op: 'put', path: 'a.txt', content: 'v2', ifMatch: `"${headA.etag}"` },     // 一致
            { op: 'put', path: 'b.txt', content: 'v2', ifMatch: '"stale-etag"' }          // 不一致
        ]);
        expect(res.status).toBe(412);
        const body = await res.json();
        expect(body.conflicts).toEqual([{ path: 'b.txt', etag: (await R2.head('data/u1/b.txt')).etag }]);
        // 一致していた a.txt も書かれていない (バッチ全体不変)
        expect(R2.store.get('data/u1/a.txt').body).toBe('v1');
        expect(R2.store.get('data/u1/b.txt').body).toBe('v1');
    });
});

describe('ifNoneMatch:"*" (新規作成)', () => {
    it('対象が存在しなければ200で作成される', async () => {
        const res = await batch([{ op: 'put', path: 'new.txt', content: 'hello', ifNoneMatch: '*' }]);
        expect(res.status).toBe(200);
        expect(R2.store.get('data/u1/new.txt').body).toBe('hello');
    });
    it('対象が既に存在すれば412で書かれない', async () => {
        await R2.put('data/u1/exists.txt', 'already-there');
        const res = await batch([{ op: 'put', path: 'exists.txt', content: 'hello', ifNoneMatch: '*' }]);
        expect(res.status).toBe(412);
        expect(R2.store.get('data/u1/exists.txt').body).toBe('already-there');
    });
    it('段階1/段階2のhead判定が(TOCTOUで)見落としても、onlyIf(If-None-Match:"*")が既存物への作成を412で止める (イシュー#376/#381)', async () => {
        // 本番実測(#376)で再現したTOCTOU: head()が「存在しない」と見た直後に別タブが作成する窓。
        // head()を常にnullにして「見落とした」状態を模し、onlyIf単独で排他が効くことを確認する。
        await R2.put('data/u1/race.txt', 'already-there');
        // 段階1は get で読む (イシュー#600)。head と get の両方を「見落とした」状態にする
        const originalHead = R2.head.bind(R2);
        const originalGet = R2.get.bind(R2);
        R2.head = async (k) => (k === 'data/u1/race.txt' ? null : originalHead(k));
        R2.get = async (k) => (k === 'data/u1/race.txt' ? null : originalGet(k));
        const res = await batch([{ op: 'put', path: 'race.txt', content: 'new-content', ifNoneMatch: '*' }]);
        expect(res.status).toBe(412);
        expect(R2.store.get('data/u1/race.txt').body).toBe('already-there'); // 上書きされていない
    });
    it('delete の ifNoneMatch は無効 (400)', async () => {
        const res = await batch([{ op: 'delete', path: 'a.txt', ifNoneMatch: '*' }]);
        expect(res.status).toBe(400);
    });
});

describe('入力検証', () => {
    it('ifMatch と ifNoneMatch の同時指定は400', async () => {
        const res = await batch([{ op: 'put', path: 'a.txt', content: 'x', ifMatch: '"e"', ifNoneMatch: '*' }]);
        expect(res.status).toBe(400);
    });
});

describe('delete の ifMatch', () => {
    it('一致すれば削除され200、usedBytesも減る', async () => {
        await R2.put('data/u1/a.txt', 'v1');
        await KV.put(`usage:${UID}`, String((await R2.head('data/u1/a.txt')).size));
        const head = await R2.head('data/u1/a.txt');
        const res = await batch([{ op: 'delete', path: 'a.txt', ifMatch: `"${head.etag}"` }]);
        expect(res.status).toBe(200);
        expect(R2.store.has('data/u1/a.txt')).toBe(false);
        expect(await usedBytes()).toBe(0);
    });
    it('不一致なら412で削除されない', async () => {
        await R2.put('data/u1/a.txt', 'v1');
        const res = await batch([{ op: 'delete', path: 'a.txt', ifMatch: '"stale"' }]);
        expect(res.status).toBe(412);
        expect(R2.store.has('data/u1/a.txt')).toBe(true);
    });
});

describe('原子性: 段階2 (実書込) 中に他の書込が割り込む (TOCTOU)', () => {
    it('先行して書かれたentryは旧本文へ補償ロールバックされ、全体として412', async () => {
        await R2.put('data/u1/a.txt', 'A0');
        await R2.put('data/u1/b.txt', 'B0');
        const etagA0 = (await R2.head('data/u1/a.txt')).etag;
        const etagB0 = (await R2.head('data/u1/b.txt')).etag;

        // 段階1の後、b.txt を書く直前に別端末が b.txt を横から書き換えたことを模す
        // (イシュー#600 で段階2の put を並列にしたため、割り込む時点を「a の後」から「b の直前」へ移した。期待値は同じ)
        const origPut = R2.put.bind(R2);
        R2.put = async (k, body, opts) => {
            if (k === 'data/u1/b.txt' && opts && opts.onlyIf) R2.store.set('data/u1/b.txt', { body: 'B-hijacked', etag: 'eB-hijacked', size: 10 });
            return origPut(k, body, opts);
        };

        const res = await batch([
            { op: 'put', path: 'a.txt', content: 'A1', ifMatch: `"${etagA0}"` },
            { op: 'put', path: 'b.txt', content: 'B1', ifMatch: `"${etagB0}"` }
        ]);
        expect(res.status).toBe(412);
        // a.txt は書いた後に元 (A0) へ戻されている
        expect(R2.store.get('data/u1/a.txt').body).toBe('A0');
        // b.txt は横からの割り込み内容のまま (このバッチは何も書けていない)
        expect(R2.store.get('data/u1/b.txt').body).toBe('B-hijacked');
    });

    it('補償ロールバック自体が失敗したら409+partial:trueを返す', async () => {
        await R2.put('data/u1/a.txt', 'A0');
        await R2.put('data/u1/b.txt', 'B0');
        const etagA0 = (await R2.head('data/u1/a.txt')).etag;
        const etagB0 = (await R2.head('data/u1/b.txt')).etag;

        const origPut = R2.put.bind(R2);
        let aPutCount = 0;
        R2.put = async (k, body, opts) => {
            // 割り込み: b.txt を書く直前に別端末が書き換える (イシュー#600: 並列化に合わせて時点を移した)
            if (k === 'data/u1/b.txt' && opts && opts.onlyIf) R2.store.set('data/u1/b.txt', { body: 'B-hijacked', etag: 'eB-hijacked', size: 10 });
            if (k === 'data/u1/a.txt') {
                aPutCount++;
                if (aPutCount !== 1) throw new Error('R2 outage during compensation'); // 2回目=補償の戻し書込みで失敗させる
            }
            return origPut(k, body, opts);
        };

        const res = await batch([
            { op: 'put', path: 'a.txt', content: 'A1', ifMatch: `"${etagA0}"` },
            { op: 'put', path: 'b.txt', content: 'B1', ifMatch: `"${etagB0}"` }
        ]);
        expect(res.status).toBe(409);
        const body = await res.json();
        expect(body.partial).toBe(true);
    });
});

// ===== イシュー#600: 使用量の書き込みはバッチで1回・並列でも同時2件の契約は保つ =====
// usage:<uid> への KV put の回数を数える (KV.put を包む)
function countUsagePuts() {
    const counter = { n: 0, fail: false };
    const origPut = KV.put.bind(KV);
    KV.put = async (k, v) => {
        if (k === `usage:${UID}`) {
            counter.n++;
            if (counter.fail) throw new Error('KV PUT failed: 429 Too Many Requests');
        }
        return origPut(k, v);
    };
    return counter;
}
// R2 の各操作に非同期の遅れを入れて、2本のバッチが交互に進むようにする (onlyIf の判定と書込は遅れの後に一度に行う＝本番 R2 と同じく原子的)
function addR2Jitter(seed) {
    let s = seed;
    const next = () => { s = (s * 1103515245 + 12345) % 2147483648; return s % 4; };
    for (const m of ['get', 'head', 'put', 'delete']) {
        const orig = R2[m].bind(R2);
        R2[m] = async (...args) => { await new Promise(r => setTimeout(r, next())); return orig(...args); };
    }
}

describe('使用量 (usage:<uid>) はバッチで1回だけ書く (イシュー#600)', () => {
    it('put/delete 混在でも KV の usage put は1回だけで、値は差分の合計', async () => {
        await R2.put('data/u1/a.txt', 'v1');      // 2バイト
        await R2.put('data/u1/b.txt', 'bb');      // 2バイト
        await KV.put(`usage:${UID}`, '4');
        const counter = countUsagePuts();
        const res = await batch([
            { op: 'put', path: 'a.txt', content: 'v22', ifMatch: `"${(await R2.head('data/u1/a.txt')).etag}"` }, // +1
            { op: 'delete', path: 'b.txt', ifMatch: `"${(await R2.head('data/u1/b.txt')).etag}"` },              // -2
            { op: 'put', path: 'c.txt', content: 'hello', ifNoneMatch: '*' }                                       // +5
        ]);
        expect(res.status).toBe(200);
        expect(counter.n).toBe(1);
        expect(await usedBytes()).toBe(8);
        expect(R2.store.get('data/u1/a.txt').body).toBe('v22');
        expect(R2.store.has('data/u1/b.txt')).toBe(false);
        expect(R2.store.get('data/u1/c.txt').body).toBe('hello');
    });
    it('旧アプリの無条件バッチも usage put は1回だけ', async () => {
        const counter = countUsagePuts();
        const res = await batch([{ op: 'put', path: 'x.txt', content: 'abc' }, { op: 'put', path: 'y.txt', content: 'de' }]);
        expect(res.status).toBe(200);
        expect(counter.n).toBe(1);
        expect(await usedBytes()).toBe(5);
    });
    it('補償で全部戻せた時は usage を書かない (412)', async () => {
        await R2.put('data/u1/a.txt', 'A0');
        await R2.put('data/u1/b.txt', 'B0');
        await KV.put(`usage:${UID}`, '4');
        const etagA0 = (await R2.head('data/u1/a.txt')).etag;
        const etagB0 = (await R2.head('data/u1/b.txt')).etag;
        const origPut = R2.put.bind(R2);
        R2.put = async (k, body, opts) => {
            if (k === 'data/u1/b.txt' && opts && opts.onlyIf) R2.store.set('data/u1/b.txt', { body: 'B-hijacked', etag: 'eB-hijacked', size: 10 });
            return origPut(k, body, opts);
        };
        const counter = countUsagePuts();
        const res = await batch([
            { op: 'put', path: 'a.txt', content: 'A1-longer', ifMatch: `"${etagA0}"` },
            { op: 'put', path: 'b.txt', content: 'B1', ifMatch: `"${etagB0}"` }
        ]);
        expect(res.status).toBe(412);
        expect(R2.store.get('data/u1/a.txt').body).toBe('A0');
        expect(counter.n).toBe(0);
        expect(await usedBytes()).toBe(4);
    });
    it('補償の一部が失敗した時は、残った分の差分だけを1回で足す (409)', async () => {
        await R2.put('data/u1/a.txt', 'A0');
        await R2.put('data/u1/b.txt', 'B0');
        await KV.put(`usage:${UID}`, '4');
        const etagA0 = (await R2.head('data/u1/a.txt')).etag;
        const etagB0 = (await R2.head('data/u1/b.txt')).etag;
        const origPut = R2.put.bind(R2);
        let aPutCount = 0;
        R2.put = async (k, body, opts) => {
            if (k === 'data/u1/b.txt' && opts && opts.onlyIf) R2.store.set('data/u1/b.txt', { body: 'B-hijacked', etag: 'eB-hijacked', size: 10 });
            if (k === 'data/u1/a.txt' && ++aPutCount !== 1) throw new Error('R2 outage during compensation');
            return origPut(k, body, opts);
        };
        const counter = countUsagePuts();
        const res = await batch([
            { op: 'put', path: 'a.txt', content: 'A1-longer', ifMatch: `"${etagA0}"` }, // 2→9 バイト・戻せない
            { op: 'put', path: 'b.txt', content: 'B1', ifMatch: `"${etagB0}"` }
        ]);
        expect(res.status).toBe(409);
        expect(R2.store.get('data/u1/a.txt').body).toBe('A1-longer');
        expect(counter.n).toBe(1);
        expect(await usedBytes()).toBe(4 + 7);
    });
    it('usage の書き込みが失敗しても (429 等)、データは戻さず200', async () => {
        const counter = countUsagePuts();
        counter.fail = true;
        const res = await batch([{ op: 'put', path: 'n.txt', content: 'hello', ifNoneMatch: '*' }]);
        expect(res.status).toBe(200);
        expect(R2.store.get('data/u1/n.txt').body).toBe('hello');
        expect(counter.n).toBe(1);
    });
    it('ctx.waitUntil がある時は、使用量の書き込みを応答の後に回し、waitUntil に渡す', async () => {
        const pending = [];
        const res = await worker.fetch(new Request('https://hub.test/data/batch', {
            method: 'POST', headers: { Authorization: `Bearer ${KEY}` },
            body: JSON.stringify({ entries: [{ op: 'put', path: 'w.txt', content: 'hello', ifNoneMatch: '*' }] })
        }), env, { waitUntil: (p) => pending.push(p) });
        expect(res.status).toBe(200);
        expect(pending.length).toBe(1);
        await Promise.all(pending);
        expect(await usedBytes()).toBe(5);
    });
});

describe('同時2件 (2本のバッチを本当に並行に流す・イシュー#376/#381/#600)', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
        it(`ifNoneMatch:'*' 同士は片方だけ200・もう片方412 (seed=${seed})`, async () => {
            addR2Jitter(seed);
            const [r1, r2] = await Promise.all([
                batch([{ op: 'put', path: 'race.txt', content: 'from-1', ifNoneMatch: '*' }, { op: 'put', path: 'only1.txt', content: 'x', ifNoneMatch: '*' }]),
                batch([{ op: 'put', path: 'race.txt', content: 'from-2', ifNoneMatch: '*' }, { op: 'put', path: 'only2.txt', content: 'y', ifNoneMatch: '*' }])
            ]);
            expect([r1.status, r2.status].sort()).toEqual([200, 412]);
            const winner = r1.status === 200 ? 1 : 2;
            expect(R2.store.get('data/u1/race.txt').body).toBe(`from-${winner}`);
            // 負けた側は他の entry も戻されている
            expect(R2.store.has(`data/u1/only${3 - winner}.txt`)).toBe(false);
            expect(R2.store.has(`data/u1/only${winner}.txt`)).toBe(true);
        });
        it(`同じ ifMatch 同士は片方だけ200・もう片方412 (seed=${seed})`, async () => {
            await R2.put('data/u1/a.txt', 'v1');
            const etag = `"${(await R2.head('data/u1/a.txt')).etag}"`;
            addR2Jitter(seed);
            const [r1, r2] = await Promise.all([
                batch([{ op: 'put', path: 'a.txt', content: 'from-1', ifMatch: etag }]),
                batch([{ op: 'put', path: 'a.txt', content: 'from-2', ifMatch: etag }])
            ]);
            expect([r1.status, r2.status].sort()).toEqual([200, 412]);
            expect(R2.store.get('data/u1/a.txt').body).toBe(r1.status === 200 ? 'from-1' : 'from-2');
        });
    }
});

describe('認証', () => {
    it('無効なキーは401', async () => {
        const res = await batch([{ op: 'put', path: 'a.txt', content: 'x' }], 'hk_invalid');
        expect(res.status).toBe(401);
    });
});

// イシュー#701 (テスト監査 #690 の4番・ハブ側 putObject): 単発 PUT /data の版の確認。
// R2 の put({onlyIf}) も版を見るが、ハブはその前に自分で版を確かめ、版が違えば容量の判定より先に 412 で断る。
describe('単発 PUT /data の版の確認 (putObject・イシュー#701)', () => {
    const put = (path, body, headers = {}) => worker.fetch(new Request('https://hub.test/data/' + path, {
        method: 'PUT', headers: { Authorization: `Bearer ${KEY}`, ...headers }, body
    }), env, {});

    it('If-Match が今の版と一致すれば書き、新しい ETag を返して使った量を増やす', async () => {
        await R2.put('data/u1/p.txt', 'v1');
        const head = await R2.head('data/u1/p.txt');
        const before = await usedBytes();
        const res = await put('p.txt', 'v2-xx', { 'If-Match': `"${head.etag}"` });
        expect(res.status).toBe(200);
        expect(R2.store.get('data/u1/p.txt').body).toBe('v2-xx');
        expect(res.headers.get('ETag')).toBe(`"${R2.store.get('data/u1/p.txt').etag}"`);
        expect(await usedBytes()).toBe(before + 3);
    });

    it('If-Match が古い版なら 412 で書かない。容量が上限でも、容量の判定 (413) より先に版で断る', async () => {
        await R2.put('data/u1/p.txt', 'v1');
        env.QUOTA_BYTES = '2';
        await KV.put(`usage:${UID}`, '2');
        const res = await put('p.txt', 'v2-longer', { 'If-Match': '"stale"' });
        expect(res.status).toBe(412);
        expect(R2.store.get('data/u1/p.txt').body).toBe('v1');
        expect(await usedBytes()).toBe(2);
    });

    it('If-Match 付きで、まだ無いファイルは 412 で作らない', async () => {
        const res = await put('none.txt', 'x', { 'If-Match': '"e1"' });
        expect(res.status).toBe(412);
        expect(R2.store.has('data/u1/none.txt')).toBe(false);
        expect(await usedBytes()).toBe(0);
    });
});

// イシュー#813: まとめ保存 (handleBatch) にも容量の上限 (quotaBytes) の検査を入れる。
// 書き始める前に全件の差分 (既存の大きさとの差) を数え、使用量を増やす回で見込みが上限を超える時だけ 413・1件も書かない。
// 減らす回 (削除・小さくする保存) は、上限を超えた利用者 (Plus の解約で上限が下がった等) でも通す。
describe('容量の上限 (イシュー#813)', () => {
    const big = 'x'.repeat(100); // 100B
    const put = (path, body) => worker.fetch(new Request('https://hub.test/data/' + path, {
        method: 'PUT', headers: { Authorization: `Bearer ${KEY}` }, body
    }), env, {});
    const expect413 = async (res) => {
        expect(res.status).toBe(413);
        expect(await res.json()).toEqual({ error: 'quota exceeded' });
    };
    beforeEach(async () => {
        env.QUOTA_BYTES = '10';
        await KV.put(`usage:${UID}`, '8');
    });

    describe('a 超過の put は 413・書かない・使用量そのまま', () => {
        it('条件付き ifNoneMatch:"*" の新規作成', async () => {
            await expect413(await batch([{ op: 'put', path: 'q.txt', content: big, ifNoneMatch: '*' }]));
            expect(R2.store.has('data/u1/q.txt')).toBe(false);
            expect(await usedBytes()).toBe(8);
        });
        it('条件付き ifMatch の上書き (元の中身のまま)', async () => {
            await R2.put('data/u1/p.txt', 'v1'); // 2B (使用量 8 に含まれている扱い)
            const head = await R2.head('data/u1/p.txt');
            await expect413(await batch([{ op: 'put', path: 'p.txt', content: big, ifMatch: `"${head.etag}"` }]));
            expect(R2.store.get('data/u1/p.txt').body).toBe('v1');
            expect(await usedBytes()).toBe(8);
        });
        it('無条件 (旧アプリ) の新規作成と上書き', async () => {
            await R2.put('data/u1/p.txt', 'v1');
            await expect413(await batch([{ op: 'put', path: 'u.txt', content: big }]));
            await expect413(await batch([{ op: 'put', path: 'p.txt', content: big }]));
            expect(R2.store.has('data/u1/u.txt')).toBe(false);
            expect(R2.store.get('data/u1/p.txt').body).toBe('v1');
            expect(await usedBytes()).toBe(8);
        });
        it('対照: 同じ条件の単発 PUT /data も 413 (putObject は変えていない)', async () => {
            await expect413(await put('s.txt', big));
            expect(R2.store.has('data/u1/s.txt')).toBe(false);
            expect(await usedBytes()).toBe(8);
        });
    });

    describe('b 1件目は収まり2件目で超える回は 413・1件目も書かない', () => {
        it('条件付き', async () => {
            await expect413(await batch([
                { op: 'put', path: 'a.txt', content: 'ab', ifNoneMatch: '*' },  // +2 = 10 (収まる)
                { op: 'put', path: 'b.txt', content: 'c', ifNoneMatch: '*' }    // +1 = 11 (超える)
            ]));
            expect(R2.store.has('data/u1/a.txt')).toBe(false);
            expect(R2.store.has('data/u1/b.txt')).toBe(false);
            expect(await usedBytes()).toBe(8);
        });
        it('無条件', async () => {
            await expect413(await batch([
                { op: 'put', path: 'a.txt', content: 'ab' },
                { op: 'put', path: 'b.txt', content: 'c' }
            ]));
            expect(R2.store.has('data/u1/a.txt')).toBe(false);
            expect(R2.store.has('data/u1/b.txt')).toBe(false);
            expect(await usedBytes()).toBe(8);
        });
    });

    describe('c ちょうど上限・上限内は今までどおり 200', () => {
        it('条件付き: ちょうど上限 (8+2=10) は 200・ETag を返す・使用量 10', async () => {
            const res = await batch([{ op: 'put', path: 'ok.txt', content: 'ok', ifNoneMatch: '*' }]);
            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.etags['ok.txt']).toBe(`"${R2.store.get('data/u1/ok.txt').etag}"`);
            expect(await usedBytes()).toBe(10);
        });
        it('無条件: ちょうど上限は 200・使用量 10', async () => {
            const res = await batch([{ op: 'put', path: 'ok.txt', content: 'ok' }]);
            expect(res.status).toBe(200);
            expect(R2.store.get('data/u1/ok.txt').body).toBe('ok');
            expect(await usedBytes()).toBe(10);
        });
        it('上限内 (8+1=9) は 200', async () => {
            const res = await batch([{ op: 'put', path: 'one.txt', content: '1', ifNoneMatch: '*' }]);
            expect(res.status).toBe(200);
            expect(await usedBytes()).toBe(9);
        });
    });

    describe('d 大きいファイルの delete と put の差し引きで収まる回は 200', () => {
        it('条件付き: 5B を消して 6B を足す (8-5+6=9)', async () => {
            await R2.put('data/u1/old.txt', '12345');
            const head = await R2.head('data/u1/old.txt');
            const res = await batch([
                { op: 'delete', path: 'old.txt', ifMatch: `"${head.etag}"` },
                { op: 'put', path: 'new.txt', content: '123456', ifNoneMatch: '*' }
            ]);
            expect(res.status).toBe(200);
            expect(R2.store.has('data/u1/old.txt')).toBe(false);
            expect(R2.store.get('data/u1/new.txt').body).toBe('123456');
            expect(await usedBytes()).toBe(9);
        });
        it('無条件: 同じ差し引き', async () => {
            await R2.put('data/u1/old.txt', '12345');
            const res = await batch([
                { op: 'delete', path: 'old.txt' },
                { op: 'put', path: 'new.txt', content: '123456' }
            ]);
            expect(res.status).toBe(200);
            expect(await usedBytes()).toBe(9);
        });
    });

    describe('e 既に上限を超えている利用者 (使用量 20・上限 10)', () => {
        beforeEach(async () => {
            await KV.put(`usage:${UID}`, '20');
            await R2.put('data/u1/big.txt', '1234567890'); // 10B
        });
        it('delete だけの回は 200 (減らせる)', async () => {
            const head = await R2.head('data/u1/big.txt');
            const res = await batch([{ op: 'delete', path: 'big.txt', ifMatch: `"${head.etag}"` }]);
            expect(res.status).toBe(200);
            expect(R2.store.has('data/u1/big.txt')).toBe(false);
            expect(await usedBytes()).toBe(10);
        });
        it('小さくする put の回は 200 (条件付き・無条件)', async () => {
            const head = await R2.head('data/u1/big.txt');
            const res = await batch([{ op: 'put', path: 'big.txt', content: '123', ifMatch: `"${head.etag}"` }]);
            expect(res.status).toBe(200);
            expect(await usedBytes()).toBe(13);
            const res2 = await batch([{ op: 'put', path: 'big.txt', content: '1' }]);
            expect(res2.status).toBe(200);
            expect(await usedBytes()).toBe(11);
        });
        it('増やす put の回は 413 (1B でも)', async () => {
            await expect413(await batch([{ op: 'put', path: 'one.txt', content: '1', ifNoneMatch: '*' }]));
            await expect413(await batch([{ op: 'put', path: 'one.txt', content: '1' }]));
            expect(R2.store.has('data/u1/one.txt')).toBe(false);
            expect(await usedBytes()).toBe(20);
        });
    });

    describe('f 版が古く容量も超える回は 412 (版の判定が先・単発の putObject と同じ順)', () => {
        it('conflicts つきの 412・書かない・使用量そのまま', async () => {
            await R2.put('data/u1/p.txt', 'v1');
            const head = await R2.head('data/u1/p.txt');
            const res = await batch([{ op: 'put', path: 'p.txt', content: big, ifMatch: '"stale"' }]);
            expect(res.status).toBe(412);
            expect((await res.json()).conflicts).toEqual([{ path: 'p.txt', etag: head.etag }]);
            expect(R2.store.get('data/u1/p.txt').body).toBe('v1');
            expect(await usedBytes()).toBe(8);
        });
    });

    describe('g 同じキーに put が2回＝最後の結果で判定する', () => {
        it('小→大 (最後が 100B) は 413・書かない (条件付き・無条件)', async () => {
            await expect413(await batch([
                { op: 'put', path: 'g.txt', content: '1', ifNoneMatch: '*' },
                { op: 'put', path: 'g.txt', content: big }
            ]));
            await expect413(await batch([
                { op: 'put', path: 'g.txt', content: '1' },
                { op: 'put', path: 'g.txt', content: big }
            ]));
            expect(R2.store.has('data/u1/g.txt')).toBe(false);
            expect(await usedBytes()).toBe(8);
        });
        it('大→小 (最後が 2B・途中の 100B を数えない) は 200 (無条件)', async () => {
            const res = await batch([
                { op: 'put', path: 'g.txt', content: big },
                { op: 'put', path: 'g.txt', content: 'ok' }
            ]);
            expect(res.status).toBe(200);
            expect(R2.store.get('data/u1/g.txt').body).toBe('ok');
            expect(await usedBytes()).toBe(10);
        });
        it('大→小 (条件付き) は容量で断らず 200・最後の中身が残る', async () => {
            // 使用量は数えない: 同じキーが2回ある条件付きの回は、書いた後の使用量を二重に数える既知の穴がある
            // (sizeBefore が段階1の値のまま・#813 では直さず 07 に残す)。容量の判定は最後の結果で数える。
            const res = await batch([
                { op: 'put', path: 'g.txt', content: big, ifNoneMatch: '*' },
                { op: 'put', path: 'g.txt', content: 'ok' }
            ]);
            expect(res.status).toBe(200);
            expect(R2.store.get('data/u1/g.txt').body).toBe('ok');
        });
    });
});
