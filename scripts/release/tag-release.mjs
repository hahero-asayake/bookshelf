#!/usr/bin/env node
// リリースの PR が main に入った後に、版の名前の tag を打つ台本 (イシュー#875・ADR-013 案A)。
//
//   node scripts/release/tag-release.mjs (--pr <番号> | --pr-json <ファイル>) [--remote <名前>]
//        [--date YYYY-MM-DD] [--apply] [--release] [--gh <gh の命令>]
//
// 1. PR を読む：gh pr view <番号> --json number,state,baseRefName,mergeCommit,title,body
//    (--pr-json はその JSON をファイルで渡す＝テスト用・gh を呼ばない)。
// 2. 検査 (1つでも違えば exit 1 で何も打たない)：
//    - PR が MERGED・main 向け・merge commit の sha が在る
//    - 題の頭が「vX.Y.Z リリース（YYYY-MM-DD）」の形
//    - merge commit が <remote>/main に在る (fetch し直してから見る。main に無い commit へは打たない)
//    - merge commit の index.html の data-app-release の字＝題の版
//    - 同じ名前の tag が <remote> にも手元にも無い
//    - merge commit から辿れる前の v* tag より大きい (前の tag が無ければ止める＝v1.0.0 はリリースの日の台本が打つ)
// 3. 既定は空回し (打つ命令を出すだけ)。--apply で注釈つきの tag を打って push し、
//    git ls-remote の ^{} の sha が merge commit と同じかを確かめる。
// 4. --release (--apply と一緒に) で GitHub の Release を作る (gh release create・本文は PR の本文)。
//    gh の命令は --gh か環境変数 BOOKSHELF_GH で替えられる (既定 gh)。
//
// 終わりの値：0 済んだ (空回しを含む)／1 検査や引数の誤り (何も打っていない)／4 打つ途中で落ちた (出力の続きを手で行う)

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compareVersions, git, isVersion, previousVersion, readAppRelease, remoteTagExists, repoRoot, todayJst } from './lib.mjs';

export const TITLE_RE = /^(v\d+\.\d+\.\d+) リリース（(\d{4}-\d{2}-\d{2})）/;
const PR_FIELDS = 'number,state,baseRefName,mergeCommit,title,body';

function parseArgs(argv) {
    const o = { pr: null, prJson: null, remote: 'origin', date: null, apply: false, release: false, gh: process.env.BOOKSHELF_GH || 'gh' };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const val = () => {
            const v = argv[++i];
            if (v === undefined || v.startsWith('--')) throw new Error(`${a} に値が要る`);
            return v;
        };
        if (a === '--pr') o.pr = val();
        else if (a === '--pr-json') o.prJson = val();
        else if (a === '--remote') o.remote = val();
        else if (a === '--date') o.date = val();
        else if (a === '--apply') o.apply = true;
        else if (a === '--release') o.release = true;
        else if (a === '--gh') o.gh = val();
        else throw new Error(`知らない引数: ${a}`);
    }
    if (!o.pr === !o.prJson) throw new Error('--pr <番号> か --pr-json <ファイル> のどちらか1つが要る');
    if (o.pr && !/^\d+$/.test(o.pr)) throw new Error(`--pr は番号: ${o.pr}`);
    if (o.date && !/^\d{4}-\d{2}-\d{2}$/.test(o.date)) throw new Error(`--date の形は YYYY-MM-DD: ${o.date}`);
    return o;
}

