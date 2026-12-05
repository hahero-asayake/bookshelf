// ハブ (cf-worker) を「直前に本番だった版」へ戻す台本 (イシュー#864・2026-12-06 ハヘロ決裁 問2＝A)。
// 戻し先は deployments list の末尾から2番目に固定し、版 ID を引数で受けない (ほかの版へは戻せない)。
// 使い方: node scripts/hub/rollback.mjs --target hub|cdn --reason <一言> [--execute] [--out <記録のフォルダ>]
// --execute が無ければ空回し (戻し先を表示するだけ・本番は読むだけ)。--out が無ければ環境変数 BOOKSHELF_VERIFY_OUT。
// 100% でない版が在る時 (段階の配信中) は戻さない。戻した後、今動いている版＝戻し先を確かめ、deploy.mjs と同じ確かめを流す。
// 戻したらすぐ報告する (決裁の条件)。トークンは環境変数 CLOUDFLARE_API_TOKEN から読み、出力・記録しない。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { outPath } from '../verify/_env.mjs';
import { TARGETS, parseArgs, defaultIo, readDeployments, wrangler, accountIdOf, probe } from './lib.mjs';

export async function runRollback(argv, io = defaultIo()) {
    const log = io.log;
    let args, out;
    try {
        args = parseArgs(argv, ['execute']);
        out = outPath(args.out, io.env);
    } catch (e) { log(e.message); return 2; }
    const unknown = Object.keys(args).filter((k) => !['target', 'reason', 'execute', 'out'].includes(k));
    if (unknown.length) { log(`受けない引数: ${unknown.map((k) => '--' + k).join(' ')} (戻し先は直前の版に固定)`); return 2; }
    const t = args.target;
    if (!TARGETS[t]) { log('--target は hub・cdn のどちらか (all は無い。1つずつ戻す)'); return 2; }
    if (!args.reason) { log('--reason <一言> が要る'); return 2; }
    mkdirSync(out, { recursive: true });
    const cfDir = join(io.repo, 'cf-worker');
    const { toml } = TARGETS[t];
    const record = { mode: args.execute ? 'execute' : 'dry', target: t, script: TARGETS[t].script, reason: args.reason };
    const save = () => writeFileSync(join(out, `hub-rollback-${t}-${Date.now()}.json`), JSON.stringify(record, null, 2));
    const stop = (msg, code) => { log(msg); record.stopped = msg; save(); return code; };

    let dep;
    try { dep = readDeployments(io, cfDir, t); } catch (e) { return stop(`戻さない (${t}): ${e.message}`, 2); }
    record.before = { version: dep.current, previous: dep.previous };
    if (!dep.previous) return stop(`戻さない (${t}): 直前の版が無い`, 2);
    log(`${t}: 今動いている版 ${dep.current} → 戻し先 (直前に本番だった版) ${dep.previous}`);
    if (!args.execute) { record.result = 'dry'; save(); return 0; }

    const r = wrangler(io, ['rollback', dep.previous, '-c', toml, '-m', args.reason, '-y'], cfDir, { account: accountIdOf(cfDir, toml) });
    if (r.status !== 0) { record.result = 'rollback-failed'; return stop(`${t}: wrangler rollback が失敗 (exit ${r.status})`, 1); }
    let after;
    try { after = readDeployments(io, cfDir, t); } catch (e) { record.result = 'error'; return stop(`${t}: 戻した後に版を読めない: ${e.message}`, 1); }
    record.after = { version: after.current };
    if (after.current !== dep.previous) { record.result = 'mismatch-after'; return stop(`${t}: 戻した後の版 ${after.current} が戻し先 ${dep.previous} と違う`, 1); }
    record.probes = await probe(io, t);
    for (const p of record.probes) log(`  確かめ ${p.name}: ${p.status} (期待 ${p.expect}) ${p.ok ? 'OK' : 'NG'}`);
    record.result = record.probes.every((p) => p.ok) ? 'rolled-back' : 'probe-failed';
    save();
    log(`${t}: ${dep.previous} へ戻した (${record.result})。すぐ報告する`);
    return record.result === 'rolled-back' ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
    process.exit(await runRollback(process.argv.slice(2)));
}
