// アプリの版の名前 (v左.中.右・ADR-013 の案A) を扱う共通の部品 (イシュー#875)。
// next-version.mjs (リリースの PR の版を出す)・tag-release.mjs (merge の後に tag を打つ)・
// check-app-release (CI の検査) から使う。依存は足さない (node の標準と git だけ)。

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadSiteFiles, isIncluded, SITE_FILES_PATH } from '../pages/build-site.mjs';

export const VERSION_RE = /^v(\d+)\.(\d+)\.(\d+)$/;
// index.html の版の字の置き場。<span data-app-release>v1.0.0</span> の形で1か所だけ。
export const APP_RELEASE_RE = /(<[^>]*\bdata-app-release\b[^>]*>)([^<]*)(<)/g;

export function parseVersion(v) {
    const m = VERSION_RE.exec(String(v || '').trim());
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function isVersion(v) {
    return parseVersion(v) !== null;
}

// a と b を比べる。a<b で負・同じで0・a>b で正。形が違えば投げる。
export function compareVersions(a, b) {
    const pa = parseVersion(a), pb = parseVersion(b);
    if (!pa) throw new Error(`版の形が違う: ${a}`);
    if (!pb) throw new Error(`版の形が違う: ${b}`);
    for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
    return 0;
}

// kind は 'minor' (中を上げて右を0) か 'patch' (右を上げる)。左 (major) は台本では出さない。
export function bumpVersion(prev, kind) {
    const p = parseVersion(prev);
    if (!p) throw new Error(`版の形が違う: ${prev}`);
    if (kind === 'minor') return `v${p[0]}.${p[1] + 1}.0`;
    if (kind === 'patch') return `v${p[0]}.${p[1]}.${p[2] + 1}`;
    throw new Error(`上げ方は minor か patch: ${kind}`);
}

// commit の題の頭 (feat: / fix(x): / feat!: …) を読む。
export function parseSubject(subject) {
    const m = /^(\w+)(\([^)]*\))?(!)?:/.exec(subject || '');
    return { type: m ? m[1].toLowerCase() : '', bang: !!(m && m[3]) };
}

export function issuesOf(body) {
    const out = [];
    for (const m of String(body || '').matchAll(/^Issue:\s*#(\d+)\s*$/gm)) out.push(Number(m[1]));
    return out;
}

export function isBreaking(subject, body) {
    return parseSubject(subject).bang || /^BREAKING[ -]CHANGE:/m.test(String(body || ''));
}

export function isTestPath(p) {
    return /(^|\/)(tests?|__tests__)\//.test(p) || /\.(test|spec)\.[cm]?[jt]s$/.test(p);
}

// 外から見える所 = 本番に出る物 (site-files.json の include) か、cf-worker/ の下でテストでない物。
export function isUserVisiblePath(cfg, p) {
    if (p.startsWith('cf-worker/')) return !isTestPath(p);
    return isIncluded(cfg, p);
}

// 判定に使う site-files.json：対象の repo に在ればそれ、無ければこの台本の repo の物。
export function loadSiteFilesFor(root) {
    const own = join(root, 'scripts', 'pages', 'site-files.json');
    return loadSiteFiles(existsSync(own) ? own : SITE_FILES_PATH);
}

export function git(cwd, args) {
    return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

export function repoRoot(cwd = process.cwd()) {
    return git(cwd, ['rev-parse', '--show-toplevel']).trim();
}

// base から辿れる一番新しい v* tag (軽い tag も読む)。無ければ null。
export function previousVersion(root, base) {
    try {
        const v = git(root, ['describe', '--tags', '--abbrev=0', '--match', 'v*', base]).trim();
        return isVersion(v) ? v : null;
    } catch {
        return null;
    }
}

// base..head の commit (merge は除く) を、題・本文・変えたファイルつきで返す。古い順。
export function commitsBetween(root, base, head) {
    const raw = git(root, ['log', '--reverse', '--no-merges', '--name-only', '--format=%x1e%H%x1f%s%x1f%B%x1f', `${base}..${head}`]);
    const out = [];
    for (const chunk of raw.split('\x1e')) {
        if (!chunk.trim()) continue;
        const [sha, subject, body, rest] = chunk.split('\x1f');
        const files = (rest || '').split('\n').map((s) => s.trim()).filter(Boolean);
        out.push({ sha: sha.trim(), subject: subject.trim(), body, files });
    }
    return out;
}

// origin にその名前の tag が在るか (git ls-remote)。
export function remoteTagExists(root, remote, name) {
    const out = git(root, ['ls-remote', '--tags', remote, `refs/tags/${name}`]).trim();
    return out.length > 0;
}

// index.html の版の字を読む。置き場がちょうど1か所でなければ投げる。
export function readAppRelease(html) {
    const hits = [...String(html).matchAll(APP_RELEASE_RE)];
    if (hits.length !== 1) throw new Error(`index.html の data-app-release がちょうど1か所でない (${hits.length} か所)`);
    return hits[0][2].trim();
}

export function writeAppRelease(html, version) {
    readAppRelease(html);
    if (!isVersion(version)) throw new Error(`版の形が違う: ${version}`);
    return String(html).replace(APP_RELEASE_RE, (_, open, _old, close) => `${open}${version}${close}`);
}

export function readAppReleaseFile(root) {
    return readAppRelease(readFileSync(join(root, 'index.html'), 'utf8'));
}

// 日本時間の今日 (YYYY-MM-DD)。
export function todayJst(now = Date.now()) {
    return new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
