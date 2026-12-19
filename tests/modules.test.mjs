// Run with: node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { apiFetch, apiJson } from '../static/js/modules/api-client.js';
import {
    ensureCssLoaded,
    ensureAudioPlayerLoaded,
    ensureVideoPlayerLoaded,
    parseVttChapters,
    findSubtitlesForVideo,
} from '../static/js/modules/loaders.js';
import { createComicReaderMixin } from '../static/js/modules/comic-reader.js';
import { createEpubReaderMixin } from '../static/js/modules/epub-reader.js';
import { createPdfViewerMixin } from '../static/js/modules/pdf-viewer.js';
import { createImageLightboxMixin } from '../static/js/modules/image-lightbox.js';
import {
    createMediaPlayerMixin,
    formatMediaTime,
    savePlaybackPosition,
    getSavedPlaybackPosition,
    clearPlaybackPosition,
    getAudioMimeType,
    pickNextPlaylistIndex,
} from '../static/js/modules/media-player.js';

test('apiFetch attaches X-CSRF-Token on state-changing methods only', async () => {
    const calls = [];
    const origFetch = globalThis.fetch;
    const origTC = globalThis.TeleCloud;
    globalThis.TeleCloud = { getCsrfToken: () => 'csrf-abc-123' };
    globalThis.fetch = async (url, opts) => {
        calls.push({ url, opts });
        return { ok: true, status: 200, json: async () => ({ status: 'ok' }) };
    };

    try {
        await apiFetch('/api/files');
        await apiFetch('/api/folders', { method: 'POST', headers: { 'X-Custom': '1' } });
        await apiFetch('/api/files/1', { method: 'DELETE', headers: { 'X-CSRF-Token': 'override' } });
        const jsonRes = await apiJson('/api/test', { method: 'PUT' });

        assert.equal(calls[0].opts.headers.get('X-CSRF-Token'), null);
        assert.equal(calls[1].opts.headers.get('X-CSRF-Token'), 'csrf-abc-123');
        assert.equal(calls[1].opts.headers.get('X-Custom'), '1');
        assert.equal(calls[2].opts.headers.get('X-CSRF-Token'), 'override');
        assert.equal(calls[3].opts.headers.get('X-CSRF-Token'), 'csrf-abc-123');
        assert.deepEqual(jsonRes.data, { status: 'ok' });
        assert.equal(jsonRes.ok, true);
    } finally {
        globalThis.fetch = origFetch;
        globalThis.TeleCloud = origTC;
    }
});

test('parseVttChapters parses WEBVTT timestamps and titles', () => {
    const vtt = [
        'WEBVTT',
        '',
        '00:00.000 --> 01:30.000',
        'Intro',
        '',
        '00:01:30,000 --> 00:05:00,500',
        'Main Part',
    ].join('\n');
    const chapters = parseVttChapters(vtt);
    assert.deepEqual(chapters, [
        { start: 0, end: 90, title: 'Intro' },
        { start: 90, end: 300.5, title: 'Main Part' },
    ]);
});

test('findSubtitlesForVideo matches exact and language-suffixed subtitles', () => {
    const files = [
        { id: 1, filename: 'movie.mp4', is_folder: false },
        { id: 2, filename: 'movie.srt', is_folder: false },
        { id: 3, filename: 'movie.vi.vtt', is_folder: false },
        { id: 4, filename: 'other.ass', is_folder: false },
        { id: 5, filename: 'movie.srt', is_folder: true },
    ];
    const dashSubs = findSubtitlesForVideo('movie.mp4', files, false, '');
    assert.equal(dashSubs.length, 2);
    assert.equal(dashSubs[0].url, '/api/files/2/stream');
    assert.equal(dashSubs[1].url, '/api/files/3/stream');

    const shareSubs = findSubtitlesForVideo('movie.mp4', files, true, 'tok');
    assert.equal(shareSubs[0].url, '/s/tok/file/2/stream');
});

