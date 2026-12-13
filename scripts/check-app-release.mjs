#!/usr/bin/env node
// アプリの版の名前の字 (index.html の data-app-release) と tag の検査 (イシュー#875・npm run lint:app-release)。
// 決まりの正本は docs/ops/release-version.md。
//
//   (a) index.html の data-app-release がちょうど1か所で、字が vX.Y.Z の形
//   (b) v* の tag が1つも無ければ、字は v1.0.0 (リリースの日の版)
//   (c) すべての v* の tag で、その tag の index.html の字＝tag の名前 (軽い tag も読む)
//   (d) 字は一番大きい v* の tag 以上
//
// git の repo の外 (pre-push の一時の写し等) では (a) だけ見て、飛ばした旨を1行出す。
// 環境変数 CI=true の時は飛ばさずに落とす (CI は fetch-depth: 0 で tag まで取る)。
// 使い方: node scripts/check-app-release.mjs [--cwd <dir>]

import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { compareVersions, git, isVersion, readAppRelease, repoRoot } from './release/lib.mjs';

const FIRST = 'v1.0.0';

function arg(name) {
    const i = process.argv.indexOf(`--${name}`);
    return i >= 0 ? process.argv[i + 1] : null;
}

const cwd = resolve(arg('cwd') || process.cwd());
const errors = [];
const fail = (m) => errors.push(m);

let root = null;
try {
    root = repoRoot(cwd);
} catch {
    root = null;
}
const base = root || cwd;

// (a)
let value = null;
try {
    value = readAppRelease(readFileSync(join(base, 'index.html'), 'utf8'));
    if (!isVersion(value)) {
        fail(`(a) index.html の data-app-release の字が vX.Y.Z の形でない: ${value}`);
        value = null;
    }
} catch (e) {
    fail(`(a) ${e.message}`);
}

if (!root) {
    if (process.env.CI === 'true') fail('git の repo の外では tag を読めない (CI では飛ばさない)');
    else console.log('check-app-release: git の repo の外なので (b)〜(d) (tag との照合) を飛ばした');
} else if (value) {
    const tags = git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/tags/v*'])
        .split('\n').map((s) => s.trim()).filter(isVersion);
    if (!tags.length) {
        // (b)
        if (value !== FIRST) fail(`(b) v* の tag がまだ無い (リリースの日の前) のに、字が ${FIRST} でない: ${value}`);
    } else {
        // (c)
        for (const t of tags) {
            let shown = null;
            try {
                shown = readAppRelease(git(root, ['show', `${t}:index.html`]));
            } catch (e) {
                fail(`(c) tag ${t} の index.html の字を読めない: ${String(e.message || e).split('\n')[0]}`);
                continue;
            }
            if (shown !== t) fail(`(c) tag ${t} の index.html の字が tag の名前と違う: ${shown}`);
        }
        // (d)
        const max = [...tags].sort(compareVersions).at(-1);
        if (compareVersions(value, max) < 0) fail(`(d) 字 ${value} が一番大きい tag ${max} より小さい`);
    }
}

if (errors.length) {
    for (const e of errors) console.error(`check-app-release: ${e}`);
    process.exit(1);
}
console.log(`check-app-release: OK (data-app-release=${value})`);
