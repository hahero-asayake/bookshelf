// ハブ (cf-worker) を本番へ出す・照合する台本の共通部品 (イシュー#864)。
// 対象は hub (asayake-hub) と cdn (bookshelf-cdn) の2つだけ。wrangler.toml (bookshelf-oauth-proxy) は別のアカウントなので入れない。
// 外へ出る口 (git・wrangler・tar の起動 = io.run、Cloudflare API = io.fetch) は io で差し替えられる (単体テストは本番を叩かない)。
// トークンは環境変数 CLOUDFLARE_API_TOKEN から読み、出力・記録しない。account_id は toml から読む。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NODE, NODE_BIN, wranglerJs, cfToken } from '../verify/_env.mjs';

export const REPO = fileURLToPath(new URL('../..', import.meta.url));

// 出す対象の表。順は hub → cdn (hub が失敗したら cdn へ進まない)。
export const TARGETS = {
    hub: { script: 'asayake-hub', toml: 'wrangler.hub.toml', base: 'https://hub.asayake.org' },
    cdn: { script: 'bookshelf-cdn', toml: 'wrangler.bookshelf.toml', base: 'https://bookshelf.asayake.org' }
};
export const ORDER = ['hub', 'cdn'];

export function targetsOf(arg) {
    if (arg === 'all') return [...ORDER];
    if (TARGETS[arg]) return [arg];
    throw new Error(`--target は hub・cdn・all のどれか (渡された値: ${arg ?? '無し'})`);
}

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

// 引数を読む。--名前 値 と、値を取らない旗 (flags に挙げた物)。
export function parseArgs(argv, flags = []) {
    const out = {};
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (!a.startsWith('--')) throw new Error(`引数の形が違う: ${a}`);
        const k = a.slice(2);
        if (flags.includes(k)) { out[k] = true; continue; }
        const v = argv[i + 1];
        if (v === undefined || v.startsWith('--')) throw new Error(`--${k} に値が無い`);
        out[k] = v;
        i++;
    }
    return out;
}

// 本物の io。run(cmd, args, {cwd, env, input}) は spawnSync の結果 ({status, stdout, stderr}) を返す。
export function defaultIo(env = process.env) {
    return {
        repo: REPO,
        run: (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts }),
        fetch: (...a) => globalThis.fetch(...a),
        sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
        log: (s) => console.log(s),
        token: () => cfToken(env),
        wranglerJs: wranglerJs(env),
        env
    };
}

export const git = (io, args) => io.run('git', args, { cwd: io.repo });

// toml の account_id (直書きしない)。
export function accountIdOf(cfDir, toml) {
    const text = readFileSync(join(cfDir, toml), 'utf8');
    const m = text.match(/^account_id\s*=\s*"([^"]+)"/m);
    if (!m) throw new Error(`${toml} に account_id が無い`);
    return m[1];
}