test('ensureCssLoaded inserts lazy CSS before style.min.css to preserve override cascade', async () => {
    const inserted = [];
    const styleLink = {
        href: 'http://localhost/static/css/style.min.css?v=1',
        parentNode: {
            insertBefore(node, ref) {
                inserted.push({ node, ref });
                node.onload?.();
            },
        },
    };
    const origDoc = globalThis.document;
    globalThis.document = {
        getElementById: () => null,
        createElement: () => ({ id: '', rel: '', href: '', onload: null, onerror: null }),
        head: {
            querySelectorAll: () => [styleLink],
            appendChild(node) {
                inserted.push({ node, ref: null });
                node.onload?.();
            },
        },
    };

    try {
        await ensureCssLoaded('tc-plyr-css', '/static/css/plyr.min.css?v=1');
        assert.equal(inserted.length, 1);
        assert.equal(inserted[0].ref, styleLink);
        assert.equal(inserted[0].node.id, 'tc-plyr-css');
    } finally {
        globalThis.document = origDoc;
    }
});

test('all 5 reader/player mixins expose expected methods with distinct instances', () => {
    const cbz1 = createComicReaderMixin();
    const cbz2 = createComicReaderMixin({ isSingleShare: true });
    assert.notEqual(cbz1, cbz2);
    for (const m of ['openComicViewer', 'closeComicViewer', 'loadComicPage', 'toggleComicZoom', 'saveComicProgress']) {
        assert.equal(typeof cbz1[m], 'function');
        assert.equal(typeof cbz2[m], 'function');
    }

    const epub = createEpubReaderMixin();
    for (const m of ['openEpubViewer', 'closeEpubViewer', '_loadEpubChapter', 'applyEpubTheme', 'navigateToCfi']) {
        assert.equal(typeof epub[m], 'function');
    }

    const pdf = createPdfViewerMixin();
    for (const m of ['openPdfViewer', 'closePdfViewer', 'renderPdfPage', 'togglePdfZoom', 'pdfJumpToPage', 'togglePdfScrollMode']) {
        assert.equal(typeof pdf[m], 'function');
    }

    const lb = createImageLightboxMixin();
    for (const m of ['openImageViewer', 'onLightboxImageLoad', 'nextImage', 'prevImage', 'startSelectedSlideshow', 'stopSlideshow']) {
        assert.equal(typeof lb[m], 'function');
    }

    const mp = createMediaPlayerMixin({ isShare: true });
    for (const m of ['openMediaPlayer', 'closeMediaPlayerModal', 'startDrag', 'initPlaylist', 'playNextTrack', 'playPrevTrack']) {
        assert.equal(typeof mp[m], 'function');
    }
});

test('playback resume helpers format time, persist progress, and clear on completion', () => {
    const map = new Map();
    const store = {
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => map.set(k, v),
        removeItem: (k) => map.delete(k),
    };

    assert.equal(formatMediaTime(0), '00:00');
    assert.equal(formatMediaTime(65), '01:05');
    assert.equal(formatMediaTime(3661), '1:01:01');

    // Too short (< 60s) should not save
    savePlaybackPosition('short', 20, 45, store);
    assert.equal(getSavedPlaybackPosition('short', 45, store), 0);

    // Valid position saves and restores
    savePlaybackPosition('movie1', 123.7, 3600, store);
    assert.equal(getSavedPlaybackPosition('movie1', 3600, store), 123);

    // Reaching >= 95% clears saved position
    savePlaybackPosition('movie1', 3450, 3600, store);
    assert.equal(getSavedPlaybackPosition('movie1', 3600, store), 0);

    // Manual clear works
    savePlaybackPosition('movie2', 300, 1200, store);
    clearPlaybackPosition('movie2', store);
    assert.equal(getSavedPlaybackPosition('movie2', 1200, store), 0);
});

test('image lightbox swipe gestures navigate left/right only when unzoomed and horizontal', () => {
    const lb = createImageLightboxMixin();
    const calls = [];
    const ctx = {
        ...lb,
        lightboxZoomed: false,
        nextImage: () => calls.push('next'),
        prevImage: () => calls.push('prev'),
    };

    // Swipe left -> next
    ctx.handleLightboxTouchStart({ touches: [{ clientX: 200, clientY: 100 }] });
    ctx.handleLightboxTouchEnd({ changedTouches: [{ clientX: 100, clientY: 105 }] });
    // Swipe right -> prev
    ctx.handleLightboxTouchStart({ touches: [{ clientX: 100, clientY: 100 }] });
    ctx.handleLightboxTouchEnd({ changedTouches: [{ clientX: 210, clientY: 110 }] });
    // Vertical scroll -> ignored
    ctx.handleLightboxTouchStart({ touches: [{ clientX: 100, clientY: 200 }] });
    ctx.handleLightboxTouchEnd({ changedTouches: [{ clientX: 120, clientY: 50 }] });
    // Zoomed -> ignored
    ctx.lightboxZoomed = true;
    ctx.handleLightboxTouchStart({ touches: [{ clientX: 200, clientY: 100 }] });
    ctx.handleLightboxTouchEnd({ changedTouches: [{ clientX: 80, clientY: 100 }] });

    assert.deepEqual(calls, ['next', 'prev']);
});

