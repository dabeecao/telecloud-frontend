/**
 * Lazy asset loaders, Artplayer subtitle/chapter helpers, and IntersectionObservers
 * shared across Dashboard, Shared Folder, and Single File Share bundles.
 */

let _artplayerLogsSilenced = false;
export function silenceArtplayerLogs() {
    if (_artplayerLogsSilenced) return;
    _artplayerLogsSilenced = true;
    const originalLog = console.log;
    console.log = function (...args) {
        if (args[0] && typeof args[0] === 'string' && (args[0].includes('Artplayer') || args[0].includes('artplayer.org'))) {
            return;
        }
        originalLog.apply(console, args);
    };
}

/**
 * Dynamically injects a stylesheet once. Inserts BEFORE `style.min.css` so
 * TeleCloud's custom overrides always retain higher cascade priority.
 */
export function ensureCssLoaded(id, href) {
    if (typeof document === 'undefined' || !document.head) return Promise.resolve();
    if (document.getElementById(id)) return Promise.resolve();

    return new Promise((resolve) => {
        const link = document.createElement('link');
        link.id = id;
        link.rel = 'stylesheet';
        link.href = href;
        link.onload = () => resolve();
        link.onerror = () => resolve();

        const links = document.head.querySelectorAll('link[rel="stylesheet"]');
        let anchor = null;
        for (const el of links) {
            if (el.href && el.href.includes('style.min.css')) {
                anchor = el;
                break;
            }
        }
        if (anchor && anchor.parentNode) {
            anchor.parentNode.insertBefore(link, anchor);
        } else {
            document.head.appendChild(link);
        }
    });
}

// Asynchronous loader helper for Plyr audio player & Plyr CSS
export async function ensureAudioPlayerLoaded() {
    const version = (typeof window !== 'undefined' && (window.TELECLOUD_ASSET_VERSION || window.TELECLOUD_VERSION)) || 'dev';
    const cssPromise = ensureCssLoaded('tc-plyr-css', `/static/css/plyr.min.css?v=${encodeURIComponent(version)}`);
    if (window.Plyr) {
        await cssPromise;
        return;
    }
    const [plyrModule] = await Promise.all([
        import('plyr'),
        cssPromise,
    ]);
    window.Plyr = plyrModule.default;
}

// Asynchronous loader helper for Artplayer video player & optional ASS subtitle plugin
export async function ensureVideoPlayerLoaded({ needsAss = false } = {}) {
    const promises = [];
    if (!window.Artplayer) {
        promises.push(import('artplayer').then((m) => {
            window.Artplayer = m.default;
            window.Artplayer.option.logger = false;
        }));
    }
    if (!window.artplayerPluginChapter) {
        promises.push(import('artplayer-plugin-chapter').then((m) => {
            window.artplayerPluginChapter = m.default;
        }).catch(() => null));
    }
    if (needsAss && !window.artplayerPluginJassub) {
        promises.push(import('artplayer-plugin-jassub').then((m) => {
            window.artplayerPluginJassub = m.default;
        }).catch(() => null));
    }
    if (promises.length > 0) {
        await Promise.all(promises);
    }
}

// Asynchronous loader helper for PrismJS syntax highlighter & theme CSS
export async function ensurePrismLoaded() {
    const version = (typeof window !== 'undefined' && (window.TELECLOUD_ASSET_VERSION || window.TELECLOUD_VERSION)) || 'dev';
    const cssPromise = ensureCssLoaded('tc-prism-css', `/static/css/prism.min.css?v=${encodeURIComponent(version)}`);
    if (window.Prism) {
        await cssPromise;
        return;
    }
    const [prismMod] = await Promise.all([
        import('prismjs'),
        cssPromise,
    ]);
    window.Prism = prismMod.default;
    await Promise.all([
        import('prismjs/components/prism-json'),
        import('prismjs/components/prism-javascript'),
        import('prismjs/components/prism-python'),
        import('prismjs/components/prism-go'),
        import('prismjs/components/prism-bash'),
        import('prismjs/components/prism-yaml'),
        import('prismjs/components/prism-sql'),
    ]);
}

