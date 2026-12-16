// イシュー#951: プラグインの札の推定 (getPluginContributions) は injectCSS を「見た目」(theme) に数えない。
// injectCSS は自分の部品に当てる物 (docs/plugin-dev.md)。見た目を変えるプラグインは manifest の categories に theme を書く。
import { describe, it, expect } from 'vitest';

await import('../../js/plugin-api.js');
const BookshelfPluginAPI = window.BookshelfPluginAPI;

function makeApi() {
    return new BookshelfPluginAPI({ books: [], userData: { settings: {}, notes: {} } });
}

describe('getPluginContributions と injectCSS', () => {
    it('injectCSS だけでは theme を返さない', () => {
        const api = makeApi();
        api.forPlugin('style-only').injectCSS('p', '.style-only{color:red}');
        expect(api.getPluginContributions('style-only')).not.toContain('theme');
        expect(api.getPluginContributions('style-only')).toEqual([]);
    });
    it('injectCSS＋registerSettings は settings だけ', () => {
        const api = makeApi();
        const p = api.forPlugin('style-probe');
        p.injectCSS('p', '.style-probe{color:red}');
        p.registerSettings((host) => { host.textContent = 'x'; });
        expect(api.getPluginContributions('style-probe')).toEqual(['settings']);
    });
});
