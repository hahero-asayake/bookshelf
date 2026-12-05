#!/usr/bin/env node
// リリースの PR の版の名前を出す台本 (イシュー#875・ADR-013 案A)。gh は呼ばない (PR を作る命令は docs/ops/release-version.md)。
//
//   node scripts/release/next-version.mjs [--base <ref>] [--head <ref>] [--remote <名前>]
//        [--version vX.Y.Z --reason "<理由>"] [--date YYYY-MM-DD] [--write] [--json]
//
// 1. 前の版 = base (既定 origin/main) から辿れる一番新しい v* tag (軽い tag も読む)。無ければ止まる (exit 2)。
// 2. base..head (既定 HEAD) の commit (merge を除く) の題の頭・Issue: #N・変えたファイルを読む。
// 3. feat の commit が外から見える所 (site-files.json の include か cf-worker/ のテストでない物) を変えていれば中を上げる。
//    無ければ右を上げる (feat でも台本・テスト・docs だけなら右)。
// 4. 「!」か BREAKING CHANGE: があれば止まる (exit 3)。左を上げるかは②・ハヘロに確かめる。
// 5. --version で人が上書きできる。--reason が要る。本文に「台本の値 → 人の値 (理由)」を残す。
// 6. 検査：形・前の版より大きい・同じ名前の tag が remote に無い。落ちたら exit 1。
// 7. 題「v1.1.0 リリース（YYYY-MM-DD）」と本文の頭・commit の表を出す。--write で index.html の data-app-release を書き換える。
//
// 終わりの値：0 出せた／1 検査や引数の誤り／2 前の版の tag が無い／3 左を上げる変更が在る

import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    bumpVersion, commitsBetween, compareVersions, isBreaking, isUserVisiblePath, isVersion, issuesOf,
    loadSiteFilesFor, parseSubject, previousVersion, remoteTagExists, repoRoot, todayJst, writeAppRelease,
} from './lib.mjs';

function parseArgs(argv) {
    const o = { base: 'origin/main', head: 'HEAD', remote: 'origin', version: null, reason: null, date: null, write: false, json: false };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const val = () => {
            const v = argv[++i];
            if (v === undefined || v.startsWith('--')) throw new Error(`${a} に値が要る`);
            return v;
        };
        if (a === '--base') o.base = val();
        else if (a === '--head') o.head = val();
        else if (a === '--remote') o.remote = val();
        else if (a === '--version') o.version = val();
        else if (a === '--reason') o.reason = val();
        else if (a === '--date') o.date = val();
        else if (a === '--write') o.write = true;
        else if (a === '--json') o.json = true;
        else throw new Error(`知らない引数: ${a}`);
    }
    if (o.date && !/^\d{4}-\d{2}-\d{2}$/.test(o.date)) throw new Error(`--date の形は YYYY-MM-DD: ${o.date}`);
    if (o.version && !o.reason) throw new Error('--version で上書きする時は --reason "<理由>" が要る');
    if (o.reason && !o.version) throw new Error('--reason は --version と一緒に使う');
    return o;
}

function label(c) {
    return c.issues.length ? c.issues.map((n) => `#${n}`).join('・') : c.sha.slice(0, 7);
}