test('pdf viewer requests HTTP range streaming with disableAutoFetch and 512 KiB chunks', async () => {
    const captured = [];
    const origWin = globalThis.window;
    const origDoc = globalThis.document;
    const origPdf = globalThis.pdfjsLib;
    const origLS = globalThis.localStorage;

    globalThis.pdfjsLib = {
        getDocument(opts) {
            captured.push(opts);
            return {
                promise: Promise.resolve({
                    numPages: 1,
                    getOutline: async () => [],
                }),
                destroy() {},
            };
        },
    };
    globalThis.window = {
        pdfjsLib: globalThis.pdfjsLib,
        addEventListener() {},
        removeEventListener() {},
    };
    globalThis.document = {
        documentElement: { classList: { contains: () => false } },
        getElementById: () => null,
    };
    Object.defineProperty(globalThis, 'localStorage', {
        value: { getItem: () => null, setItem() {}, removeItem() {} },
        configurable: true,
    });

    try {
        const pdf = createPdfViewerMixin();
        const ctx = {
            ...pdf,
            pdfViewer: { show: false, file: null },
            $nextTick(fn) { return fn(); },
            t: (k) => k,
            showToast() {},
            renderPdfPage() {},
        };
        ctx.openPdfViewer({ id: 77, filename: 'book.pdf' }, false, '');
        await new Promise((r) => setTimeout(r, 80));

        assert.equal(captured.length, 1);
        assert.equal(captured[0].url, '/api/files/77/stream');
        assert.equal(captured[0].disableAutoFetch, true);
        assert.equal(captured[0].disableStream, false);
        assert.equal(captured[0].rangeChunkSize, 524288);
    } finally {
        globalThis.window = origWin;
        globalThis.document = origDoc;
        globalThis.pdfjsLib = origPdf;
        Object.defineProperty(globalThis, 'localStorage', {
            value: origLS,
            configurable: true,
        });
    }
});

test('apiFetch redirects to /login on 401 unless skipAuthRedirect is set', async () => {
    const origFetch = globalThis.fetch;
    const origWin = globalThis.window;
    const origTC = globalThis.TeleCloud;
    globalThis.TeleCloud = { getCsrfToken: () => '' };
    globalThis.fetch = async () => ({ ok: false, status: 401 });

    try {
        globalThis.window = { location: { pathname: '/', href: '/' } };
        await apiFetch('/api/files');
        assert.equal(globalThis.window.location.href, '/login');

        globalThis.window = { location: { pathname: '/s/tok', href: '/s/tok' } };
        await apiFetch('/api/files', { skipAuthRedirect: true });
        assert.equal(globalThis.window.location.href, '/s/tok');
    } finally {
        globalThis.fetch = origFetch;
        globalThis.window = origWin;
        globalThis.TeleCloud = origTC;
    }
});

test('getAudioMimeType returns standard MIME types for audio containers', () => {
    assert.equal(getAudioMimeType('mp3'), 'audio/mpeg');
    assert.equal(getAudioMimeType('m4a'), 'audio/mp4');
    assert.equal(getAudioMimeType('m4b'), 'audio/mp4');
    assert.equal(getAudioMimeType('.oga'), 'audio/ogg');
    assert.equal(getAudioMimeType('opus'), 'audio/opus');
    assert.equal(getAudioMimeType('flac'), 'audio/flac');
    assert.equal(getAudioMimeType('unknown'), 'audio/mpeg');
});

test('pickNextPlaylistIndex handles repeat all/one/off and shuffle modes', () => {
    assert.equal(pickNextPlaylistIndex(0, 0), -1);
    assert.equal(pickNextPlaylistIndex(3, 2, { repeatMode: 'all', isAutoEnd: true }), 0);
    assert.equal(pickNextPlaylistIndex(3, 2, { repeatMode: 'off', isAutoEnd: true }), -1);
    assert.equal(pickNextPlaylistIndex(3, 2, { repeatMode: 'off', isAutoEnd: false }), 0);
    assert.equal(pickNextPlaylistIndex(3, 1, { repeatMode: 'one', isAutoEnd: true }), 1);
    assert.equal(pickNextPlaylistIndex(3, 0, { repeatMode: 'all', direction: -1 }), 2);
    // Deterministic shuffle avoiding same index
    assert.equal(pickNextPlaylistIndex(4, 1, { shuffleMode: true, rng: () => 0.3 }), 2);
    assert.equal(pickNextPlaylistIndex(4, 1, { shuffleMode: true, rng: () => 0.9 }), 3);
});