// wrangler を起動する。トークンは子の環境変数でだけ渡す。
export function wrangler(io, args, cwd, { withToken = true, account } = {}) {
    const env = { ...io.env, PATH: `${NODE_BIN}:${io.env.PATH || ''}`, WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' };
    if (withToken) env.CLOUDFLARE_API_TOKEN = io.token();
    if (account) env.CLOUDFLARE_ACCOUNT_ID = account;
    return io.run(NODE, [io.wranglerJs, ...args], { cwd, env });
}

// git の状態。fetch 後の HEAD と origin/main、作業ツリーの汚れ (未追跡含む)、cf-worker 配下の無視されたファイル。
export function gitState(io) {
    const f = git(io, ['fetch', 'origin', '+refs/heads/main:refs/remotes/origin/main']);
    if (f.status !== 0) return { fetched: false, reason: `git fetch origin main が失敗 (exit ${f.status})` };
    const head = git(io, ['rev-parse', 'HEAD']).stdout.trim();
    const main = git(io, ['rev-parse', 'origin/main']).stdout.trim();
    const dirty = git(io, ['status', '--porcelain', '--untracked-files=all']).stdout.trim();
    const ignored = git(io, ['status', '--porcelain', '--ignored', '--untracked-files=all', '--', 'cf-worker']).stdout.trim();
    return { fetched: true, head, main, dirty, ignored };
}

// 出してよい git の状態か。違う理由の一覧を返す (空なら通す)。祖先では通さない＝HEAD が origin/main と同じ commit であること。
export function gitProblems(st) {
    if (!st.fetched) return [st.reason];
    const p = [];
    if (!st.head || st.head !== st.main) {
        p.push(`HEAD (${(st.head || '?').slice(0, 7)}) が最新の origin/main (${(st.main || '?').slice(0, 7)}) と違う (古い commit から出すと、後から main に入った cf-worker の変更を本番から外す)`);
    }
    if (st.dirty) p.push(`作業ツリーに commit していない変更か未追跡のファイルが在る:\n${st.dirty}`);
    if (st.ignored) p.push(`cf-worker/ に無視されたファイルが在る (出す物に混ざりうる):\n${st.ignored}`);
    return p;
}

// cf-worker/migrations の辞書順で最後のファイル名。
export function lastMigration(cfDir) {
    const files = readdirSync(join(cfDir, 'migrations')).filter((f) => f.endsWith('.sql')).sort();
    return files[files.length - 1] || null;
}

// アプリの版の名前 (v左.中.右)。scripts/release/lib.mjs (イシュー#875) の VERSION_RE と同じ名前・同じ字 (揃いは単体テストが見る)。
export const VERSION_RE = /^v(\d+)\.(\d+)\.(\d+)$/;

// sha に当たる版の名前の tag (イシュー#881)。{ version: 'v1.1.0' } か { version: null, why }。止めない (Message は記録で、出す中身の検査ではない)。
// ① describe は --tags が要る (v1.0.0 は軽い tag) ② 字が VERSION_RE ③ origin の同じ名前の tag が同じ commit を指す (手元だけの tag は付けない)。
export function versionTagAt(io, sha) {
    const d = git(io, ['describe', '--tags', '--exact-match', '--match', 'v*', sha]);
    if (d.status !== 0) return { version: null, why: 'tag の無い commit' };
    const name = String(d.stdout || '').trim();
    if (!VERSION_RE.test(name)) return { version: null, why: `tag ${name} は版の名前の形 (v左.中.右) でない` };
    const r = git(io, ['ls-remote', '--tags', 'origin', `refs/tags/${name}`, `refs/tags/${name}^{}`]);
    if (r.status !== 0) return { version: null, why: `origin の tag を読めない (git ls-remote exit ${r.status})` };
    const refs = new Map(String(r.stdout || '').split('\n').map((l) => l.trim().split(/\s+/)).filter((a) => a.length === 2).map(([s, ref]) => [ref, s]));
    // 注釈つきは ^{} の行が commit・軽い tag は本体の行が commit。
    const at = refs.get(`refs/tags/${name}^{}`) || refs.get(`refs/tags/${name}`);
    if (!at) return { version: null, why: `tag ${name} は手元だけ (origin に無い)` };
    if (at !== sha) return { version: null, why: `origin の tag ${name} は別の commit (${at.slice(0, 7)}) を指す` };
    return { version: name };
}

// 出す時の一言。「[<版の名前> ]#<issue> <HEAD の先頭7桁> <note>」を頭から100字で切る (版の名前と7桁は切れない)。
// issue が番号でない時 (Actions の release) は # を付けない。版の名前は HEAD に版の tag が在る時だけ (versionTagAt)。
export function buildMessage(issue, head, note, version) {
    const s = `${version ? version + ' ' : ''}${/^\d+$/.test(String(issue)) ? '#' : ''}${issue} ${head.slice(0, 7)}${note ? ' ' + note : ''}`.replace(/\s+/g, ' ').trim();
    return [...s].slice(0, 100).join('');
}

// wrangler deployments list の出力を、deployment ごとの塊 [{created, message, versions:[{pct,id}]}] にする (古い順)。
export function parseDeployments(text) {
    const blocks = [];
    let cur = null;
    let inVersions = false;
    for (const line of String(text).split('\n')) {
        const created = line.match(/^Created:\s+(\S+)/);
        if (created) { cur = { created: created[1], message: null, versions: [] }; blocks.push(cur); inVersions = false; continue; }
        if (!cur) continue;
        const msg = line.match(/^Message:\s+(.*)$/);
        if (msg && !inVersions) { cur.message = msg[1].trim(); continue; }
        const v = line.match(/\((\d+)%\)\s+([0-9a-f-]{36})/);
        if (v) { cur.versions.push({ pct: Number(v[1]), id: v[2] }); inVersions = true; }
    }
    return blocks.filter((b) => b.versions.length);
}

// 今動いている版 (末尾の塊) と、直前に本番だった版 (末尾から2番目)。100% でない版が在れば例外 (段階の配信中は扱わない)。
export function currentAndPrevious(text) {
    const blocks = parseDeployments(text);
    if (!blocks.length) throw new Error('deployments list から版を読めない');
    const one = (b) => {
        if (b.versions.length !== 1 || b.versions[0].pct !== 100) {
            throw new Error(`100% でない版が在る (${b.versions.map((v) => `${v.pct}% ${v.id}`).join(', ')})＝段階の配信中は扱わない`);
        }
        return b.versions[0].id;
    };
    const last = blocks[blocks.length - 1];
    const prev = blocks.length > 1 ? blocks[blocks.length - 2] : null;
    return { current: one(last), currentMessage: last.message, previous: prev ? one(prev) : null };
}

export function readDeployments(io, cfDir, t) {
    const r = wrangler(io, ['deployments', 'list', '-c', TARGETS[t].toml], cfDir, { account: accountIdOf(cfDir, TARGETS[t].toml) });
    if (r.status !== 0) throw new Error(`deployments list が失敗 (${t}・exit ${r.status})`);
    return currentAndPrevious(r.stdout);
}

// multipart の1番目の part (JS モジュール) を取り出す。
export function firstPart(raw, contentType) {
    const boundary = (String(contentType).match(/boundary=("?)([^";]+)\1/) || [])[2];
    if (!boundary) return null;
    const text = Buffer.from(raw).toString('latin1');
    const parts = text.split(`--${boundary}`).slice(1).filter((p) => !p.startsWith('--'));
    const first = parts[0] || '';
    const sep = first.indexOf('\r\n\r\n');
    if (sep < 0) return null;
    let body = first.slice(sep + 4);
    if (body.endsWith('\r\n')) body = body.slice(0, -2);
    return Buffer.from(body, 'latin1');
}

