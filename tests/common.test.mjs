// Run with: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Minimal browser globals for testing common.js helpers in Node
const docEl = {
    lang: 'en',
    dir: 'ltr',
    style: { colorScheme: '' },
    classList: {
        _set: new Set(),
        add(c) { this._set.add(c); },
        remove(c) { this._set.delete(c); },
        contains(c) { return this._set.has(c); },
    },
};
const bodyEl = {
    _attrs: {},
    setAttribute(k, v) { this._attrs[k] = v; },
    getAttribute(k) { return this._attrs[k] || null; },
};

globalThis.document = {
    documentElement: docEl,
    body: bodyEl,
    getElementById: () => null,
    createElement: () => ({ id: '', rel: '', href: '', remove() {} }),
    head: { appendChild() {} },
};
globalThis.localStorage = {
    _store: new Map(),
    getItem(k) { return this._store.get(k) || null; },
    setItem(k, v) { this._store.set(k, v); },
};
Object.defineProperty(globalThis, 'navigator', {
    value: { language: 'en-US', userAgent: 'Mozilla/5.0' },
    configurable: true,
});
globalThis.window = {
    TELECLOUD_VERSION: 'test',
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    dispatchEvent() {},
};
globalThis.fetch = async () => ({ ok: true, json: async () => ({}) });

const TeleCloud = require('../static/js/common.js');

test('escapeHtml escapes all HTML special characters', () => {
    assert.equal(
        TeleCloud.escapeHtml(`<img src="x" onerror='alert(1)'> & test`),
        '&lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt; &amp; test'
    );
    assert.equal(TeleCloud.escapeHtml(null), '');
    assert.equal(TeleCloud.escapeHtml(undefined), '');
    assert.equal(TeleCloud.escapeHtml(42), '42');
});

test('parseMarkdown handles multiple bold/italic spans on one line and escapes HTML', () => {
    const out = TeleCloud.parseMarkdown('**one** and **two** plus *a* and *b* <script>alert(1)</script>');
    assert.equal(
        out,
        '<strong>one</strong> and <strong>two</strong> plus <em>a</em> and <em>b</em> &lt;script&gt;alert(1)&lt;/script&gt;'
    );
});

test('getFileTypeData assigns distinct Office icons instead of PDF icon', () => {
    assert.match(TeleCloud.getFileTypeData('report.pdf').i, /fa-file-pdf/);
    assert.match(TeleCloud.getFileTypeData('notes.docx').i, /fa-file-word/);
    assert.match(TeleCloud.getFileTypeData('sheet.xlsx').i, /fa-file-excel/);
    assert.match(TeleCloud.getFileTypeData('data.csv').i, /fa-file-excel/);
    assert.match(TeleCloud.getFileTypeData('deck.pptx').i, /fa-file-powerpoint/);
});

test('getMediaHtml escapes filename/URL and avoids inline onclick', () => {
    const hostile = {
        id: '12"3',
        filename: `pic'"><script>alert(1)</script>.png`,
        size: 1024,
        has_thumb: false,
    };
    const html = TeleCloud.getMediaHtml(hostile, { isShare: true, shareToken: `tok'"<x>` });
    assert.doesNotMatch(html, /\bonclick\s*=/i);
    assert.doesNotMatch(html, /<script>/i);
    assert.match(html, /data-lightbox-src=/);
    assert.match(html, /data-lightbox-name="pic&#39;&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;\.png"/);
    assert.match(html, /data-lightbox-id="12&quot;3"/);
});

test('setLang updates document lang and RTL dir for Arabic', async () => {
    TeleCloud.translations['ar'] = { ok: 'موافق' };
    TeleCloud.translations['en'] = { ok: 'OK' };

    await TeleCloud.setLang('ar');
    assert.equal(docEl.lang, 'ar');
    assert.equal(docEl.dir, 'rtl');

    await TeleCloud.setLang('en');
    assert.equal(docEl.lang, 'en');
    assert.equal(docEl.dir, 'ltr');
});

test('applyTheme updates .dark class and colorScheme properly', () => {
    TeleCloud.applyTheme('cyberpunk');
    assert.equal(docEl.classList.contains('dark'), true);
    assert.equal(docEl.style.colorScheme, 'dark');

    TeleCloud.applyTheme('anime');
    assert.equal(docEl.classList.contains('dark'), false);
    assert.equal(docEl.style.colorScheme, 'light');

    TeleCloud.applyTheme('system');
    assert.equal(docEl.classList.contains('dark'), false);
    assert.equal(docEl.style.colorScheme, 'light dark');
});
