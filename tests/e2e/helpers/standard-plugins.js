// 標準機能の id の列を js/plugin-loader.js の STANDARD_PLUGIN_IDS から読む (イシュー#830)。
// E2E は Node 側で動くのでクラスを直に import できない＝ソースの配列の字を読む。
// 標準を足す・減らす時は plugin-loader.js の配列だけを変えればよく、spec ごとに id の列を書き直さない。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, '..', '..', '..', 'js', 'plugin-loader.js'), 'utf8');
const m = src.match(/static\s+STANDARD_PLUGIN_IDS\s*=\s*\[([^\]]*)\]/);
if (!m) throw new Error('js/plugin-loader.js に STANDARD_PLUGIN_IDS の配列が見つからない');

/** 配布の並び (plugin-loader.js に書いた順) */
export const STANDARD_IDS = Object.freeze([...m[1].matchAll(/'([^']+)'|"([^"]+)"/g)].map(x => x[1] || x[2]));
if (STANDARD_IDS.length === 0) throw new Error('STANDARD_PLUGIN_IDS が空として読めた');
/** 辞書順 (loadedPluginIds 等と比べる用) */
export const SORTED_STANDARD_IDS = Object.freeze([...STANDARD_IDS].sort());