// Asynchronous loader helper for PDF.js (lazy load)
export async function ensurePdfLoaded() {
    if (window.pdfjsLib) return;
    const version = (typeof window !== 'undefined' && (window.TELECLOUD_ASSET_VERSION || window.TELECLOUD_VERSION)) || 'dev';
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = `/static/js/pdf.min.js?v=${encodeURIComponent(version)}`;
        script.onload = () => {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = `/static/js/pdf.worker.min.js?v=${encodeURIComponent(version)}`;
            resolve();
        };
        script.onerror = () => reject(new Error('Failed to load PDF.js'));
        document.head.appendChild(script);
    });
}

export const artplayerI18n = {
    'vi': {
        'Play': 'Phát',
        'Pause': 'Tạm dừng',
        'Play Speed': 'Tốc độ phát',
        'Playback Rate': 'Tốc độ phát',
        'Aspect Ratio': 'Tỉ lệ khung hình',
        'Normal': 'Bình thường',
        'Flip': 'Lật video',
        'Horizontal': 'Xoay ngang',
        'Vertical': 'Xoay dọc',
        'Fullscreen': 'Toàn màn hình',
        'Web Fullscreen': 'Toàn màn hình Web',
        'Mini Player': 'Trình phát thu nhỏ',
        'PIP': 'Ảnh trong ảnh',
        'PIP Mode': 'Ảnh trong ảnh',
        'Pip': 'Ảnh trong ảnh',
        'Pip Mode': 'Ảnh trong ảnh',
        'Enter PIP': 'Bật Ảnh trong ảnh',
        'Exit PIP': 'Tắt Ảnh trong ảnh',
        'Volume': 'Âm lượng',
        'Mute': 'Tắt tiếng',
        'Reconnect': 'Kết nối lại',
        'Screenshot': 'Chụp màn hình',
        'Subtitle': 'Phụ đề',
        'Video info': 'Thông tin video',
        'Close': 'Đóng',
        'Setting': 'Cài đặt',
        'Settings': 'Cài đặt',
        'Show setting': 'Cài đặt',
        'Show Setting': 'Cài đặt',
    },
};

export function parseVttChapters(vttText) {
    if (!vttText) return [];
    const lines = vttText.split(/\r?\n/);
    const chapters = [];
    let currentCue = null;

    const timeToSeconds = (str) => {
        const parts = str.trim().split(':');
        if (parts.length === 3) {
            return parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2].replace(',', '.'));
        } else if (parts.length === 2) {
            return parseFloat(parts[0]) * 60 + parseFloat(parts[1].replace(',', '.'));
        }
        return 0;
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (line.includes('-->')) {
            const times = line.split('-->');
            currentCue = {
                start: timeToSeconds(times[0]),
                end: timeToSeconds(times[1]),
                title: '',
            };
        } else if (currentCue && line && !line.startsWith('WEBVTT') && !line.startsWith('NOTE')) {
            if (!currentCue.title) {
                currentCue.title = line;
                chapters.push(currentCue);
                currentCue = null;
            }
        }
    }
    return chapters;
}

export function setupChapterDetection(player, videoFilename, filesList, isShare, shareToken) {
    if (!player) return;

    player.on('video:loadedmetadata', () => {
        const nativeTextTracks = player.video ? player.video.textTracks : null;
        if (nativeTextTracks && nativeTextTracks.length > 0) {
            for (let i = 0; i < nativeTextTracks.length; i++) {
                const track = nativeTextTracks[i];
                if (track.kind === 'chapters') {
                    track.mode = 'hidden';
                    if (track.cues && track.cues.length > 0) {
                        const chapterList = [];
                        for (let j = 0; j < track.cues.length; j++) {
                            const cue = track.cues[j];
                            chapterList.push({
                                start: cue.startTime,
                                end: cue.endTime,
                                title: cue.text || `Chapter ${j + 1}`,
                            });
                        }
                        if (chapterList.length > 0 && player.plugins.artplayerPluginChapter) {
                            player.plugins.artplayerPluginChapter.update({ chapters: chapterList });
                            return;
                        }
                    }
                }
            }
        }

        if (videoFilename && filesList && Array.isArray(filesList) && filesList.length > 0) {
            const lastDot = videoFilename.lastIndexOf('.');
            const videoBase = (lastDot !== -1 ? videoFilename.substring(0, lastDot) : videoFilename).toLowerCase();
            const chapterFile = filesList.find(f => {
                if (f.is_folder) return false;
                const fname = f.filename.toLowerCase();
                return fname.endsWith('.chapters.vtt') || fname.endsWith('.chapters.srt') || (fname.startsWith(videoBase) && fname.includes('chapter') && (fname.endsWith('.vtt') || fname.endsWith('.srt')));
            });

            if (chapterFile) {
                const url = isShare ? `/s/${shareToken}/file/${chapterFile.id}/stream` : `/api/files/${chapterFile.id}/stream`;
                fetch(url).then(res => res.text()).then(text => {
                    const parsedChapters = parseVttChapters(text);
                    if (parsedChapters.length > 0 && player.plugins.artplayerPluginChapter) {
                        player.plugins.artplayerPluginChapter.update({ chapters: parsedChapters });
                    }
                }).catch(() => {});
            }
        }
    });
}

