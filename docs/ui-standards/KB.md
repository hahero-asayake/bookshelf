# KB キーとフォーカス

> 入口は [docs/ui-standards.md](../ui-standards.md)。「元」は旧い ID（[map.tsv](map.tsv)・経緯は [history.md](history.md)）。

（原則：その環境の標準の操作が、どの画面でも同じに効く。優先の順の「操作感」と「慣れ」から出る）【出る原則：PR-01・PR-04・PR-07】

## KB-01 変換中のキーは操作にしない
- 決まり：日本語の変換中は、Enter・矢印・Esc を押しても、保存・選択・閉じる動きをしない。
- 強さ：必須
- 理由：変換を確定しただけで、保存や選択が動いてしまうのを防ぐ。
- 出どころ：不具合の再発防止（#1041）。
- 確かめ方：機械＝lint:ime・tests/e2e/ime-enter-1041.spec.js（キーを受ける所の全部までかは未確認）／AI が見る＝入力欄でキーを受ける所を足した時、変換中は何もしない分岐が在るか／ハヘロが見る＝無し
- 使わない時：無し
- 見直す時：変換中のキーで操作が動いた報告が出た時。
- 元：U056a

## KB-02 開いた面にフォーカスを入れる
- 決まり：モーダルや横に並ぶ物を開いたら、フォーカスをその面の中（決めた所か、最初の操作）へ入れる。
- 強さ：目安
- 理由：キーで開いた人が、開いた面をすぐ操作できる。
- 出どころ：元の根拠＝行に無い（クロコが作った）／作り直しで付けた理由＝外の一次（W3C APG Dialog (Modal) Pattern "When a dialog opens, focus moves to an element inside the dialog." https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/ 確かめた日 2026-12-30）。
- 確かめ方：機械＝keyboard-only-paths.spec.js（どの面までかは未確認）／AI が見る＝面を開いた直後に、フォーカスの在る要素が面の中に在るか／ハヘロが見る＝無し
- 使わない時：幅の狭い画面で、入れるとキーボードが急に出る時（読書ノートの本文など）。
- 見直す時：APG の版が変わった時。
- 元：U058

## KB-03 閉じた後・消えた後のフォーカス
- 決まり：面を閉じたら、開いた元へフォーカスを戻す。押した物が消えた時・描き直した時は、同じ場所に出た物（「編集」を押した後の「完了」など）か、同じ項目へ移し、フォーカスを見失わせない。別の面が上に開いている時は、その面からフォーカスを動かさない。
- 強さ：目安
- 理由：キーで使う人が、今どこに居るかを探し直さずに済む。
- 出どころ：元の根拠＝行に無い／作り直しで付けた理由＝外の一次（W3C APG "When a dialog closes, focus returns to the element that invoked the dialog" https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/ ／"there is always a component within the user interface that is active" https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/ 確かめた日 2026-12-30）。
- 確かめ方：機械＝keyboard-only-paths.spec.js（閉じた後だけ）／AI が見る＝閉じた後・消した後・並べ替えた後に、フォーカスが body に落ちていないか／ハヘロが見る＝無し
- 使わない時：開いた元がもう無い時は、次に操作する所へ移す。
- 見直す時：APG の版が変わった時。
- 元：U059 U064 U065 U072

## KB-04 背後を止める面のTab
- 決まり：ボタンのそばに出る小さな面のうち、開いている間は後ろを操作できない物（「ウィジェットを追加」など）では、Tab と Shift+Tab のフォーカスが面の外へ出ない。モーダルは NV-05 に従う。
- 強さ：目安
- 理由：見えていない背後の物へ、キーで迷い込まない。
- 出どころ：元の根拠＝行に無い／作り直しで付けた理由＝外の一次（W3C APG Dialog (Modal) Pattern "If focus is on the last tabbable element inside the dialog, moves focus to the first tabbable element" https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/ 確かめた日 2026-12-30）。
- 確かめ方：機械＝無し／AI が見る＝面の最後の操作で Tab を押し、フォーカスが面の中に残るか／ハヘロが見る＝無し
- 使わない時：背後を止めない面（メニュー・横に並ぶ物）。面の端で、どの操作にも居ない所に1回止まるのはよい（後ろの操作には入らない）。
- 見直す時：APG の版が変わった時／大きい窓の Tab の動きとそろえると決めた時。
- 元：U063

