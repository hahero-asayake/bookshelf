// 実行: node scripts/verify/check-bookmarklet-syntax.mjs
// js/screens/import.js 内 _buildKindleBookmarkletCode と _buildKindleHighlightsBookmarkletCode (イシュー#934) の
// 生成コードを構文検証する (#543 で bookshelf.js から import.js へ移った)。URLを扱わない純粋Node処理＝BOOKSHELF_VERIFY_DATA_DIR等の対象外。
import fs from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveRepoRoot, resolveShotDir } from './verify-common.mjs';

const src = fs.readFileSync(resolve(resolveRepoRoot(), 'js/screens/import.js'), 'utf-8');
await import(pathToFileURL(resolve(resolveRepoRoot(), 'js/kindle-notebook-scraper.js')).href);

function extractMethodBody(name) {
  const idx = src.indexOf('\n    ' + name + '() {');
  if (idx < 0) throw new Error('not found: ' + name);
  const braceStart = src.indexOf('{', idx);
  let depth = 0, i = braceStart;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(braceStart + 1, i);
}

const obj = {};
obj._buildKindleBookmarkletPanelCode = new Function(extractMethodBody('_buildKindleBookmarkletPanelCode'));
let failed = false;
for (const name of ['_buildKindleBookmarkletCode', '_buildKindleHighlightsBookmarkletCode']) {
  const result = new Function(extractMethodBody(name)).call(obj);
  const decoded = decodeURIComponent(result.replace(/^javascript:/, ''));
  console.log(name, 'LENGTH:', decoded.length);
  try {
    new Function(decoded);
    console.log(name, 'SYNTAX OK');
  } catch (e) {
    failed = true;
    console.log(name, 'SYNTAX ERROR:', e.message);
  }
  const outPath = resolve(resolveShotDir(), name.replace(/^_build/, '').replace(/Code$/, '') + '-decoded.js');
  fs.writeFileSync(outPath, decoded);
  console.log('== 出力:', outPath);
}
if (failed) process.exitCode = 1;
