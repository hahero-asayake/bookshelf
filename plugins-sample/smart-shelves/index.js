// smart-shelves
//
// 条件で中身が決まる本棚 (自動の本棚) を registerSmartShelf で足す。
// 「お気に入り」＝★5 を付けた本。並びは★を付けた日 (note.ratedAt) の新しい順で、
// その日が無い本は取得日 (book.acquiredTime) の新しい順で後ろに並ぶ。
// 本棚のデータ (bookshelves.json) には書かれない。★を5から外すと本棚から外れる。

const ratedAtOf = (entry) => {
    const t = Date.parse((entry.note && entry.note.ratedAt) || '');
    return Number.isFinite(t) ? t : null;
};
const acquiredOf = (entry) => Number(entry.book && entry.book.acquiredTime) || 0;

export function byRatedAtDesc(a, b) {
    const ra = ratedAtOf(a);
    const rb = ratedAtOf(b);
    if (ra !== null && rb !== null && ra !== rb) return rb - ra;
    if (ra !== null && rb === null) return -1;
    if (ra === null && rb !== null) return 1;
    return acquiredOf(b) - acquiredOf(a);
}

export function isFavorite(book, note) {
    return !!note && Number(note.rating) === 5;
}

export function activate(api) {
    // 自動の本棚の口が無い古い版のアプリでは何もしない
    if (typeof api.registerSmartShelf !== 'function') return;
    api.registerSmartShelf({
        id: 'favorites',
        label: 'お気に入り',
        icon: 'heart',
        description: '★5 を付けた本が自動で入ります。',
        emptyText: '本に★5 を付けると、ここに自動で入ります。',
        match: isFavorite,
        sort: byRatedAtDesc
    });
}