export function findSubtitlesForVideo(videoFilename, filesList, isShare, shareToken) {
    if (!videoFilename || !filesList || filesList.length === 0) return [];

    const lastDot = videoFilename.lastIndexOf('.');
    const videoBase = lastDot !== -1 ? videoFilename.substring(0, lastDot) : videoFilename;
    const videoBaseLower = videoBase.toLowerCase();

    return filesList
        .filter(f => {
            if (f.is_folder) return false;
            const ext = f.filename.split('.').pop().toLowerCase();
            if (!['srt', 'vtt', 'ass'].includes(ext)) return false;

            const subLastDot = f.filename.lastIndexOf('.');
            const subBase = subLastDot !== -1 ? f.filename.substring(0, subLastDot) : f.filename;
            const subBaseLower = subBase.toLowerCase();

            return subBaseLower === videoBaseLower || subBaseLower.startsWith(videoBaseLower + '.');
        })
        .map(f => {
            const ext = f.filename.split('.').pop().toLowerCase();
            return {
                html: f.filename,
                url: isShare ? `/s/${shareToken}/file/${f.id}/stream` : `/api/files/${f.id}/stream`,
                type: ext,
            };
        });
}

export function buildArtplayerSubtitleSetting(videoFilename, filesList, isShare, shareToken, tFunc) {
    const matchedSubs = findSubtitlesForVideo(videoFilename, filesList, isShare, shareToken);

    const selector = [
        {
            html: tFunc ? tFunc('subtitles_off') : 'Off',
            default: matchedSubs.length === 0,
        },
    ];

    matchedSubs.forEach((sub, index) => {
        selector.push({
            html: sub.html,
            url: sub.url,
            type: sub.type,
            default: index === 0,
        });
    });

    selector.push({
        html: tFunc ? tFunc('subtitles_local') : 'Load from local...',
        isLocal: true,
    });

    return {
        name: 'subtitle',
        width: 250,
        html: tFunc ? tFunc('subtitles') : 'Subtitles',
        tooltip: matchedSubs.length > 0 ? matchedSubs[0].html : (tFunc ? tFunc('subtitles_off') : 'Off'),
        selector: selector,
        onSelect: function (item) {
            if (item.isLocal) {
                const input = document.createElement('input');
                input.type = 'file';
                input.accept = '.vtt,.srt,.ass';
                input.onchange = (e) => {
                    const file = e.target.files[0];
                    if (file) {
                        if (this._tcLocalSubUrl) {
                            try { URL.revokeObjectURL(this._tcLocalSubUrl); } catch (err) {}
                            this._tcLocalSubUrl = null;
                        }
                        const url = URL.createObjectURL(file);
                        this._tcLocalSubUrl = url;
                        const ext = file.name.split('.').pop().toLowerCase();
                        this.subtitle.url = url;
                        this.subtitle.type = ext;
                        this.subtitle.show = true;

                        this.setting.update({
                            name: 'subtitle',
                            html: tFunc ? tFunc('subtitles') : 'Subtitles',
                            tooltip: file.name,
                        });
                    }
                };
                input.click();
                return 'Loading...';
            } else if (item.url) {
                this.subtitle.url = item.url;
                this.subtitle.type = item.type || 'vtt';
                this.subtitle.show = true;
                return item.html;
            } else {
                this.subtitle.show = false;
                return tFunc ? tFunc('subtitles_off') : 'Off';
            }
        },
    };
}

