// ハブ (cf-worker) を本番へ出す台本 (イシュー#864)。本番を変えるのはこの1本だけ。
// 使い方:
//   node scripts/hub/deploy.mjs --target hub|cdn|all --issue <番号 (Actions からは release)> --d1-applied <本番の D1 に当て済みの最後の migrations のファイル名>
//        [--note <一言>] [--execute] [--out <記録のフォルダ>] [--expect-hub <版ID>] [--expect-cdn <版ID>]
// --execute が無ければ空回し (検査と照合まで・本番は読むだけ)。--out が無ければ環境変数 BOOKSHELF_VERIFY_OUT。
// 検査 (1つでも違えば exit 2 で出さない):
//   ① git fetch origin main が成功 ② HEAD が fetch 後の origin/main と同じ commit (祖先では通さない)
//   ③ 作業ツリーが clean (未追跡も含む)・cf-worker/ に無視されたファイルも無い
//   ④ --d1-applied が cf-worker/migrations の辞書順で最後のファイル名と同じ (台本は D1 に触らない。出す人が申告する)
//   ⑤ 今動いている版を読む (--expect-* が在れば一致を見る) ⑥ 本番の中身と HEAD の dry-run が同じ Worker は出さない
// Message は「[<版の名前> ]#<issue> <HEAD の7桁> <note>」。版の名前は HEAD に origin と同じ v左.中.右 の tag が在る時だけ (イシュー#881・無ければ今の形)。--tag は HEAD の7桁のまま。
// 出した後: 新しい版と Message を読み、本番の中身と HEAD の dry-run の sha256 を比べる (30秒おき・2分まで)。
//   一致しなければ exit 1 と戻す命令を出す (自動では戻さない)。続けて確かめ (PROBES)。
// トークンは環境変数 CLOUDFLARE_API_TOKEN から読み、出力・記録しない。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { outPath } from '../verify/_env.mjs';
import {
    TARGETS, targetsOf, parseArgs, defaultIo, gitState, gitProblems, lastMigration, buildMessage, versionTagAt,
    readDeployments, compareOne, fetchProdModule, bundle, sha256, wrangler, accountIdOf, probe
} from './lib.mjs';