## KB-05 メニューのキー
- 決まり：ボタンから開くメニューは、↓↑で項目を移る。Esc と Tab で閉じ、開いたボタンへフォーカスを戻す。
- 強さ：目安
- 理由：ほかのアプリのメニューと同じキーで使える。
- 出どころ：外の一次（W3C APG Menu and Menubar Pattern "Escape : Close the menu that contains focus and return focus to the element or context" https://www.w3.org/WAI/ARIA/apg/patterns/menubar/ 確かめた日 2026-12-30）。Tab で閉じる動きは元の行の決めで、APG の原文では確かめていない。
- 確かめ方：機械＝無し（E2E が在ると旧い標準の行に在るが、名前は未確認）／AI が見る＝メニューを開き、↓↑・Esc・Tab の後のフォーカスの在りかを見る／ハヘロが見る＝無し
- 使わない時：無し
- 見直す時：APG の版が変わった時。
- 元：U062

## KB-06 キーでも押せる・一覧のキー
- 決まり：クリックで動く物は、キー（Enter か Space）でも押せる。項目が並ぶ一覧は Tab で1回だけ止まり、中は矢印で動く。
- 強さ：必須（キーでも押せる事）。一覧の Tab と矢印の動きは目安
- 理由：マウスを使わない人も、同じ操作ができる。
- 出どころ：外の一次（WCAG 2.2〔2024-12-12〕2.1.1・A "All functionality of the content is operable through a keyboard interface" https://www.w3.org/TR/WCAG22/ ／W3C APG "the tab sequence should include only one focusable element of a composite UI component." https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/ 確かめた日 2026-12-30）。2.1.1 は作り直しで付けた理由。
- 確かめ方：機械＝tests/e2e/book-list-keys.spec.js・keyboard-only-paths.spec.js（本の一覧と主な道）／AI が見る＝クリックで動く物に、キーの口と Tab の止まりが在るか。Home・End の行き先は、今の動きを見てから書く／ハヘロが見る＝無し
- 使わない時：指の道すじが入力になる操作（2.1.1 の例外）。ドラッグでの並べ替えは「精査で決め直す物」に在る。
- 見直す時：WCAG か APG の版が変わった時／並べ替えのキーの道を決めた時。
- 元：U069 U070 U071

## KB-07 確認の箱のEnter
- 決まり：確認の箱で Enter を押した時は、フォーカスの在るボタンの返事になる。消す・捨てる確認は［キャンセル］から始め、開いてそのままの Enter では進めない。押したままの Enter と、変換の確定の Enter は返事にしない。
- 強さ：必須
- 理由：意図しない Enter で、取り消せない操作が進むのを防ぐ。
- 出どころ：不具合の再発防止（#1036・#1103）。
- 確かめ方：機械＝tests/e2e/confirm-enter-1036.spec.js・tests/e2e/fix-five-1103.spec.js／AI が見る＝確認の箱を開いてすぐ Enter を押し、フォーカスの在るボタンの返事になるか／ハヘロが見る＝無し
- 使わない時：無し
- 見直す時：確認の箱の形を変えた時。
- 元：U067a U067b

## KB-08 1つのキーに意味は1つ
- 決まり：同じ画面で、1つのキーに2つの意味を持たせない。⌘K（Ctrl+K）は、どの画面でも検索を開く。
- 強さ：必須
- 理由：1回押して2つの事が動くと、何が起きたか分からなくなる。
- 出どころ：不具合の再発防止（ADR-219・#878。読書ノートで ⌘K を押すと、リンクと検索が両方動いた）。
- 確かめ方：機械＝tests/unit/shortcut-defs.test.js（同じ画面で同じキーに意味が2つ無いかを突き合わせる、と行に在る。中身は未確認）／AI が見る＝キーを足す時、同じ画面に同じキーが無いか／ハヘロが見る＝無し
- 使わない時：無し
- 見直す時：キーの割り当てを足す・変える時。
- 元：U068b

## KB-10 Tab を字に使う入力欄から、キーで出られる
- 決まり：Tab を字下げなどに使う入力欄では、キーだけで欄の外へ出る道を残し、その出方を画面に書く。
- 強さ：必須
- 理由：キーだけで使う人を、入力欄に閉じ込めない。
- 出どころ：元の根拠＝ADR-224（読書ノートの Tab の字下げを変えると、書く時の操作が変わる）／作り直しで付けた理由＝外の一次（WCAG 2.2〔2024-12-12〕2.1.2・A "the user is advised of the method for moving focus away" https://www.w3.org/TR/WCAG22/ 確かめた日 2026-12-30）。
- 確かめ方：機械＝無し／AI が見る＝Tab が字に使われる欄で、キーだけで外へ出られるか。出方が画面に書いてあるか（今の画面は未確認）／ハヘロが見る＝無し
- 使わない時：Tab で次の欄へ動く、普通の入力欄。読書ノートの形（Tab は字下げ・Esc で保存して閉じる・テンプレートは ⌘K からも入れる）は、画面の仕様として 04 に書く。
- 見直す時：読書ノートのエディタを替えた時／WCAG の版が変わった時。
- 元：U066a U066b