export function applySubtitleStyles(player) {
    if (!player) return;
    const container = player.template?.$player ||
        (typeof player.container === 'string' ? document.querySelector(player.container) : player.container);
    if (!container || !container.style) return;

    let bgStyle = localStorage.getItem('art-subtitle-bg-style') || 'default';
    if (bgStyle === 'netflix') bgStyle = 'default';
    const textColor = localStorage.getItem('art-subtitle-color') || '#ffffff';
    const fontSize = localStorage.getItem('art-subtitle-font-size') || '1.25rem';

    if (bgStyle === 'default') {
        container.style.setProperty('--art-subtitle-bg', 'rgba(15, 23, 42, 0.7)');
        container.style.setProperty('--art-subtitle-backdrop-filter', 'blur(8px)');
        container.style.setProperty('--art-subtitle-border', '1px solid rgba(255, 255, 255, 0.15)');
        container.style.setProperty('--art-subtitle-box-shadow', '0 4px 15px rgba(0, 0, 0, 0.3)');
        container.style.setProperty('--art-subtitle-text-shadow', 'none');
    } else if (bgStyle === 'semi-transparent') {
        container.style.setProperty('--art-subtitle-bg', 'rgba(0, 0, 0, 0.5)');
        container.style.setProperty('--art-subtitle-backdrop-filter', 'none');
        container.style.setProperty('--art-subtitle-border', 'none');
        container.style.setProperty('--art-subtitle-box-shadow', 'none');
        container.style.setProperty('--art-subtitle-text-shadow', 'none');
    } else if (bgStyle === 'solid') {
        container.style.setProperty('--art-subtitle-bg', 'rgba(0, 0, 0, 1)');
        container.style.setProperty('--art-subtitle-backdrop-filter', 'none');
        container.style.setProperty('--art-subtitle-border', 'none');
        container.style.setProperty('--art-subtitle-box-shadow', 'none');
        container.style.setProperty('--art-subtitle-text-shadow', 'none');
    } else if (bgStyle === 'transparent') {
        container.style.setProperty('--art-subtitle-bg', 'transparent');
        container.style.setProperty('--art-subtitle-backdrop-filter', 'none');
        container.style.setProperty('--art-subtitle-border', 'none');
        container.style.setProperty('--art-subtitle-box-shadow', 'none');
        container.style.setProperty('--art-subtitle-text-shadow', '0 0 4px #000, 0 0 4px #000, 0 0 4px #000');
    }

    container.style.setProperty('--art-subtitle-color', textColor);
    container.style.setProperty('--art-subtitle-font-size', fontSize);
}

export function buildSubtitleBackgroundSetting(tFunc) {
    let current = localStorage.getItem('art-subtitle-bg-style') || 'default';
    if (current === 'netflix') current = 'default';
    const options = [
        { html: tFunc ? tFunc('subtitle_bg_default') : 'Default', value: 'default', default: current === 'default' },
        { html: tFunc ? tFunc('subtitle_bg_semi') : 'Semi-Transparent', value: 'semi-transparent', default: current === 'semi-transparent' },
        { html: tFunc ? tFunc('subtitle_bg_solid') : 'Solid Black', value: 'solid', default: current === 'solid' },
        { html: tFunc ? tFunc('subtitle_bg_transparent') : 'No Background', value: 'transparent', default: current === 'transparent' },
    ];
    return {
        width: 220,
        html: tFunc ? tFunc('subtitle_background') : 'Subtitle Background',
        tooltip: options.find(o => o.value === current)?.html || 'Default',
        selector: options,
        onSelect: function (item) {
            localStorage.setItem('art-subtitle-bg-style', item.value);
            applySubtitleStyles(this);
            return item.html;
        },
    };
}

