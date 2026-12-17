#!/usr/bin/env node
// 今の記事を push の道の形へ移し替える (イシュー#973)。既定は空回し (する事の表だけ)・--apply で書く。
// 1人ずつ・何度流しても同じ結果になる:
//   1. sites/<siteId>/<publicId>/ の記事のファイルで pushed/ に無い物を写す (index.html を最後＝copyArticleToSites と同じ順)。
//      pushed/ に同じ大きさで在れば飛ばす。運営の非表示 (D1 sites.hidden=1) の記事は写さない。
//   2. D1 article_pub に state='published' を INSERT … ON CONFLICT DO NOTHING (行の在る記事＝本人の選びは上書きしない)。
//      行が無い記事は今も公開中とみなされる＝見え方は変わらない。
//   3. profiles: texts_at=0 の人だけ、sites/<siteId>/profile.json の自己紹介・リンクを parseProfileTexts (ハブと同じ関数) で読み、
//      bio・links・texts_at・updated_at を書く (updated_at は配る時の ETag に乗る・#959)。名前が空なら profile.json の名前を入れる。
//      profile.json が無い・自己紹介とリンクが無い (今の端末が置く部品の形 {version,name,avatarV,parts} を含む)・検査に落ちた人は
//      書かず、理由を表に出す (その人は次の push の syncProfile で texts_at が進む)。unlisted の人は飛ばす (行を持たない作り)。
//   4. 人ごとの表: 写した数・行の数・texts_at・名前の門 (gateReasons)・usage と countedBytes の差 (直さない)。
// 書く前 (--apply) に D1 の Time Travel の目印を控えて出す (戻すなら wrangler d1 time-travel restore --bookmark=<目印>)。
//
// 使い方: node scripts/hub/push-migrate.mjs [--apply] [--only <URLの名前>] [--show-names]
// 環境変数: CLOUDFLARE_API_TOKEN (必須・値は出さない)・CF_API_BASE (既定 https://api.cloudflare.com/client/v4)
// アカウント・D1・KV・R2 は cf-worker/wrangler.hub.toml の値 (公開値) を読む。
// 出力に uid・siteId は出さない。人の札は userN (--show-names の時だけ URL の名前)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, parseArgs } from './lib.mjs';
import { cfToken } from '../verify/_env.mjs';
import { parseProfileTexts } from '../../cf-worker/profile-part.js';
import { gateReasons, normalizeProfileName, countedBytes, articleIdOf } from '../../cf-worker/asayake-hub.js';

const AVATAR_VERSION = /^[0-9a-f]{8}$/;

export function readHubToml(repo = REPO) {
    const t = readFileSync(join(repo, 'cf-worker/wrangler.hub.toml'), 'utf8');
    const one = (re, what) => { const m = t.match(re); if (!m) throw new Error(`wrangler.hub.toml に ${what} が無い`); return m[1]; };
    return {
        account: one(/^account_id\s*=\s*"([^"]+)"/m, 'account_id'),
        bucket: one(/binding\s*=\s*"BUCKET"\s*\n\s*bucket_name\s*=\s*"([^"]+)"/, 'BUCKET'),
        kv: one(/binding\s*=\s*"KV"\s*\n\s*id\s*=\s*"([^"]+)"/, 'KV'),
        d1: one(/binding\s*=\s*"DB"\s*\n\s*database_name\s*=\s*"[^"]*"\s*\n\s*database_id\s*=\s*"([^"]+)"/, 'DB'),
    };
}

