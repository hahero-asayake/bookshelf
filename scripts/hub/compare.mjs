// 本番で動いているハブ (cf-worker) の中身が、ref の cf-worker から作った物と同じかを確かめる (読むだけ・イシュー#864)。
// 型: Cloudflare API GET …/workers/scripts/<name>/content/v2 (multipart) の1番目の part と、
//     ref の cf-worker を git archive で取り出して `wrangler deploy --dry-run --outdir` した出力を sha256 で比べる。
// 使い方: node scripts/hub/compare.mjs --target hub|cdn|all [--ref <ref (既定 origin/main)>] [--out <作業のフォルダ>]
// 全部一致で exit 0・不一致が在れば 1・引数や読み取りの失敗は 2。--out が無ければ環境変数 BOOKSHELF_VERIFY_OUT。
// トークンは環境変数 CLOUDFLARE_API_TOKEN から読み、出力・記録しない。
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { outPath } from '../verify/_env.mjs';
import { targetsOf, parseArgs, defaultIo, extractRef, compareOne, git } from './lib.mjs';

export async function runCompare(argv, io = defaultIo()) {
    const log = io.log;
    let args, targets, out;
    try {
        args = parseArgs(argv);
        targets = targetsOf(args.target);
        out = outPath(args.out, io.env);
    } catch (e) { log(e.message); return 2; }
    const ref = args.ref || 'origin/main';
    mkdirSync(out, { recursive: true });
    const commit = git(io, ['rev-parse', ref]).stdout?.trim();
    if (!commit) { log(`ref を解けない: ${ref}`); return 2; }
    let cfDir;
    try { cfDir = extractRef(io, ref, join(out, 'ref-src')); } catch (e) { log(e.message); return 2; }
    log(`ref=${ref} (${commit.slice(0, 7)})`);
    let allSame = true;
    for (const t of targets) {
        let c;
        try { c = await compareOne(io, cfDir, t, out); } catch (e) { log(`${t}: ${e.message}`); return 2; }
        allSame &&= c.same;
        log(`${t}: 本番 ${c.prod.bytes}B sha256=${c.prod.sha256} / ${ref} ${c.local.bytes}B sha256=${c.local.sha256} → ${c.same ? '一致' : `不一致 (差 ${c.diffLines} 行・差分は ${join(out, `diff-${t}.diff`)})`}`);
    }
    return allSame ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
    process.exit(await runCompare(process.argv.slice(2)));
}
