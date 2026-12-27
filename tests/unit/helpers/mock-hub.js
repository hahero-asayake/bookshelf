// 模擬のハブ (イシュー#1010): アプリの js (HubStorageAdapter・BookshelfStorage) を fetch の口から通す単体テストの相手。
// 約束 (アプリが当てにする応答) だけを持つ。本物のサーバとの一致は、サーバの側の検査が同じテストを本物に当てて守る。
//   HEAD・GET・PUT・DELETE /data/<path>・GET /data/<dir>?list=1・POST /data/batch
//   - 条件が違えば 412 (1件の PUT は If-Match だけ・まとめ書きは ifMatch と ifNoneMatch)。まとめ書きは先に全件を調べ、1件でも違えば何も書かない
//   - まとめ書きの 200 は、条件が1件でも在る回だけ書いた分の etags を返す (無い回は本文なし)・412 は conflicts [{path, etag}]・容量の上限 (env.QUOTA_BYTES) を超えて増やす時は 413
// 使い方: hub.fetch(request, env)。env.KV は key:<鍵> → {uid}・usage:<uid>、env.BUCKET は get/head/put/delete/list を持つ入れ物。
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const norm = (v) => (v ? String(v).replace(/^W\//, '').replace(/^"(.*)"$/, '$1') : null);
const bytes = (s) => new TextEncoder().encode(String(s ?? '')).length;

// 条件に合うか。合わなければ false
function matches(cur, ifMatch, ifNoneMatch) {
    if (ifNoneMatch === '*') return !cur;
    if (ifMatch) return !!cur && cur.etag === norm(ifMatch);
    return true;
}

async function addUsage(env, uid, delta) {
    if (!delta) return;
    const used = Number(await env.KV.get(`usage:${uid}`) || 0);
    await env.KV.put(`usage:${uid}`, String(Math.max(0, used + delta)));
}
async function overQuota(env, uid, delta) {
    const max = Number(env.QUOTA_BYTES || 0);
    return max > 0 && delta > 0 && Number(await env.KV.get(`usage:${uid}`) || 0) + delta > max;
}

async function batch(request, env, uid) {
    const { entries } = await request.json().catch(() => ({}));
    if (!Array.isArray(entries)) return json({ error: 'entries required' }, 400);
    const conflicts = [];
    let delta = 0;
    for (const e of entries) {
        const cur = await env.BUCKET.head(`data/${uid}/${e.path}`);
        if (!matches(cur, e.ifMatch, e.ifNoneMatch)) conflicts.push({ path: e.path, etag: cur ? cur.etag : null });
        delta += (e.op === 'delete' ? 0 : bytes(e.content)) - (cur ? cur.size : 0);
    }
    if (conflicts.length) return json({ error: 'etag mismatch', conflicts }, 412);
    if (await overQuota(env, uid, delta)) return json({ error: 'quota exceeded' }, 413);
    const etags = {};
    for (const e of entries) {
        const key = `data/${uid}/${e.path}`;
        if (e.op === 'delete') await env.BUCKET.delete(key);
        else etags[e.path] = (await env.BUCKET.put(key, e.content ?? '')).httpEtag;
    }
    await addUsage(env, uid, delta);
    return entries.some((e) => e.ifMatch || e.ifNoneMatch) ? json({ etags }) : new Response(null, { status: 200 });
}

async function list(env, uid, dir) {
    const prefix = `data/${uid}/${dir ? `${dir.replace(/\/+$/, '')}/` : ''}`;
    const files = [], dirs = new Set(), entries = [];
    for (const o of (await env.BUCKET.list({ prefix })).objects) {
        const rest = o.key.slice(prefix.length);
        const i = rest.indexOf('/');
        if (i >= 0) { dirs.add(rest.slice(0, i)); continue; }
        files.push(rest);
        entries.push({ name: rest, etag: o.httpEtag, size: o.size });
    }
    return json({ files, dirs: [...dirs], entries, truncated: false });
}

async function fetchHub(request, env) {
    const url = new URL(request.url);
    const sess = await env.KV.get(`key:${(request.headers.get('Authorization') || '').replace(/^Bearer /, '')}`, 'json');
    if (!sess) return json({ error: 'unauthorized' }, 401);
    if (url.pathname === '/data/batch' && request.method === 'POST') return batch(request, env, sess.uid);
    if (!url.pathname.startsWith('/data/') && url.pathname !== '/data') return json({ error: `模擬に無い道: ${request.method} ${url.pathname}` }, 501);
    const path = decodeURIComponent(url.pathname.slice('/data/'.length));
    if (url.searchParams.get('list') === '1') return list(env, sess.uid, path);
    const key = `data/${sess.uid}/${path}`;
    const cur = await env.BUCKET.head(key);
    if (request.method === 'HEAD' || request.method === 'GET') {
        if (!cur) return new Response(null, { status: 404 });
        const obj = request.method === 'GET' ? await env.BUCKET.get(key) : null;
        return new Response(obj ? obj.body : null, { status: 200, headers: { ETag: cur.httpEtag } });
    }
    if (request.method === 'PUT') {
        if (!matches(cur, request.headers.get('If-Match'))) return json({ error: 'etag mismatch' }, 412);
        const body = await request.text();
        const delta = bytes(body) - (cur ? cur.size : 0);
        if (await overQuota(env, sess.uid, delta)) return json({ error: 'quota exceeded' }, 413);
        const put = await env.BUCKET.put(key, body);
        await addUsage(env, sess.uid, delta);
        return new Response(null, { status: 200, headers: { ETag: put.httpEtag } });
    }
    if (request.method === 'DELETE') {
        await env.BUCKET.delete(key);
        await addUsage(env, sess.uid, cur ? -cur.size : 0);
        return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 405 });
}

export default { fetch: fetchHub };