// Cloudflare の REST API を Worker の env (KV・DB・BUCKET) の形で包む。gateReasons 等のハブの関数をそのまま呼べる。
export function makeRestEnv({ base, token, ids, fetchImpl = globalThis.fetch }) {
    const acc = `${base.replace(/\/$/, '')}/accounts/${ids.account}`;
    const H = { authorization: `Bearer ${token}` };
    const call = async (path, init = {}) => {
        for (let i = 0; ; i++) {
            const r = await fetchImpl(acc + path, { ...init, headers: { ...H, ...(init.headers || {}) } });
            if ((r.status === 429 || r.status >= 500) && i < 2) { await new Promise((s) => setTimeout(s, 1000 * (i + 1))); continue; }
            return r;
        }
    };
    const objPath = (key) => `/r2/buckets/${ids.bucket}/objects/${key.split('/').map(encodeURIComponent).join('/')}`;
    const d1 = async (sql, params) => {
        const r = await call(`/d1/database/${ids.d1}/query`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql, params }) });
        const j = await r.json().catch(() => ({}));
        if (r.status !== 200 || j.success === false) throw new Error(`D1 が失敗 (status ${r.status})`);
        const res = (j.result && j.result[0]) || {};
        return { results: res.results || [], meta: res.meta || {} };
    };
    const env = {
        KV: {
            async get(key, type) {
                const r = await call(`/storage/kv/namespaces/${ids.kv}/values/${encodeURIComponent(key)}`);
                if (r.status === 404) return null;
                if (r.status !== 200) throw new Error(`KV get が失敗 (status ${r.status})`);
                const t = await r.text();
                return type === 'json' ? JSON.parse(t) : t;
            },
            async keys(prefix) {
                const out = []; let c = '';
                do {
                    const r = await call(`/storage/kv/namespaces/${ids.kv}/keys?prefix=${encodeURIComponent(prefix)}&limit=1000${c ? '&cursor=' + encodeURIComponent(c) : ''}`);
                    const j = await r.json();
                    if (!j.success) throw new Error(`KV keys が失敗 (status ${r.status})`);
                    out.push(...j.result.map((k) => k.name)); c = (j.result_info && j.result_info.cursor) || '';
                } while (c);
                return out;
            },
        },
        DB: {
            prepare(sql) {
                let params = [];
                const st = {
                    bind(...a) { params = a.map((v) => (v === undefined ? null : v)); return st; },
                    async first() { return (await d1(sql, params)).results[0] || null; },
                    async all() { return { results: (await d1(sql, params)).results }; },
                    async run() { return { meta: (await d1(sql, params)).meta }; },
                };
                return st;
            },
        },
        BUCKET: {
            // prefix の下の全件 → Map<key, size>
            async sizes(prefix) {
                const m = new Map(); let c = '';
                do {
                    const r = await call(`/r2/buckets/${ids.bucket}/objects?prefix=${encodeURIComponent(prefix)}&per_page=1000${c ? '&cursor=' + encodeURIComponent(c) : ''}`);
                    const j = await r.json();
                    if (!j.success) throw new Error(`R2 の一覧が失敗 (status ${r.status})`);
                    for (const o of j.result) m.set(o.key, o.size);
                    c = (j.result_info && j.result_info.is_truncated && j.result_info.cursor) || '';
                } while (c);
                return m;
            },
            async getBytes(key) {
                const r = await call(objPath(key));
                if (r.status === 404) return null;
                if (r.status !== 200) throw new Error(`R2 get が失敗 (status ${r.status})`);
                return Buffer.from(await r.arrayBuffer());
            },
            async put(key, body) {
                const r = await call(objPath(key), { method: 'PUT', body });
                if (r.status !== 200) throw new Error(`R2 put が失敗 (status ${r.status})`);
            },
        },
        timeTravelBookmark: async () => {
            const r = await call(`/d1/database/${ids.d1}/time_travel/bookmark`);
            const j = await r.json().catch(() => ({}));
            if (r.status !== 200 || !j.result || !j.result.bookmark) throw new Error(`Time Travel の目印が取れない (status ${r.status})`);
            return j.result.bookmark;
        },
    };
    return env;
}