export function buildSubtitleSizeSetting(tFunc) {
    const current = localStorage.getItem('art-subtitle-font-size') || '1.25rem';
    const options = [
        { html: '16px', value: '1rem', default: current === '1rem' || current === '16px' },
        { html: '20px', value: '1.25rem', default: current === '1.25rem' || current === '20px' },
        { html: '24px', value: '1.5rem', default: current === '1.5rem' || current === '24px' },
        { html: '28px', value: '1.75rem', default: current === '1.75rem' || current === '28px' },
        { html: '32px', value: '2rem', default: current === '2rem' || current === '32px' },
    ];
    return {
        width: 220,
        html: tFunc ? tFunc('subtitle_size') : 'Subtitle Size',
        tooltip: options.find(o => o.value === current)?.html || '20px',
        selector: options,
        onSelect: function (item) {
            localStorage.setItem('art-subtitle-font-size', item.value);
            applySubtitleStyles(this);
            return item.html;
        },
    };
}

export function buildSubtitleColorSetting(tFunc) {
    const current = localStorage.getItem('art-subtitle-color') || '#ffffff';
    const options = [
        { html: tFunc ? tFunc('color_white') : 'White', value: '#ffffff', default: current === '#ffffff' },
        { html: tFunc ? tFunc('color_yellow') : 'Yellow', value: '#ffff00', default: current === '#ffff00' },
        { html: tFunc ? tFunc('color_green') : 'Green', value: '#00ff00', default: current === '#00ff00' },
        { html: tFunc ? tFunc('color_cyan') : 'Cyan', value: '#00ffff', default: current === '#00ffff' },
    ];
    return {
        width: 200,
        html: tFunc ? tFunc('subtitle_color') : 'Subtitle Color',
        tooltip: options.find(o => o.value === current)?.html || 'White',
        selector: options,
        onSelect: function (item) {
            localStorage.setItem('art-subtitle-color', item.value);
            applySubtitleStyles(this);
            return item.html;
        },
    };
}

let _lazyObserversInitialized = false;
export function initLazyObservers() {
    if (_lazyObserversInitialized || typeof window === 'undefined') return;
    _lazyObserversInitialized = true;

    window.registerComicLazyImage = function (el) {
        const wrapper = el.parentElement;
        if (wrapper) wrapper.classList.add('comic-img-loading');

        if (!window._comicIntersectionObserver) {
            window._comicIntersectionObserver = new IntersectionObserver((entries) => {
                entries.forEach(entry => {
                    if (entry.isIntersecting) {
                        const img = entry.target;
                        const dataSrc = img.getAttribute('data-src');
                        if (dataSrc && img.getAttribute('src') !== dataSrc) {
                            img.addEventListener('load', () => {
                                img.classList.add('comic-img-ready');
                                const w = img.parentElement;
                                if (w) w.classList.remove('comic-img-loading');
                            }, { once: true });
                            img.addEventListener('error', () => {
                                const w = img.parentElement;
                                if (w) w.classList.remove('comic-img-loading');
                            }, { once: true });
                            img.setAttribute('src', dataSrc);
                        }
                    }
                });
            }, {
                rootMargin: '120% 0px 120% 0px',
            });
        }
        window._comicIntersectionObserver.observe(el);
    };

    window.registerPdfLazyPage = function (el) {
        if (!window._pdfIntersectionObserver) {
            window._pdfIntersectionObserver = new IntersectionObserver((entries) => {
                entries.forEach(entry => {
                    const wrapper = entry.target;
                    const pageNo = parseInt(wrapper.getAttribute('data-page'), 10);
                    if (entry.isIntersecting) {
                        window.dispatchEvent(new CustomEvent('tc-render-pdf-page', { detail: { pageNum: pageNo } }));
                    } else {
                        const canvas = wrapper.querySelector('canvas');
                        if (canvas && canvas.getAttribute('data-rendered') === 'true') {
                            const context = canvas.getContext('2d');
                            if (context) {
                                context.clearRect(0, 0, canvas.width, canvas.height);
                            }
                            canvas.removeAttribute('data-rendered');
                        }
                    }
                });
            }, {
                rootMargin: '100% 0px 100% 0px',
            });
        }
        window._pdfIntersectionObserver.observe(el);
    };
}
