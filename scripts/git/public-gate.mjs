#!/usr/bin/env node
// 公開の門 (public-gate・イシュー#845)。公開リポジトリへ出る中身・ファイルの場所・commit の文面を見る。
//
//   node scripts/git/public-gate.mjs --range <base>..<head>   増えた分 (commit ごとの追加行・追加/改名のパス・文面)
//   node scripts/git/public-gate.mjs --tree [<rev>]           木の全体 (その版の全ファイル・既定 HEAD)
//   --show   手元だけ、一致した字も出す (GITHUB_ACTIONS の下では断る)
//
// 規則＝public-gate.rules.mjs (一般の型・MODE・NEW_ROOT)。許可＝public-gate.allow.json。
// 入れてよい場所＝public-gate.paths.txt (1行1 glob・先頭 ! は断る場所・空なら場所の検査は切る)。
// 固有の語＝リポジトリの外のファイル (BOOKSHELF_PUBLIC_GATE_TERMS / git config bookshelf.publicGateTerms /
//   本文を BOOKSHELF_PUBLIC_GATE_TERMS_TEXT)。許可と場所の一覧の置き場は BOOKSHELF_PUBLIC_GATE_DIR で替えられる (テスト用)。
//
// 出力に一致した字・行・固有の語は出さない (公開のログに出る前提)。出すのは規則 id・パス:行・長さ・sha256 の先頭12桁。
// 終了コード：0＝当たり無し、または警告だけ／10＝止める側で当たり (MODE が block の時)／20＝設定の誤り・内部の誤り。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULES, EMAIL_RULE, MODE, NEW_ROOT, SELF_EXEMPT } from './public-gate.rules.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const MAX_BLOB = 2 * 1024 * 1024;
const ZERO = /^0+$/;

class ConfigError extends Error {}

function git(args, opts = {}) {
  const r = spawnSync('git', ['-c', 'core.quotepath=false', ...args], { encoding: opts.buffer ? undefined : 'utf8', maxBuffer: 1 << 30, input: opts.input });
  if (r.status !== 0 && !opts.allowFail) throw new Error(`git ${args[0]} が失敗: ${String(r.stderr).trim().split('\n')[0]}`);
  return r;
}
const gitOut = (args) => git(args).stdout;
const gitConfig = (key) => { const r = git(['config', '--get', key], { allowFail: true }); return r.status === 0 ? r.stdout.trim() : ''; };

export const digest = (s) => createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 12);

// glob：* は / 以外、** は / を含む、全体一致
export function globToRe(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') { i++; if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*'; } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// 固有の語：`[id] level` の行で区切り、その下の各行が語 (# と空行は読まない)。
// 語の前後は「英数字かどうか」だけで区切る＝隣が英数字なら語の一部として外し、_・-・日本語・行の端なら当てる。
// \b は _ を語の字とみなすため、前後に _ が付いた語 (例 41_<語>・<語>_old) を取りこぼしていた (イシュー#894)。
export function parseTerms(text) {
  const rules = [];
  let cur = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const h = line.match(/^\[([a-z0-9-]+)\]\s+(block|notice)$/);
    if (h) { cur = { id: h[1], group: '固有の語', level: h[2], words: [] }; rules.push(cur); continue; }
    if (!cur) throw new ConfigError('固有の語のファイルの先頭に [id] level の行が無い');
    cur.words.push(line);
  }
  return rules.filter((r) => r.words.length).map((r) => ({
    id: r.id, group: r.group, level: r.level,
    re: new RegExp(r.words.map((w) => `${/^[A-Za-z0-9]/.test(w) ? '(?<![A-Za-z0-9])' : ''}${escRe(w)}${/[A-Za-z0-9]$/.test(w) ? '(?![A-Za-z0-9])' : ''}`).join('|'), 'gi'),
  }));
}