// 本番で動いている中身 (読むだけ)。
export async function fetchProdModule(io, cfDir, t) {
    const acct = accountIdOf(cfDir, TARGETS[t].toml);
    const res = await io.fetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/workers/scripts/${TARGETS[t].script}/content/v2`, {
        headers: { Authorization: `Bearer ${io.token()}` }, signal: AbortSignal.timeout(20000)
    });
    if (!res.ok) throw new Error(`本番の中身を読めない (${t}・HTTP ${res.status})`);
    const mod = firstPart(Buffer.from(await res.arrayBuffer()), res.headers.get('content-type') || '');
    if (!mod) throw new Error(`本番の中身が multipart でない (${t})`);
    return mod;
}

// dry-run で組んだ中身 (deploy はしない・トークンは要らない)。
export function bundle(io, cfDir, t, outdir) {
    rmSync(outdir, { recursive: true, force: true });
    const r = wrangler(io, ['deploy', '-c', TARGETS[t].toml, '--dry-run', '--outdir', outdir], cfDir, { withToken: false });
    if (r.status !== 0) throw new Error(`dry-run が失敗 (${t}・exit ${r.status})`);
    const files = readdirSync(outdir).filter((f) => f.endsWith('.js'));
    if (files.length !== 1) throw new Error(`dry-run の出力の js が1本でない (${t}: ${files.join(',') || '無し'})`);
    return readFileSync(join(outdir, files[0]));
}

// ref の cf-worker を取り出す (git archive → tar)。取り出した cf-worker の置き場を返す。
export function extractRef(io, ref, dir) {
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const tarFile = join(dir, 'cf-worker.tar');
    const a = git(io, ['archive', '--format=tar', '-o', tarFile, ref, 'cf-worker']);
    if (a.status !== 0) throw new Error(`git archive ${ref} が失敗`);
    const x = io.run('tar', ['-xf', tarFile, '-C', dir]);
    if (x.status !== 0) throw new Error('tar の展開が失敗');
    return join(dir, 'cf-worker');
}

// 2つの中身の差の行数 (diff -u の +/- 行)。差分は file に書く。
export function diffCount(io, a, b, dir, label) {
    mkdirSync(dir, { recursive: true });
    const fa = join(dir, `${label}-prod.js`);
    const fb = join(dir, `${label}-local.js`);
    writeFileSync(fa, a);
    writeFileSync(fb, b);
    const d = io.run('diff', ['-u', fa, fb]);
    writeFileSync(join(dir, `${label}.diff`), d.stdout || '');
    return (d.stdout || '').split('\n').filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l)).length;
}

// 本番と手元の中身を比べた結果。
export async function compareOne(io, cfDir, t, workDir) {
    const prod = await fetchProdModule(io, cfDir, t);
    const local = bundle(io, cfDir, t, join(workDir, `dry-${t}`));
    const same = sha256(prod) === sha256(local);
    const diffLines = same ? 0 : diffCount(io, prod, local, workDir, `diff-${t}`);
    return { prod: { bytes: prod.length, sha256: sha256(prod) }, local: { bytes: local.length, sha256: sha256(local) }, same, diffLines };
}

// 出した後の確かめ。/sitemap.xml は読まない (配信の控えに最長4時間残る)。
export const PROBES = {
    hub: [
        { name: 'POST /session (不正 idToken)', path: '/session', init: { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"idToken":"invalid"}' }, expect: 401 },
        { name: 'GET /usage (キー無し)', path: '/usage', init: { method: 'GET' }, expect: 401 },
        { name: 'GET /community/sites', path: '/community/sites', init: { method: 'GET' }, expect: 200 }
    ],
    cdn: [
        { name: 'GET /hahero/', path: '/hahero/', init: { method: 'GET' }, expect: 200 }
    ]
};

export async function probe(io, t) {
    const out = [];
    for (const p of PROBES[t]) {
        let status = null;
        try {
            const r = await io.fetch(TARGETS[t].base + p.path, { ...p.init, redirect: 'manual', signal: AbortSignal.timeout(15000) });
            status = r.status;
        } catch (e) {
            status = `error: ${e.message}`;
        }
        out.push({ name: p.name, expect: p.expect, status, ok: status === p.expect });
    }
    return out;
}