export async function runDeploy(argv, io = defaultIo()) {
    const log = io.log;
    let args;
    try {
        args = parseArgs(argv, ['execute']);
    } catch (e) { log(e.message); return 2; }
    let targets;
    try { targets = targetsOf(args.target); } catch (e) { log(e.message); return 2; }
    if (!/^(\d+|release)$/.test(args.issue || '')) { log('--issue <イシュー番号> (Actions からは release) が要る'); return 2; }
    if (!args['d1-applied']) { log('--d1-applied <本番の D1 に当て済みの最後の migrations のファイル名> が要る'); return 2; }
    let out;
    try { out = outPath(args.out, io.env); } catch (e) { log(e.message); return 2; }
    mkdirSync(out, { recursive: true });
    const cfDir = join(io.repo, 'cf-worker');
    const execute = !!args.execute;
    const record = { mode: execute ? 'execute' : 'dry', issue: args.issue, targets: {}, checks: [] };
    const save = () => writeFileSync(join(out, `hub-deploy-${Date.now()}.json`), JSON.stringify(record, null, 2));
    const stop = (msg, code = 2) => { log(msg); record.stopped = msg; save(); return code; };

    // ①②③ git
    const st = gitState(io);
    const gp = gitProblems(st);
    record.head = st.head || null;
    record.originMain = st.main || null;
    if (gp.length) return stop(`出さない (git の検査):\n- ${gp.join('\n- ')}`);
    record.checks.push('git: HEAD=origin/main・clean');
    log(`HEAD=${st.head.slice(0, 7)} = origin/main・作業ツリー clean`);

    // ④ D1
    const last = lastMigration(cfDir);
    if (args['d1-applied'] !== last) {
        return stop(`出さない (D1): --d1-applied=${args['d1-applied']} が migrations の最後 (${last}) と違う。本番の D1 に当ててから、当てた最後のファイル名を渡す`);
    }
    record.checks.push(`d1: ${last} まで当て済み (申告)`);

    // 版の名前 (HEAD に origin と同じ版の tag が在る時だけ Message の頭に付ける・無くても止めない)
    const ver = versionTagAt(io, st.head);
    record.version = ver.version;
    log(ver.version ? `版の名前: ${ver.version} (HEAD の tag・origin と同じ commit)` : `版の名前: 無し (${ver.why})＝Message は今の形`);

    const message = buildMessage(args.issue, st.head, args.note, ver.version);
    record.message = message;
    const tag = st.head.slice(0, 7);

    for (const t of targets) {
        const r = { script: TARGETS[t].script };
        record.targets[t] = r;
        try {
            // ⑤ 今動いている版
            const dep = readDeployments(io, cfDir, t);
            r.before = { version: dep.current, previous: dep.previous };
            log(`${t}: 今動いている版 ${dep.current} (直前 ${dep.previous})`);
            const expect = args[`expect-${t}`];
            if (expect && expect !== dep.current) return stop(`出さない (${t}): 今動いている版 ${dep.current} が --expect-${t} ${expect} と違う`);
            // ⑥ 本番と HEAD の比べ
            const cmp = await compareOne(io, cfDir, t, join(out, 'work'));
            r.beforeCompare = cmp;
            log(`${t}: 本番 ${cmp.prod.bytes}B ${cmp.prod.sha256.slice(0, 12)} / HEAD ${cmp.local.bytes}B ${cmp.local.sha256.slice(0, 12)} → ${cmp.same ? '一致 (出す物が無い)' : `違う (差 ${cmp.diffLines} 行)`}`);
            if (cmp.same) { r.result = 'skip-same'; continue; }
            if (!execute) { r.result = 'dry'; continue; }

            // 出す
            const d = wrangler(io, ['deploy', '-c', TARGETS[t].toml, '--message', message, '--tag', tag], cfDir, { account: accountIdOf(cfDir, TARGETS[t].toml) });
            if (d.status !== 0) {
                r.result = 'deploy-failed';
                return stop(`${t}: wrangler deploy が失敗 (exit ${d.status})。${t === 'hub' && targets.includes('cdn') ? 'cdn へは進まない' : ''}`, 1);
            }
            const after = readDeployments(io, cfDir, t);
            r.after = { version: after.current, message: after.currentMessage };
            log(`${t}: 新しい版 ${after.current} Message=${after.currentMessage}`);
            // 出した後の照合 (30秒おき・2分まで)
            const want = sha256(bundle(io, cfDir, t, join(out, 'work', `dry-${t}-after`)));
            let got = null;
            for (let i = 0; i < 5; i++) {
                if (i) await io.sleep(30000);
                got = await fetchProdModule(io, cfDir, t);
                if (sha256(got) === want) break;
            }
            r.afterCompare = { prodSha256: got ? sha256(got) : null, prodBytes: got ? got.length : null, localSha256: want, same: !!got && sha256(got) === want };
            if (!r.afterCompare.same) {
                r.result = 'mismatch-after';
                return stop(`${t}: 出した後の本番の中身が HEAD と一致しない。戻すなら:\n  node scripts/hub/rollback.mjs --target ${t} (直前の版 ${dep.current})\n  または wrangler rollback ${dep.current} -c ${TARGETS[t].toml} -m "<理由>"`, 1);
            }
            r.probes = await probe(io, t);
            for (const p of r.probes) log(`  確かめ ${p.name}: ${p.status} (期待 ${p.expect}) ${p.ok ? 'OK' : 'NG'}`);
            if (r.probes.some((p) => !p.ok)) { r.result = 'probe-failed'; return stop(`${t}: 確かめに NG が在る。直前の版は ${dep.current}`, 1); }
            r.result = 'deployed';
        } catch (e) {
            r.result = 'error';
            return stop(`${t}: ${e.message}`, 1);
        }
    }
    save();
    log(`記録: ${out}`);
    return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
    process.exit(await runDeploy(process.argv.slice(2)));
}
