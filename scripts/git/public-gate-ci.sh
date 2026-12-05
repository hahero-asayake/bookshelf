#!/bin/sh
# 公開の門 (イシュー#845) を CI で流す。.github/workflows/public-gate.yml・public-gate-push.yml から呼ぶ。
#
#   sh scripts/git/public-gate-ci.sh <base> <head> [tree]
#
# base が空・zero・手元に無い時は、本体が origin/main との分かれ目から先を見る。
# 3つ目に tree を渡すと、head の木の全体も見る (main・dev への push)。
# 出力 (一致した字は出さない) を GITHUB_STEP_SUMMARY に写し、止める側の当たりは ::warning:: で注記する。
# 終了コード：本体が 10 (mode=block で当たり) か、mode=block の時に本体が落ちた時だけ非0。
# mode=warn (既定) の間は、本体が落ちても注記を出して緑で終わる。
# 強める切り替え：リポジトリの変数 PUBLIC_GATE_MODE=block (workflow が BOOKSHELF_PUBLIC_GATE に渡す)。

zero="0000000000000000000000000000000000000000"
base="${1:-}"
head="$2"
out=$(mktemp)
rc_all=0

mode=warn
if [ "${BOOKSHELF_PUBLIC_GATE:-}" = "block" ] || grep -q "^export const MODE = 'block'" scripts/git/public-gate.rules.mjs; then
  mode=block
fi

if [ -z "$base" ] || ! git cat-file -e "${base}^{commit}" 2>/dev/null; then
  base="$zero"
fi

run() {
  label="$1"; shift
  node scripts/git/public-gate.mjs "$@" >"$out" 2>&1
  rc=$?
  cat "$out"
  n_block=$(grep -c '^public-gate: \[止める\]' "$out")
  {
    echo "### public-gate: $label"
    echo
    echo '```'
    cat "$out"
    echo '```'
    echo
  } >>"${GITHUB_STEP_SUMMARY:-/dev/null}"
  if [ "$rc" = 10 ]; then
    echo "::error title=public-gate::$label: 止める側の型に当たった ($n_block 件)。要約の場所を直す。"
    rc_all=1
  elif [ "$rc" != 0 ]; then
    if [ "$mode" = block ]; then
      echo "::error title=public-gate::$label: 門の台本が落ちた (終了コード $rc)。"
      rc_all=1
    else
      echo "::warning title=public-gate::$label: 門の台本が落ちた (終了コード $rc)。警告だけ (mode=warn) なので通す。"
    fi
  elif [ "$n_block" -gt 0 ]; then
    echo "::warning title=public-gate::$label: 止める側の型に $n_block 件当たった。警告だけ (mode=warn) なので通す。"
  fi
}

run "増えた分 ${base}..${head}" --range "${base}..${head}"
if [ "${3:-}" = "tree" ]; then
  run "木の全体 ${head}" --tree "$head"
fi
rm -f "$out"
exit "$rc_all"
