// scripts/verify の道具が使う、機械ごとに違う値の受け取り口 (イシュー#852)。
// 公開リポジトリなので、機械の絶対パス・鍵の値と置き場をファイルに書かない。
// 値は環境変数か引数で渡し、無ければ変数名つきの文で止める。
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';

// 環境変数を読む。無ければ変数名と説明を入れた文で例外を投げる。
export function need(name, desc, env = process.env) {
    const v = env[name];
    if (v === undefined || v === '') {
        throw new Error(`環境変数 ${name} が未設定です (${desc})`);
    }
    return v;
}

// 動かしている node とその置き場。
export const NODE = process.execPath;
export const NODE_BIN = dirname(process.execPath);

// wrangler の入口。WRANGLER_JS が在ればそれ、無ければ動かしている node の置き場から相対
// (npm i -g wrangler で入る場所)。
export function wranglerJs(env = process.env, execPath = process.execPath) {
    if (env.WRANGLER_JS) return env.WRANGLER_JS;
    return join(dirname(execPath), '../lib/node_modules/wrangler/bin/wrangler.js');
}

// Cloudflare の API トークン (値は出力・記録しない)。
export const cfToken = (env = process.env) =>
    need('CLOUDFLARE_API_TOKEN', 'Cloudflare の API トークン。値は出力しない', env).trim();

// 見張り (canary) の設定 JSON (apiBase・hubKey)。
export function readCanary(env = process.env) {
    const file = need('BOOKSHELF_CANARY_FILE', '見張りの設定 JSON (apiBase・hubKey) の置き場', env);
    return JSON.parse(readFileSync(file, 'utf8'));
}

// 引数、無ければ BOOKSHELF_VERIFY_OUT。どちらも無ければ止める。
export const outPath = (arg, env = process.env) =>
    arg || need('BOOKSHELF_VERIFY_OUT', '結果の書き出し先。引数でも渡せる', env);

// 置き場を環境変数で受けたモジュールを読む。
export async function importFromEnv(name, desc, env = process.env) {
    return import(pathToFileURL(need(name, desc, env)).href);
}