function readPr(root, o) {
    const raw = o.prJson
        ? readFileSync(o.prJson, 'utf8')
        : execFileSync(o.gh, ['pr', 'view', o.pr, '--json', PR_FIELDS], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return JSON.parse(raw);
}

// ls-remote の行から、tag が指す commit (注釈つきなら ^{} の行・軽い tag ならその行) と注釈つきかを返す。
export function remoteTagTarget(root, remote, name) {
    const out = git(root, ['ls-remote', '--tags', remote, `refs/tags/${name}`, `refs/tags/${name}^{}`]).trim();
    let direct = null, peeled = null;
    for (const line of out.split('\n')) {
        const [sha, ref] = line.trim().split(/\s+/);
        if (ref === `refs/tags/${name}`) direct = sha;
        else if (ref === `refs/tags/${name}^{}`) peeled = sha;
    }
    if (!direct) return null;
    return { commit: peeled || direct, annotated: !!peeled };
}

function localTagExists(root, name) {
    try {
        git(root, ['rev-parse', '-q', '--verify', `refs/tags/${name}`]);
        return true;
    } catch {
        return false;
    }
}

export function check(root, o, pr) {
    const errors = [];
    if (pr.state !== 'MERGED') errors.push(`PR が MERGED でない (${pr.state})`);
    if (pr.baseRefName && pr.baseRefName !== 'main') errors.push(`PR が main 向けでない (${pr.baseRefName})`);
    const sha = pr.mergeCommit && pr.mergeCommit.oid;
    if (!sha || !/^[0-9a-f]{40}$/.test(sha)) errors.push('merge commit の sha が無い');
    const m = TITLE_RE.exec(String(pr.title || ''));
    if (!m) errors.push(`題の頭が「vX.Y.Z リリース（YYYY-MM-DD）」の形でない: ${pr.title}`);
    const version = m ? m[1] : null;
    const date = o.date || (m ? m[2] : todayJst());
    if (errors.length) return { errors, version, sha, date };

    const mainRef = `${o.remote}/main`;
    try {
        git(root, ['fetch', '-q', o.remote, `+refs/heads/main:refs/remotes/${mainRef}`]);
    } catch (e) {
        errors.push(`${o.remote} から main を取り直せない: ${String(e.message || e).split('\n')[0]}`);
        return { errors, version, sha, date };
    }
    try {
        git(root, ['merge-base', '--is-ancestor', sha, mainRef]);
    } catch {
        errors.push(`merge commit ${sha.slice(0, 7)} が ${mainRef} に無い (main に入っていない commit へは打たない)`);
        return { errors, version, sha, date };
    }
    try {
        const shown = readAppRelease(git(root, ['show', `${sha}:index.html`]));
        if (shown !== version) errors.push(`merge commit の index.html の版の字 (${shown}) が題の版 (${version}) と違う`);
    } catch (e) {
        errors.push(`merge commit の index.html の版の字を読めない: ${e.message}`);
    }
    try {
        if (remoteTagExists(root, o.remote, version)) errors.push(`同じ名前の tag が ${o.remote} に在る: ${version}`);
    } catch (e) {
        errors.push(`${o.remote} の tag を読めない: ${String(e.message || e).split('\n')[0]}`);
    }
    if (localTagExists(root, version)) errors.push(`同じ名前の tag が手元に在る: ${version} (古い写しなら git tag -d ${version} で外してから流す)`);
    const prev = previousVersion(root, sha);
    if (!prev) errors.push(`merge commit から辿れる前の版の tag (v*) が無い (v1.0.0 はリリースの日の台本が打つ)`);
    else if (isVersion(version) && compareVersions(version, prev) <= 0) errors.push(`前の版 ${prev} より大きくない: ${version}`);
    return { errors, version, sha, date, prev };
}

function commands(o, r) {
    const msg = `${r.version}（${r.date}）`;
    const lines = [
        `git tag -a ${r.version} ${r.sha} -m "${msg}"`,
        `git push ${o.remote} refs/tags/${r.version}`,
        `git ls-remote --tags ${o.remote} refs/tags/${r.version}^{}   # sha が ${r.sha} と同じか`,
    ];
    if (o.release) lines.push(`${o.gh} release create ${r.version} --title ${r.version} --notes-file <PR の本文>`);
    return { msg, lines };
}

export function main(argv, { cwd = process.cwd(), stdout = process.stdout, stderr = process.stderr } = {}) {
    let o;
    try {
        o = parseArgs(argv);
    } catch (e) {
        stderr.write(`tag-release: ${e.message}\n`);
        return 1;
    }
    const root = repoRoot(cwd);
    let pr;
    try {
        pr = readPr(root, o);
    } catch (e) {
        stderr.write(`tag-release: PR を読めない: ${String(e.message || e).split('\n')[0]}\n`);
        return 1;
    }
    const r = check(root, o, pr);
    if (r.errors.length) {
        for (const e of r.errors) stderr.write(`tag-release: ${e}\n`);
        stderr.write('tag-release: 検査が落ちたので何も打っていない\n');
        return 1;
    }
    const { msg, lines } = commands(o, r);
    stdout.write(`PR #${pr.number ?? o.pr ?? '?'}「${pr.title}」\nmerge commit ${r.sha}・前の版 ${r.prev} → ${r.version}\n\n`);
    if (!o.apply) {
        stdout.write(`空回し (打っていない)。打つ命令:\n${lines.map((l) => `  ${l}`).join('\n')}\n\n--apply を付けて流すと打つ。\n`);
        return 0;
    }
    try {
        git(root, ['tag', '-a', r.version, r.sha, '-m', msg]);
        stdout.write(`手元に注釈つきの tag ${r.version} を打った\n`);
        git(root, ['push', '-q', o.remote, `refs/tags/${r.version}`]);
        stdout.write(`${o.remote} へ ${r.version} を push した\n`);
        const t = remoteTagTarget(root, o.remote, r.version);
        if (!t) throw new Error(`push の後に ${o.remote} に ${r.version} が見えない`);
        if (!t.annotated) throw new Error(`${o.remote} の ${r.version} が注釈つきでない`);
        if (t.commit !== r.sha) throw new Error(`${o.remote} の ${r.version} が指す commit (${t.commit}) が merge commit (${r.sha}) と違う`);
        stdout.write(`確かめた: ${o.remote} の ${r.version}^{} = ${r.sha}\n`);
    } catch (e) {
        stderr.write(`tag-release: ${String(e.message || e).split('\n')[0]}\n`);
        stderr.write(`tag-release: 途中で落ちた。続きは手で:\n${lines.map((l) => `  ${l}`).join('\n')}\n`);
        return 4;
    }
    if (o.release) {
        const dir = mkdtempSync(join(tmpdir(), 'tag-release-'));
        try {
            const notes = join(dir, 'notes.md');
            writeFileSync(notes, String(pr.body || r.version));
            execFileSync(o.gh, ['release', 'create', r.version, '--title', r.version, '--notes-file', notes], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
            stdout.write(`Release ${r.version} を作った\n`);
        } catch (e) {
            stderr.write(`tag-release: Release を作れない (tag は打ってある): ${String(e.message || e).split('\n')[0]}\n`);
            stderr.write(`tag-release: 続きは手で: ${o.gh} release create ${r.version} --title ${r.version} --notes-file <PR の本文>\n`);
            return 4;
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    process.exit(main(process.argv.slice(2)));
}
