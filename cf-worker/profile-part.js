// プロフィールの正本を D1 に持つための検査 (イシュー#959)。純粋関数だけ (D1・R2・fetch に触らない)。
// アプリの js/public-profile.js (normalizeBio・kindOfUrl・normalizeLink・normalizeLinks・上限) の写し。
// 同じ入力に同じ答えを返すことを tests/unit/hub-profile-texts-959.test.js が突き合わせる (片方だけ直すと落ちる)。
// 保存と表示には、解析した部品から作り直した URL だけを使う (https のみ・javascript: 等は通らない)。

export const PROFILE_LIMITS = Object.freeze({ name: 30, bio: 160, bioLines: 5, links: 5, url: 200 });

// 制御文字・ゼロ幅・向きを変える文字 (アプリの PP_BAD_CHARS と同じ範囲。改行 \n は自己紹介で別に扱う)
const BAD_CHARS = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;
const BAD_CHARS_ONE = new RegExp(BAD_CHARS.source);   // test 用 (g の lastIndex を持たない)

// 種類の表 (アプリの PP_KINDS と同じ・02_設計 E-2)。
const KINDS = [
    { kind: 'x', name: 'X', hosts: ['x.com', 'twitter.com'], canon: 'x.com', path: /^\/([A-Za-z0-9_]{1,15})$/,
        reserved: ['home', 'i', 'search', 'explore', 'settings', 'login', 'intent', 'share', 'hashtag'], label: (id) => `@${id}` },
    { kind: 'bluesky', name: 'Bluesky', hosts: ['bsky.app'], canon: 'bsky.app', path: /^\/profile\/([A-Za-z0-9.-]{3,253})$/,
        reserved: [], label: (id) => `@${id}` },
    { kind: 'instagram', name: 'Instagram', hosts: ['www.instagram.com', 'instagram.com'], canon: 'www.instagram.com', path: /^\/([A-Za-z0-9._]{1,30})$/,
        reserved: ['p', 'reel', 'explore', 'accounts', 'direct', 'stories'], label: (id) => `@${id}` },
    { kind: 'threads', name: 'Threads', hosts: ['www.threads.com', 'threads.com', 'www.threads.net', 'threads.net'], canon: 'www.threads.com', path: /^\/@([A-Za-z0-9._]{1,30})$/,
        reserved: [], label: (id) => `@${id}`, prefix: '/@' },
    { kind: 'note', name: 'note', hosts: ['note.com'], canon: 'note.com', path: /^\/([A-Za-z0-9_]{3,16})$/,
        reserved: [], label: (id) => `note.com/${id}` },
    { kind: 'github', name: 'GitHub', hosts: ['github.com'], canon: 'github.com', path: /^\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)$/,
        reserved: ['login', 'settings', 'orgs', 'topics', 'features', 'pricing'], label: (id) => `@${id}` },
    { kind: 'youtube', name: 'YouTube', hosts: ['www.youtube.com', 'youtube.com', 'm.youtube.com'], canon: 'www.youtube.com',
        path: /^\/(@[^/?#\s]{3,30}|channel\/UC[A-Za-z0-9_-]{22})$/, reserved: [], label: (id) => id.startsWith('@') ? id : id.replace(/^channel\//, '') },
];
const KIND_MAP = new Map(KINDS.map(k => [k.kind, k]));

const chars = (s) => Array.from(s).length;

// 自己紹介: 改行は残す (5行まで)。160字・5行を超えたら null。null/undefined は ''。文字列でない物は null。
export function normalizeBio(v) {
    if (v == null) return '';
    if (typeof v !== 'string') return null;
    const lines = v.replace(/\r\n?/g, '\n').replace(BAD_CHARS, '').split('\n').map(l => l.replace(/[ \t　]+/g, ' ').trim());
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    while (lines.length && !lines[0]) lines.shift();
    const s = lines.join('\n');
    if (lines.length > PROFILE_LIMITS.bioLines) return null;
    return chars(s) > PROFILE_LIMITS.bio ? null : s;
}

// URL のホストから種類を付ける。種類の表に無いホストは 'web'・URL でなければ ''。
export function kindOfUrl(raw) {
    let u;
    try { u = new URL(String(raw || '').trim()); } catch (_) { return ''; }
    if (!/^https?:$/.test(u.protocol)) return '';
    const host = u.hostname.toLowerCase();
    const def = KINDS.find(k => k.hosts.includes(host));
    return def ? def.kind : 'web';
}

// リンク1件: { kind, url } → { kind, url (作り直した物), label, name } か null。
export function normalizeLink(link) {
    if (!link || typeof link !== 'object') return null;
    const kind = String(link.kind || '');
    const raw = typeof link.url === 'string' ? link.url.trim() : '';
    if (!raw || raw.length > PROFILE_LIMITS.url || /[\s\u0000-\u001f\u007f-\u009f]/.test(raw) || BAD_CHARS_ONE.test(raw)) return null;
    let u;
    try { u = new URL(raw); } catch (_) { return null; }
    if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
    const host = u.hostname.toLowerCase();
    const path = u.pathname.replace(/\/+$/, '') || '/';
    if (kind === 'web') {
        if (!host.includes('.') || host === 'localhost' || /^[0-9.]+$/.test(host) || host.startsWith('[') || host.endsWith('.')) return null;
        if (!/^[a-z0-9.-]+$/.test(host)) return null;
        const url = `https://${host}${path}`;
        if (url.length > PROFILE_LIMITS.url) return null;
        return { kind, url, label: host, name: 'Web サイト' };
    }
    const def = KIND_MAP.get(kind);
    if (!def || !def.hosts.includes(host)) return null;
    const m = path.match(def.path);
    if (!m) return null;
    const id = m[1];
    if (def.reserved.includes(id.toLowerCase())) return null;
    const url = `https://${def.canon}${def.prefix || (def.kind === 'bluesky' ? '/profile/' : '/')}${id}`;
    return { kind, url, label: def.label(id), name: def.name };
}

// リンクの並び: 5件まで・web は1件まで・同じ URL は1回。通らない物は落とす (rejected に数える)。
export function normalizeLinks(list) {
    const out = []; let rejected = 0; const seen = new Set();
    for (const l of (Array.isArray(list) ? list : [])) {
        const n = normalizeLink(l);
        if (!n || seen.has(n.url) || out.length >= PROFILE_LIMITS.links || (n.kind === 'web' && out.some(o => o.kind === 'web'))) { rejected++; continue; }
        seen.add(n.url); out.push(n);
    }
    return { links: out, rejected };
}

// 公開 (POST /publish) の profile から自己紹介・リンクを取り出す (ハブの守りの線)。
//   bio も links も無い (古いアプリ) → { present: false } = D1 の3欄 (bio・links・texts_at) を触らない。
//   片方でも在れば両方を検査する。アプリは整えた後の値を送る＝1つでも落ちる物が在れば、作り直さずに全体を断る:
//     bio が文字列でない → 'bad-bio'／160字・5行を超える → 'bio-too-long'
//     links が配列でない → 'bad-links'／6本以上 → 'too-many-links'／通らないリンク・同じ URL・2本目の web → 'bad-link'
//   通れば { present: true, bio, links: [{kind,url}] } (url は作り直した物・label/name は持たない＝出す時に作る)。
export function parseProfileTexts(profile) {
    const p = profile && typeof profile === 'object' && !Array.isArray(profile) ? profile : {};
    if (p.bio === undefined && p.links === undefined) return { present: false };
    if (typeof p.bio !== 'string') return { present: true, error: 'bad-bio' };
    const bio = normalizeBio(p.bio);
    if (bio == null) return { present: true, error: 'bio-too-long' };
    if (!Array.isArray(p.links)) return { present: true, error: 'bad-links' };
    if (p.links.length > PROFILE_LIMITS.links) return { present: true, error: 'too-many-links' };
    const n = normalizeLinks(p.links);
    if (n.rejected > 0) return { present: true, error: 'bad-link' };
    return { present: true, bio, links: n.links.map(l => ({ kind: l.kind, url: l.url })) };
}