function loadTerms() {
  const text = process.env.BOOKSHELF_PUBLIC_GATE_TERMS_TEXT;
  if (text && text.trim()) return { rules: parseTerms(text), from: 'text' };
  const file = process.env.BOOKSHELF_PUBLIC_GATE_TERMS || gitConfig('bookshelf.publicGateTerms');
  if (file && existsSync(file)) return { rules: parseTerms(readFileSync(file, 'utf8')), from: 'file' };
  return { rules: [], from: null };
}

function loadAllow(dir) {
  const f = join(dir, 'public-gate.allow.json');
  if (!existsSync(f)) return [];
  let j;
  try { j = JSON.parse(readFileSync(f, 'utf8')); } catch { throw new ConfigError('許可のファイルが JSON として読めない'); }
  if (!Array.isArray(j.entries)) throw new ConfigError('許可のファイルに entries の配列が無い');
  return j.entries.map((e, i) => {
    if (!e.rule || !e.path || !/^[0-9a-f]{12}$/.test(e.digest || '') || !String(e.reason || '').trim()) {
      throw new ConfigError(`許可の ${i + 1} 件目に rule・path・digest(12桁)・reason のどれかが無い`);
    }
    return { ...e, pathRe: globToRe(e.path), used: 0 };
  });
}

function loadPaths(dir) {
  const f = join(dir, 'public-gate.paths.txt');
  const allow = []; const deny = [];
  if (existsSync(f)) {
    for (const raw of readFileSync(f, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      if (line.startsWith('!')) deny.push(globToRe(line.slice(1))); else allow.push(globToRe(line));
    }
  }
  return { allow, deny, on: allow.length > 0 || deny.length > 0 };
}

function pathOk(paths, p) {
  if (paths.deny.some((re) => re.test(p))) return false;
  return paths.allow.length === 0 || paths.allow.some((re) => re.test(p));
}

function scanText(ctx, text, where) {
  const lines = text.split('\n');
  for (const rule of ctx.rules) {
    if (rule.only && (where.path.startsWith('<') || !rule.only.test(where.path))) continue;
    lines.forEach((line, i) => {
      rule.re.lastIndex = 0;
      let m;
      while ((m = rule.re.exec(line))) {
        if (m[0] === '') { rule.re.lastIndex++; continue; }
        ctx.hit(rule, where.path, where.lineOf ? where.lineOf(i) : i + 1, m[0], where.commit);
      }
    });
  }
}

function makeCtx({ show, dir }) {
  const terms = loadTerms();
  const ctx = {
    rules: [...RULES, ...terms.rules], termsFrom: terms.from,
    allow: loadAllow(dir), paths: loadPaths(dir), findings: [], allowed: 0, show,
    hit(rule, path, line, text, commit) {
      const d = digest(text);
      const a = ctx.allow.find((e) => e.rule === rule.id && e.digest === d && e.pathRe.test(path));
      if (a) { a.used++; ctx.allowed++; return; }
      ctx.findings.push({ id: rule.id, group: rule.group, level: rule.level, path, line, len: text.length, digest: d, commit, fix: rule.fix, text });
    },
  };
  return ctx;
}

function isBinary(buf) { return buf.subarray(0, 8000).includes(0); }

// 木の全体
function runTree(ctx, rev) {
  const names = gitOut(['ls-tree', '-r', '-z', '--name-only', rev]).split('\0').filter(Boolean);
  if (ctx.paths.on) for (const p of names) if (!pathOk(ctx.paths, p)) ctx.findings.push({ id: 'path-not-allowed', group: '場所', level: 'block', path: p, line: 0, len: 0, digest: '-', fix: '入れてよい場所の一覧に無い' });
  const targets = names.filter((p) => !SELF_EXEMPT.includes(p));
  const out = git(['cat-file', '--batch'], { buffer: true, input: targets.map((p) => `${rev}:${p}`).join('\n') + '\n' }).stdout;
  let pos = 0;
  for (const p of targets) {
    const nl = out.indexOf(10, pos);
    const head = out.subarray(pos, nl).toString();
    const size = Number(head.split(' ')[2]);
    const body = out.subarray(nl + 1, nl + 1 + size);
    pos = nl + 1 + size + 1;
    if (!Number.isFinite(size) || size > MAX_BLOB || isBinary(body)) continue;
    scanText(ctx, body.toString('utf8'), { path: p });
  }
  return { commits: 0, files: targets.length };
}

// 増えた分：commit ごとに追加行・追加/改名のパス・文面を見る
function runRange(ctx, range) {
  let [base, head] = range.split('..');
  if (!head) throw new ConfigError('--range は <base>..<head> で渡す');
  if (!base || ZERO.test(base)) {
    // 新しい枝の初回 push：origin/main との分かれ目から先を見る (無ければ全部)
    const mb = git(['merge-base', head, 'origin/main'], { allowFail: true });
    base = mb.status === 0 ? mb.stdout.trim() : '';
  }
  const list = gitOut(['rev-list', '--reverse', base ? `${base}..${head}` : head]).split('\n').filter(Boolean);
  for (const c of list) {
    const meta = gitOut(['show', '-s', '--format=%ae%x00%ce%x00%P%x00%B', c]);
    const [ae, ce, parents, ...msgParts] = meta.split('\0');
    const msg = msgParts.join('\0');
    scanText(ctx, msg, { path: '<commit-msg>', commit: c });
    for (const email of new Set([ae, ce])) {
      if (email && !EMAIL_RULE.ok.test(email)) ctx.hit(EMAIL_RULE, '<commit-author>', 0, email, c);
    }
    if (parents.trim().split(/\s+/).filter(Boolean).length > 1) continue; // merge の中身は各 commit で見る
    const diff = git(['diff-tree', '--root', '-r', '-M', '-p', '-U0', '--no-color', '--no-commit-id', c], { buffer: true }).stdout.toString('utf8');
    scanDiff(ctx, diff, c);
  }
  return { commits: list.length };
}

function scanDiff(ctx, diff, commit) {
  let path = null; let added = []; let lineNo = 0; let binary = false;
  const flush = () => {
    if (path && added.length && !binary && !SELF_EXEMPT.includes(path)) {
      const nums = added.map((a) => a.n);
      scanText(ctx, added.map((a) => a.t).join('\n'), { path, commit, lineOf: (i) => nums[i] });
    }
    added = [];
  };
  let isNew = false; let renameTo = null;
  for (const l of diff.split('\n')) {
    if (l.startsWith('diff --git ')) { flush(); path = null; isNew = false; renameTo = null; binary = false; continue; }
    if (l.startsWith('new file mode')) { isNew = true; continue; }
    if (l.startsWith('rename to ')) { renameTo = l.slice(10); path = renameTo; checkPath(ctx, renameTo, commit); continue; }
    if (l.startsWith('Binary files')) { binary = true; continue; }
    if (l.startsWith('+++ ')) {
      if (l !== '+++ /dev/null') { path = l.slice(4).replace(/^b\//, ''); if (isNew && !renameTo) checkPath(ctx, path, commit); }
      continue;
    }
    if (l.startsWith('--- ')) continue;
    const h = l.match(/^@@ -\S+ \+(\d+)(?:,\d+)? @@/);
    if (h) { lineNo = Number(h[1]); continue; }
    if (l.startsWith('+')) { added.push({ n: lineNo, t: l.slice(1) }); lineNo++; }
  }
  flush();
}

function checkPath(ctx, p, commit) {
  if (ctx.paths.on && !pathOk(ctx.paths, p)) ctx.findings.push({ id: 'path-not-allowed', group: '場所', level: 'block', path: p, line: 0, len: 0, digest: '-', commit, fix: '入れてよい場所の一覧に無い' });
}

// 新しい根の子孫か (作り直しの後だけ。設定が空なら飛ばす)
function checkRoot(ctx, head) {
  const root = gitConfig('bookshelf.publicGateRoot') || NEW_ROOT;
  if (!root) return 'skip';
  const r = git(['merge-base', '--is-ancestor', root, head], { allowFail: true });
  if (r.status === 0) return 'ok';
  ctx.findings.push({ id: 'not-descendant-of-new-root', group: '履歴', level: 'block', path: '<history>', line: 0, len: 0, digest: '-', commit: head, fix: '作り直しの前の履歴を送らない' });
  return 'ng';
}

function effectiveMode() {
  const env = process.env.BOOKSHELF_PUBLIC_GATE; const cfg = gitConfig('bookshelf.publicGate');
  return [MODE, env, cfg].includes('block') ? 'block' : 'warn';
}

export function main(argv) {
  const show = argv.includes('--show');
  if (show && process.env.GITHUB_ACTIONS) { console.error('public-gate: --show は CI では使えない'); return 20; }
  const dir = process.env.BOOKSHELF_PUBLIC_GATE_DIR || HERE;
  const ctx = makeCtx({ show, dir });
  const mode = effectiveMode();
  const ri = argv.indexOf('--range'); const ti = argv.indexOf('--tree');
  let info; let root = 'skip';
  if (ri >= 0) {
    const range = argv[ri + 1] || '';
    info = runRange(ctx, range);
    root = checkRoot(ctx, range.split('..')[1]);
  } else if (ti >= 0) {
    const rev = argv[ti + 1] && !argv[ti + 1].startsWith('--') ? argv[ti + 1] : 'HEAD';
    info = runTree(ctx, rev);
  } else { console.error('public-gate: --range <base>..<head> か --tree [<rev>] を渡す'); return 20; }

  const blocks = ctx.findings.filter((f) => f.level === 'block');
  const notices = ctx.findings.filter((f) => f.level !== 'block');
  for (const f of [...blocks, ...notices]) {
    const at = f.line ? `${f.path}:${f.line}` : f.path;
    const c = f.commit ? ` commit=${f.commit.slice(0, 8)}` : '';
    const seen = show ? ` 字=${JSON.stringify(f.text)}` : '';
    console.log(`public-gate: [${f.level === 'block' ? '止める' : '知らせる'}] ${f.id} ${at} 長さ=${f.len} sha=${f.digest}${c}${f.fix ? ` → ${f.fix}` : ''}${seen}`);
  }
  if (ti >= 0) for (const a of ctx.allow) if (!a.used) console.log(`public-gate: [知らせる] 使われていない許可 ${a.rule} ${a.path} sha=${a.digest}`);
  const counts = {};
  for (const f of ctx.findings) counts[f.id] = (counts[f.id] || 0) + 1;
  console.log(`public-gate: 要約 mode=${mode} 止める=${blocks.length} 知らせる=${notices.length} 許可で外した=${ctx.allowed}`
    + ` ${info.commits ? `commit=${info.commits}` : `files=${info.files}`}`
    + ` 固有の語=${ctx.termsFrom ? '見た' : '見ていない'} 場所の検査=${ctx.paths.on ? '有効' : '切'} 新しい根=${root}`);
  if (!ctx.termsFrom) console.log('public-gate: 固有の語のファイルが無い＝一般の型だけで見た');
  if (Object.keys(counts).length) console.log(`public-gate: 件数 ${Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' ')}`);
  if (blocks.length && mode === 'block') return 10;
  if (blocks.length) console.log('public-gate: 警告だけ (mode=warn) なので通す');
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let code;
  try { code = main(process.argv.slice(2)); } catch (e) {
    console.error(`public-gate: ${e instanceof ConfigError ? '設定の誤り' : '内部の誤り'}: ${e.message}`);
    code = 20;
  }
  process.exit(code);
}