test('closeMediaPlayerModal saves active playback position before destroying player', () => {
    const map = new Map();
    const origLS = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
        value: {
            getItem: (k) => (map.has(k) ? map.get(k) : null),
            setItem: (k, v) => map.set(k, v),
            removeItem: (k) => map.delete(k),
        },
        configurable: true,
    });
    const origDoc = globalThis.document;
    globalThis.document = { getElementById: () => null };

    try {
        const mp = createMediaPlayerMixin();
        let destroyed = false;
        const ctx = {
            ...mp,
            _mediaOpenSeq: 5,
            mediaPlayerModal: { show: true, file: { id: 42 }, isAudio: false, isPlaying: true, minimized: false },
            playerInstance: { currentTime: 185, duration: 900, destroy() { destroyed = true; } },
            plyrInstance: null,
        };
        ctx.closeMediaPlayerModal();
        assert.equal(destroyed, true);
        assert.equal(map.get('tc-media-pos-42'), '185');
        assert.equal(ctx.mediaPlayerModal.show, false);
        assert.equal(ctx._mediaOpenSeq, 6);
    } finally {
        globalThis.document = origDoc;
        Object.defineProperty(globalThis, 'localStorage', {
            value: origLS,
            configurable: true,
        });
    }
});

test('split player lazy loaders are exported', () => {
    assert.equal(typeof ensureAudioPlayerLoaded, 'function');
    assert.equal(typeof ensureVideoPlayerLoaded, 'function');
});

test('resume prompt confirm/restart and save guard work correctly', () => {
    const map = new Map();
    const origLS = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
        value: {
            getItem: (k) => (map.has(k) ? map.get(k) : null),
            setItem: (k, v) => map.set(k, v),
            removeItem: (k) => map.delete(k),
        },
        configurable: true,
    });
    const origDoc = globalThis.document;
    globalThis.document = { getElementById: () => null };

    try {
        map.set('tc-media-pos-77', '240');
        const mp = createMediaPlayerMixin();
        let played = 0;
        const player = { currentTime: 0, duration: 900, play() { played++; }, destroy() {} };
        const ctx = {
            ...mp,
            _mediaOpenSeq: 1,
            mediaPlayerModal: {
                show: true,
                file: { id: 77 },
                isAudio: false,
                isPlaying: false,
                minimized: false,
                resumePrompt: { show: true, time: 240, timeLabel: '04:00', fileId: 77 },
            },
            playerInstance: player,
            plyrInstance: null,
        };

        // While prompt is visible, saving must not overwrite saved timestamp.
        ctx._saveActivePlaybackPosition();
        assert.equal(map.get('tc-media-pos-77'), '240');

        // Confirming seeks to saved time, hides prompt, and starts playback.
        ctx.confirmResumePlayback();
        assert.equal(ctx.mediaPlayerModal.resumePrompt.show, false);
        assert.equal(player.currentTime, 240);
        assert.equal(played, 1);

        // Restarting clears stored position, seeks to 0, hides prompt, and plays.
        ctx.mediaPlayerModal.resumePrompt = { show: true, time: 240, timeLabel: '04:00', fileId: 77 };
        ctx.restartFromBeginning();
        assert.equal(ctx.mediaPlayerModal.resumePrompt.show, false);
        assert.equal(player.currentTime, 0);
        assert.equal(map.has('tc-media-pos-77'), false);
        assert.equal(played, 2);

        // Closing modal while prompt is visible keeps saved position intact.
        map.set('tc-media-pos-77', '300');
        ctx.mediaPlayerModal.resumePrompt = { show: true, time: 300, timeLabel: '05:00', fileId: 77 };
        player.currentTime = 0;
        ctx.closeMediaPlayerModal();
        assert.equal(map.get('tc-media-pos-77'), '300');
        assert.equal(ctx.mediaPlayerModal.resumePrompt.show, false);
    } finally {
        globalThis.document = origDoc;
        Object.defineProperty(globalThis, 'localStorage', {
            value: origLS,
            configurable: true,
        });
    }
});