// 1人分。返すのは表の1行 (uid・siteId を含めない)。
export async function migrateOne(env, { uid, rec, apply, now = Date.now() }) {
    const sid = rec.siteId;
    const row = { articles: 0, filesCopied: 0, filesSame: 0, hiddenSkipped: 0, pubInserted: 0, pubKept: 0, profile: '', textsAt: null, gate: [], usageDiff: null };
    const sBase = `sites/${sid}/`, pBase = `pushed/${sid}/`;
    const sites = await env.BUCKET.sizes(sBase);
    const pushed = await env.BUCKET.sizes(pBase);
    const hidden = new Set(((await env.DB.prepare(`SELECT public_id FROM sites WHERE uid = ?1 AND hidden = 1`).bind(uid).all()).results || []).map((r) => r.public_id));
    // 記事ごとのファイル
    const byArt = new Map();
    for (const key of sites.keys()) {
        const id = articleIdOf(key.slice(sBase.length));
        if (!id) continue;
        if (!byArt.has(id)) byArt.set(id, []);
        byArt.get(id).push(key);
    }
    row.articles = byArt.size;
    const pubIds = [];
    for (const [id, keys] of [...byArt].sort(([a], [b]) => (a < b ? -1 : 1))) {
        if (hidden.has(id)) { row.hiddenSkipped++; continue; }
        pubIds.push(id);
        keys.sort((a, b) => ((a === `${sBase}${id}/index.html`) - (b === `${sBase}${id}/index.html`)) || (a < b ? -1 : 1));
        for (const k of keys) {
            const pk = pBase + k.slice(sBase.length);
            if (pushed.get(pk) === sites.get(k)) { row.filesSame++; continue; }
            row.filesCopied++;
            if (apply) {
                const b = await env.BUCKET.getBytes(k);
                if (!b) throw new Error('写す元が途中で消えた');
                await env.BUCKET.put(pk, b);
                pushed.set(pk, b.length);
            }
        }
    }
    // article_pub
    const have = new Set(((await env.DB.prepare(`SELECT public_id FROM article_pub WHERE uid = ?1`).bind(uid).all()).results || []).map((r) => r.public_id));
    for (const id of pubIds) {
        if (have.has(id)) { row.pubKept++; continue; }
        row.pubInserted++;
        if (apply) {
            await env.DB.prepare(`INSERT INTO article_pub (uid, public_id, state, updated_at) VALUES (?1, ?2, 'published', ?3) ON CONFLICT(uid, public_id) DO NOTHING`).bind(uid, id, now).run();
        }
    }
    // profiles
    const unlisted = await (async () => {
        if (!rec.username) return false;
        const u = await env.KV.get(`uname:${rec.username}`, 'json');
        return !!(u && u.uid === uid && u.unlisted === true);
    })();
    const prof = await env.DB.prepare(`SELECT display_name, texts_at FROM profiles WHERE uid = ?1`).bind(uid).first();
    row.textsAt = prof ? (Number(prof.texts_at) > 0 ? '>0' : '0') : '行無し';
    if (unlisted) row.profile = '飛ばす (unlisted)';
    else if (prof && Number(prof.texts_at) > 0) row.profile = '飛ばす (texts_at>0)';
    else {
        const raw = await env.BUCKET.getBytes(`${sBase}profile.json`);
        let p = null;
        try { p = raw ? JSON.parse(raw.toString('utf8')) : null; } catch { p = undefined; }
        const t = p && typeof p === 'object' && !Array.isArray(p) ? parseProfileTexts(p) : null;
        const n = p && typeof p === 'object' && !Array.isArray(p) ? normalizeProfileName(p.displayName) : null;
        if (raw == null) row.profile = '書かない (profile.json が無い)';
        else if (!t) row.profile = '書かない (profile.json が読めない)';
        else if (!t.present && p.parts) row.profile = '書かない (部品の形の profile.json＝自己紹介・リンクの欄が無い)';
        else if (!t.present) row.profile = '書かない (自己紹介とリンクが無い)';
        else if (t.error) row.profile = `書かない (検査落ち: ${t.error})`;
        else if (n.error) row.profile = `書かない (名前の検査落ち: ${n.error})`;
        else {
            const curName = prof && prof.display_name ? String(prof.display_name) : '';
            const fillName = !curName && n.name;
            row.profile = prof ? `書く (自己紹介・リンク${fillName ? '・名前' : ''})` : `作る (名前${n.name ? '有' : '空'}・自己紹介・リンク)`;
            if (apply) {
                const links = JSON.stringify(t.links);
                if (prof) {
                    await env.DB.prepare(`UPDATE profiles SET bio = ?2, links = ?3, texts_at = ?4, updated_at = ?4,
                        display_name = CASE WHEN display_name = '' THEN ?5 ELSE display_name END
                        WHERE uid = ?1 AND texts_at = 0`).bind(uid, t.bio, links, now, n.name).run();
                } else {
                    const av = typeof p.avatar === 'string' && AVATAR_VERSION.test(p.avatar) && sites.has(`${sBase}avatar-${p.avatar}.png`) ? p.avatar : '';
                    await env.DB.prepare(`INSERT INTO profiles (uid, display_name, avatar_v, status, report_count, created_at, updated_at, bio, links, texts_at)
                        VALUES (?1, ?2, ?3, 'active', 0, ?4, ?4, ?5, ?6, ?4) ON CONFLICT(uid) DO NOTHING`).bind(uid, n.name, av, now, t.bio, links).run();
                }
            }
        }
    }
    if (apply) {
        const after = await env.DB.prepare(`SELECT texts_at FROM profiles WHERE uid = ?1`).bind(uid).first();
        row.textsAt = after ? (Number(after.texts_at) > 0 ? '>0' : '0') : '行無し';
    }
    row.gate = await gateReasons(env, uid);
    // usage と数え方の差 (直さない)
    const usage = await env.KV.get(`usage:${uid}`);
    if (usage != null) {
        const data = await env.BUCKET.sizes(`data/${uid}/`);
        let dataBytes = 0; for (const s of data.values()) dataBytes += s;
        row.usageDiff = Number(usage) - (dataBytes + countedBytes(sites, pushed, sBase, pBase));
    }
    return row;
}

