// イシュー#1062: .stylelintrc.json の selector-disallowed-list が、html・body・:root に掛かる :has だけを落とす事を、stylelint に css を通して見る。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import stylelint from 'stylelint';

const config = JSON.parse(readFileSync(resolve(process.cwd(), '.stylelintrc.json'), 'utf-8'));
const hits = async (selector) => {
    const { results } = await stylelint.lint({ code: `${selector} { display: none; }\n`, config });
    return results[0].warnings.filter((w) => w.rule === 'selector-disallowed-list');
};

describe('html・body・:root に掛かる :has を落とす', () => {
    it.each([
        'html:not(.bs-likely-has-data) body.app-view-main:has(#dashboard-welcome) #app-status-bar', // 遅くなった元の行
        'body:has(.x)',
        'html:has(.x) .y',
        ':root:has(.x)',
        'body#a[data-b="1"]:not(.c, .d):has(.x)',
        '.y, body.z:has(.x)',
        'html>body:has(.x)',
        '.y:is(body:has(.x)) .z',
    ])('落とす: %s', async (selector) => {
        const w = await hits(selector);
        expect(w).toHaveLength(1);
        expect(w[0].text).toContain('印の class');
    });

    it.each([
        '.sidebar-nav > .sidebar-section:has(#sidebar-bookshelf-tree)',
        '.modal-content:has(.modal-header) .modal-body',
        'body.app-view-main .bd-chip > span:has(> .shelf-path)',
        'body .x:has(.y)',
        '.tbody:has(.x)',
        '.card-body:has(.x)',
        'body.app-view-main.has-dash-welcome #app-status-bar',
    ])('落とさない: %s', async (selector) => {
        expect(await hits(selector)).toHaveLength(0);
    });
});