export function plan(root, o) {
    const prev = previousVersion(root, o.base);
    if (!prev) {
        return { exit: 2, error: `前の版の tag (v*) が ${o.base} から辿れない。v1.0.0 がまだ無い＝リリースの日の前。` };
    }
    const cfg = loadSiteFilesFor(root);
    const commits = commitsBetween(root, o.base, o.head).map((c) => {
        const { type } = parseSubject(c.subject);
        const visibleFiles = c.files.filter((f) => isUserVisiblePath(cfg, f));
        return {
            sha: c.sha, subject: c.subject, type, issues: issuesOf(c.body), files: c.files,
            visible: visibleFiles.length > 0, breaking: isBreaking(c.subject, c.body),
            raisesMinor: type === 'feat' && visibleFiles.length > 0,
        };
    });
    const breaking = commits.filter((c) => c.breaking);
    if (breaking.length) {
        return {
            exit: 3, prev, commits,
            error: `左を上げる変更が在る (${breaking.map(label).join('・')})。左を上げるかは②・ハヘロに確認する。決まったら --version vX.0.0 --reason で上書きする。`,
        };
    }
    if (!commits.length && !o.version) return { exit: 1, prev, commits, error: `${o.base}..${o.head} に commit が無い` };
    const minors = commits.filter((c) => c.raisesMinor);
    const kind = minors.length ? 'minor' : 'patch';
    const computed = bumpVersion(prev, kind);
    const next = o.version || computed;
    const errors = [];
    if (!isVersion(next)) errors.push(`版の形が違う (vX.Y.Z): ${next}`);
    else if (compareVersions(next, prev) <= 0) errors.push(`前の版 ${prev} より大きくない: ${next}`);
    if (isVersion(next)) {
        try {
            if (remoteTagExists(root, o.remote, next)) errors.push(`同じ名前の tag が ${o.remote} に在る: ${next}`);
        } catch (e) {
            errors.push(`${o.remote} の tag を読めない: ${String(e.message || e).split('\n')[0]}`);
        }
    }
    const date = o.date || todayJst();
    const title = `${next} リリース（${date}）`;
    const issueLabels = [...new Set(minors.map(label))];
    const why = kind === 'minor'
        ? `中を上げた：外から見て挙動が変わる物 ${issueLabels.length} 件＝${issueLabels.join('・')}`
        : `右を上げた：外から見て挙動が変わる物は無い・入った commit ${commits.length} 件`;
    let lead = `${prev} → ${next}（${why}）`;
    if (o.version && o.version !== computed) lead += `\n台本の値 ${computed} → 人の値 ${o.version}（${o.reason}）`;
    else if (o.version) lead += `\n人の値 ${o.version} は台本の値と同じ（${o.reason}）`;
    return { exit: errors.length ? 1 : 0, errors, prev, computed, next, kind, override: o.version ? { version: o.version, reason: o.reason } : null, date, title, lead, commits };
}

function table(commits) {
    const rows = ['| commit | 種類 | イシュー | 外から見える | 中を上げる | 題 |', '|---|---|---|---|---|---|'];
    for (const c of commits) {
        const subj = c.subject.replace(/\|/g, '\\|');
        rows.push(`| ${c.sha.slice(0, 7)} | ${c.type || '-'} | ${c.issues.map((n) => `#${n}`).join('・') || '-'} | ${c.visible ? '○' : '-'} | ${c.raisesMinor ? '○' : '-'} | ${subj} |`);
    }
    return rows.join('\n');
}

export function main(argv, { cwd = process.cwd(), stdout = process.stdout, stderr = process.stderr } = {}) {
    let o;
    try {
        o = parseArgs(argv);
    } catch (e) {
        stderr.write(`next-version: ${e.message}\n`);
        return 1;
    }
    const root = repoRoot(cwd);
    const r = plan(root, o);
    if (r.exit === 2 || r.exit === 3 || r.error) {
        if (o.json) stdout.write(JSON.stringify({ ok: false, exit: r.exit, error: r.error, prev: r.prev || null }, null, 2) + '\n');
        stderr.write(`next-version: ${r.error}\n`);
        return r.exit;
    }
    if (r.errors.length) {
        if (o.json) stdout.write(JSON.stringify({ ok: false, exit: 1, errors: r.errors, prev: r.prev, next: r.next }, null, 2) + '\n');
        for (const e of r.errors) stderr.write(`next-version: ${e}\n`);
        return 1;
    }
    if (o.write) {
        const p = join(root, 'index.html');
        try {
            writeFileSync(p, writeAppRelease(readFileSync(p, 'utf8'), r.next));
        } catch (e) {
            stderr.write(`next-version: index.html を書き換えられない: ${e.message}\n`);
            return 1;
        }
    }
    if (o.json) {
        const { exit, errors, ...rest } = r;
        stdout.write(JSON.stringify({ ok: true, ...rest, wrote: o.write }, null, 2) + '\n');
    } else {
        stdout.write(`題: ${r.title}\n\n本文の頭:\n${r.lead}\n\n${table(r.commits)}\n`);
        if (o.write) stdout.write(`\nindex.html の data-app-release を ${r.next} に書き換えた\n`);
    }
    return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    process.exit(main(process.argv.slice(2)));
}