export async function main(argv = process.argv.slice(2), { env: penv = process.env, out = console.log, fetchImpl } = {}) {
    const a = parseArgs(argv, ['apply', 'show-names']);
    const apply = !!a.apply;
    const env = makeRestEnv({ base: penv.CF_API_BASE || 'https://api.cloudflare.com/client/v4', token: cfToken(penv), ids: readHubToml(), fetchImpl });
    out(apply ? '== 書く (--apply) ==' : '== 空回し (書かない。書くなら --apply) ==');
    if (apply) out(`D1 Time Travel の目印 (書く前): ${await env.timeTravelBookmark()}`);
    const uidKeys = (await env.KV.keys('uid:')).filter((k) => /^uid:[^:]+$/.test(k)).sort();
    const rows = [];
    let n = 0, matched = 0;
    for (const k of uidKeys) {
        const uid = k.slice(4);
        const rec = await env.KV.get(k, 'json');
        if (!rec) continue;
        n++;
        if (a.only && rec.username !== a.only) continue;
        matched++;
        const label = a['show-names'] && rec.username ? rec.username : `user${n}`;
        if (!rec.siteId) { rows.push({ label, note: 'siteId 無し (飛ばす)' }); continue; }
        rows.push({ label, ...(await migrateOne(env, { uid, rec, apply })) });
    }
    if (a.only && !matched) throw new Error('--only の名前の人がいない');
    out('札\t記事\t写す(済)\t同じ\t非表示\t行を足す(済)\t行は在る\tプロフィール\ttexts_at\t名前の門\tusage−数え');
    for (const r of rows) {
        if (r.note) { out(`${r.label}\t${r.note}`); continue; }
        out([r.label, r.articles, r.filesCopied, r.filesSame, r.hiddenSkipped, r.pubInserted, r.pubKept, r.profile, r.textsAt,
            r.gate.length ? r.gate.join(',') : '通る', r.usageDiff == null ? '-' : r.usageDiff].join('\t'));
    }
    const todo = rows.reduce((s, r) => s + (r.filesCopied || 0) + (r.pubInserted || 0) + (/^(書く|作る)/.test(r.profile || '') ? 1 : 0), 0);
    out(apply ? `書いた: ${todo} 件` : `する事: ${todo} 件 (0 なら移し替え済み)`);
    return { rows, todo };
}

if (import.meta.url === `file://${process.argv[1]}`) {
    main().catch((e) => { console.error(`止めた: ${e && e.message}`); process.exit(1); });
}
