#!/usr/bin/env node
// 本番 (GitHub Pages) に出す物だけを写す組み立て台本 (イシュー#843)。依存は足さない (node の標準だけ)。
//
//   node scripts/pages/build-site.mjs --out <dir>      一覧 (scripts/pages/site-files.json) の物だけを <dir> へ写す
//   node scripts/pages/build-site.mjs --check <_site>  Jekyll を通した後の <_site> を一覧と突き合わせて検査する
//   node scripts/pages/build-site.mjs --list           写す物の一覧を出すだけ
//
// 元にするのは git が追っているファイルだけ (git ls-files)。node_modules・_trash 等の手元だけの物は出ない。
// mode=all の時は木を丸ごと写す (今までの枝配信と同じ物＝戻し口)。_config.yml も書かない。
// mode=list の時は写し先に _config.yml を書き、Jekyll が _ で始まる legal/_legal.css を外さないようにする。
// 仕組み・足し方・戻し方は docs/ops/pages-delivery.md。

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..', '..');
export const SITE_FILES_PATH = join(HERE, 'site-files.json');

// list の時だけ写し先に置く Jekyll の設定。repo 直下には置かない (枝配信の今の振る舞いを変えないため)。
export const JEKYLL_CONFIG = 'include:\n  - "_legal.css"\n';

export function loadSiteFiles(path = SITE_FILES_PATH) {
    const cfg = JSON.parse(readFileSync(path, 'utf8'));
    if (cfg.mode !== 'list' && cfg.mode !== 'all') {
        throw new Error(`site-files.json の mode は list か all: ${cfg.mode}`);
    }
    for (const k of ['include', 'mustExist', 'mustNotExist']) {
        if (!Array.isArray(cfg[k])) throw new Error(`site-files.json の ${k} が配列でない`);
    }
    return cfg;
}

// 一覧の1項目が path に当たるか。書き方は「そのままのパス」か「フォルダ/**」(その下の全部) の2つだけ。
export function matchesPattern(pattern, path) {
    if (pattern.endsWith('/**')) {
        const dir = pattern.slice(0, -3);
        return path.startsWith(dir + '/');
    }
    if (pattern.includes('*')) throw new Error(`使えない書き方 (そのままのパスか フォルダ/** だけ): ${pattern}`);
    return path === pattern;
}

export function isIncluded(cfg, path) {
    if (cfg.mode === 'all') return true;
    return cfg.include.some((p) => matchesPattern(p, path));
}

export function trackedFiles(root = REPO_ROOT) {
    const out = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return out.split('\0').filter(Boolean).filter((p) => existsSync(join(root, p)));
}

export function selectFiles(cfg, files) {
    return files.filter((p) => isIncluded(cfg, p));
}

export function buildSite({ out, root = REPO_ROOT, cfg = loadSiteFiles() }) {
    if (!out) throw new Error('--out <dir> が要る');
    const outDir = resolve(out);
    if (outDir === resolve(root)) throw new Error('--out に repo 直下は指定できない');
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    const files = selectFiles(cfg, trackedFiles(root));
    for (const p of files) {
        const dst = join(outDir, p);
        mkdirSync(dirname(dst), { recursive: true });
        copyFileSync(join(root, p), dst);
    }
    if (cfg.mode === 'list') writeFileSync(join(outDir, '_config.yml'), JEKYLL_CONFIG);
    return { mode: cfg.mode, count: files.length, files };
}

function walk(dir, base = dir, acc = []) {
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full, base, acc);
        else acc.push(full.slice(base.length + 1).split('\\').join('/'));
    }
    return acc;
}

// md は Jekyll が html にする: a/b.md → a/b.html、README.md はそのフォルダの index.html にもなる。
function mdOutputs(p) {
    const html = p.replace(/\.md$/, '.html');
    const out = [html];
    if (/(^|\/)README\.md$/.test(p)) out.push(p.replace(/README\.md$/, 'index.html'));
    return out;
}

export function checkSite({ site, root = REPO_ROOT, cfg = loadSiteFiles() }) {
    const siteDir = resolve(site);
    const errors = [];
    const expected = selectFiles(cfg, trackedFiles(root));
    let same = 0;
    let md = 0;
    // all (戻し口) では _config.yml を書かない＝Jekyll が _ と . で始まる物を外す (枝配信と同じ) ので、それは問わない
    const hidden = (p) => p.split('/').some((s) => s.startsWith('_') || s.startsWith('.'));
    for (const p of expected) {
        if (cfg.mode === 'all' && hidden(p)) continue;
        if (p.endsWith('.md')) {
            md++;
            if (!mdOutputs(p).some((h) => existsSync(join(siteDir, h)))) errors.push(`md が html になっていない: ${p}`);
            continue;
        }
        const dst = join(siteDir, p);
        if (!existsSync(dst)) { errors.push(`無い: ${p}`); continue; }
        if (!readFileSync(dst).equals(readFileSync(join(root, p)))) { errors.push(`中身が元と違う: ${p}`); continue; }
        same++;
    }
    for (const p of cfg.mustExist) {
        if (cfg.mode === 'all' && hidden(p)) continue;
        if (!existsSync(join(siteDir, p))) errors.push(`mustExist が無い: ${p}`);
    }
    // mustContain: Jekyll が作る html に本番の URL が入っているか。github-metadata が Pages の設定を読めないと
    // (token が無い等) 手引きのリンクが /pages/<owner>/<repo>/... になり本番で 404 になるので、ここで止める (#843 step2 で実測)。
    for (const [p, needle] of Object.entries(cfg.mustContain || {})) {
        const f = join(siteDir, p);
        if (!existsSync(f) || !readFileSync(f, 'utf8').includes(needle)) errors.push(`mustContain が満たされない: ${p} に ${needle}`);
    }
    let notExistOk = 0;
    if (cfg.mode === 'list') {
        for (const p of cfg.mustNotExist) {
            if (existsSync(join(siteDir, p))) errors.push(`mustNotExist が在る: ${p}`);
            else notExistOk++;
        }
    }
    const total = existsSync(siteDir) ? walk(siteDir).length : 0;
    return { ok: errors.length === 0, errors, total, expected: expected.length, same, md, notExistOk };
}

function main(argv) {
    const args = argv.slice(2);
    const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
    if (args.includes('--list')) {
        const cfg = loadSiteFiles();
        for (const p of selectFiles(cfg, trackedFiles())) console.log(p);
        return 0;
    }
    if (val('--out')) {
        const r = buildSite({ out: val('--out') });
        console.log(`build-site: mode=${r.mode} ${r.count} 本を写した → ${val('--out')}`);
        return 0;
    }
    if (val('--check')) {
        const r = checkSite({ site: val('--check') });
        for (const e of r.errors) console.error(`✗ ${e}`);
        console.log(`check-site: _site ${r.total} 本・一覧 ${r.expected} 本 (md ${r.md})・バイト一致 ${r.same}・mustExist ${loadSiteFiles().mustExist.length}・mustNotExist 不在 ${r.notExistOk}・誤り ${r.errors.length}`);
        return r.ok ? 0 : 1;
    }
    console.error('使い方: build-site.mjs --out <dir> | --check <_site> | --list');
    return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    process.exit(main(process.argv));
}
