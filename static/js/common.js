/**
 * TeleCloud Common Utilities & I18n
 */

const _root = typeof window !== 'undefined' ? window : globalThis;

const TeleCloud = _root.TeleCloud = {
    version: _root.TELECLOUD_VERSION || 'dev',
    assetVersion: _root.TELECLOUD_ASSET_VERSION || _root.TELECLOUD_VERSION || 'dev',
    availableLangs: [
        { code: 'vi', name: 'Tiếng Việt', flag: '🇻🇳' },
        { code: 'en', name: 'English', flag: '🇬🇧' },
        { code: 'km', name: 'Khmer', flag: '🇰🇭' },
        { code: 'ar', name: 'العربية', flag: '🇸🇦' },
        { code: 'hi', name: 'हिन्दी', flag: '🇮🇳' },
        { code: 'ru', name: 'Русский', flag: '🇷🇺' },
        { code: 'zh', name: '简体中文', flag: '🇨🇳' },
        { code: 'ja', name: '日本語', flag: '🇯🇵' }
    ],
    lang: (typeof localStorage !== 'undefined' && localStorage.getItem('lang')) || (function () {
        const navLang = (typeof navigator !== 'undefined' && navigator.language) ? navigator.language : 'en';
        const browserLang = navLang.split('-')[0];
        const supported = ['vi', 'en', 'km', 'ar', 'hi', 'ru', 'zh', 'ja'];
        return supported.includes(browserLang) ? browserLang : 'en';
    })(),
    translations: {},
    translationsLoaded: false,
    translationsPromise: null,
    _themeListenerBound: false,

    escapeHtml(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    },

    applyDocumentLocale(lang = this.lang) {
        if (typeof document === 'undefined' || !document.documentElement) return;
        const code = lang || 'en';
        document.documentElement.lang = code;
        document.documentElement.dir = code === 'ar' ? 'rtl' : 'ltr';
    },

    loadTranslations(lang) {
        if (this.translations[lang]) {
            this.translationsLoaded = true;
            return Promise.resolve(this.translations[lang]);
        }
        const promise = (async () => {
            try {
                const response = await fetch(`/static/locales/${encodeURIComponent(lang)}.min.json?v=${encodeURIComponent(this.assetVersion)}`);
                if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
                this.translations[lang] = await response.json();
                this.translationsLoaded = true;
                if (typeof window !== 'undefined') {
                    window.dispatchEvent(new CustomEvent('tc-translations-loaded', { detail: { lang } }));
                }
                return this.translations[lang];
            } catch (e) {
                console.error('Failed to load translations for', lang, e);
                return null;
            }
        })();
        if (lang === this.lang) {
            this.translationsPromise = promise;
        }
        return promise;
    },

    waitForTranslations(timeoutMs = 1500) {
        if (this.translationsLoaded) return Promise.resolve();
        const pending = this.translationsPromise || Promise.resolve();
        return Promise.race([
            pending,
            new Promise(resolve => setTimeout(resolve, timeoutMs))
        ]);
    },

    t(key, params = {}, lang = this.lang) {
        let text = (this.translations[lang] && this.translations[lang][key]) || key;
        Object.keys(params).forEach(p => {
            text = text.split(`{${p}}`).join(params[p]);
        });
        return text;
    },

    async toggleLang() {
        const currentIndex = this.availableLangs.findIndex(l => l.code === this.lang);
        const nextIndex = (currentIndex + 1) % this.availableLangs.length;
        return await this.setLang(this.availableLangs[nextIndex].code);
    },

    async setLang(l) {
        this.lang = l;
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem('lang', l);
        }
        this.applyDocumentLocale(l);
        await this.loadTranslations(l);
        return l;
    },

    isAppleDevice() {
        const ua = navigator.userAgent;
        return /iPad|iPhone|iPod/.test(ua) || (ua.includes("Safari") && !ua.includes("Chrome") && !ua.includes("Edg"));
    },

    formatBytes(bytes, decimals = 2) {
        if (!+bytes) return '0 B';
        const k = 1024;
        const dm = decimals < 0 ? 0 : decimals;
        const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
    },

    formatDate(dateStr, lang = this.lang) {
        if (!dateStr) return '--';
        let d;
        if (dateStr.includes('T')) {
            d = new Date(dateStr);
        } else {
            const safeString = dateStr.replace(' ', 'T') + 'Z';
            d = new Date(safeString);
        }
        if (isNaN(d.getTime())) return dateStr;
        const options = { hour: '2-digit', minute: '2-digit' };

        const localeMap = {
            'vi': 'vi-VN',
            'en': 'en-US',
            'km': 'km-KH',
            'ar': 'ar-SA',
            'hi': 'hi-IN',
            'ru': 'ru-RU',
            'zh': 'zh-CN',
            'ja': 'ja-JP'
        };
        const locale = localeMap[lang] || 'en-US';

        return d.toLocaleDateString(locale) + ' ' + this.t('at_time', {}, lang) + ' ' + d.toLocaleTimeString(locale, options);
    },

    parseMarkdown(text) {
        if (!text) return '';
        // Security: Escape HTML special characters before processing markdown
        const escapedText = this.escapeHtml(text);

        return escapedText
            .replace(/^### (.*$)/gim, '<h3 class="text-base font-bold mt-3 mb-1">$1</h3>')
            .replace(/^## (.*$)/gim, '<h2 class="text-lg font-bold mt-4 mb-2">$1</h2>')
            .replace(/^# (.*$)/gim, '<h1 class="text-xl font-bold mt-5 mb-2">$1</h1>')
            .replace(/^\* (.*$)/gim, '<li class="ml-4 list-disc">$1</li>')
            .replace(/^\- (.*$)/gim, '<li class="ml-4 list-disc">$1</li>')
            .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
            .replace(/\*(.+?)\*/g, '<em>$1</em>')
            .replace(/`([^`]+)`/g, '<code class="bg-slate-200 dark:bg-slate-800 px-1 rounded font-mono text-xs">$1</code>')
            .replace(/\n/g, '<br>');
    },

    getFileTypeData(fileOrName) {
        if (!fileOrName) return { n: 'type_unknown', c: 'bg-slate-100 dark:bg-slate-800', i: '<i class="fa-solid fa-file text-2xl"></i>' };

        let filename = "";
        let isFolder = false;

        if (typeof fileOrName === 'string') {
            filename = fileOrName;
        } else {
            filename = fileOrName.filename || "";
            isFolder = fileOrName.is_folder || false;
        }

        if (isFolder) {
            return {
                n: 'type_folder',
                c: 'bg-blue-100 text-blue-500 dark:bg-blue-500/20 dark:text-blue-400',
                i: '<i class="fa-solid fa-folder text-2xl"></i>'
            };
        }

        const ext = filename.split('.').pop().toLowerCase();
        const types = {
            'jpg': { n: 'type_image', c: 'bg-rose-100 text-rose-500 dark:bg-rose-500/20 dark:text-rose-400', i: '<i class="fa-solid fa-image text-2xl"></i>' },
            'jpeg': 'jpg', 'png': 'jpg', 'gif': 'jpg', 'webp': 'jpg', 'svg': 'jpg', 'bmp': 'jpg', 'heic': 'jpg', 'heif': 'jpg',
            'mp4': { n: 'type_video', c: 'bg-purple-100 text-purple-500 dark:bg-purple-500/20 dark:text-purple-400', i: '<i class="fa-solid fa-film text-2xl"></i>' },
            'mov': 'mp4', 'avi': 'mp4', 'mkv': 'mp4', 'webm': 'mp4', 'ogg': 'mp4', 'ogv': 'mp4', '3gp': 'mp4', 'flv': 'mp4', 'wmv': 'mp4',
            'mp3': { n: 'type_audio', c: 'bg-amber-100 text-amber-500 dark:bg-amber-500/20 dark:text-amber-400', i: '<i class="fa-solid fa-music text-2xl"></i>' },
            'wav': 'mp3', 'flac': 'mp3', 'opus': 'mp3', 'm4a': 'mp3', 'oga': 'mp3', 'aac': 'mp3', 'm4b': 'mp3',
            'php': { n: 'type_code', c: 'bg-indigo-100 text-indigo-500 dark:bg-indigo-500/20 dark:text-indigo-400', i: '<i class="fa-solid fa-code text-2xl"></i>' },
            'js': 'php', 'html': 'php', 'css': 'php', 'py': 'php', 'json': 'php', 'sql': 'php', 'c': 'php', 'cpp': 'php', 'h': 'php', 'hpp': 'php', 'cs': 'php', 'java': 'php', 'rb': 'php', 'rs': 'php', 'swift': 'php',
            'zip': { n: 'type_archive', c: 'bg-orange-100 text-orange-500 dark:bg-orange-500/20 dark:text-orange-400', i: '<i class="fa-solid fa-file-zipper text-2xl"></i>' },
            'rar': 'zip', 'ipa': 'zip', 'tar': 'zip', 'gz': 'zip', '7z': 'zip', 'apk': 'zip', 'iso': 'zip', 'bz2': 'zip',
            'cbz': { n: 'type_comic', c: 'bg-violet-100 text-violet-500 dark:bg-violet-500/20 dark:text-violet-400', i: '<i class="fa-solid fa-book-open text-2xl"></i>' },
            'epub': { n: 'type_epub', c: 'bg-emerald-100 text-emerald-500 dark:bg-emerald-500/20 dark:text-emerald-400', i: '<i class="fa-solid fa-book text-2xl"></i>' },
            'pdf': { n: 'type_pdf', c: 'bg-red-100 text-red-500 dark:bg-red-500/20 dark:text-red-400', i: '<i class="fa-solid fa-file-pdf text-2xl"></i>' },
            'doc': { n: 'type_doc', c: 'bg-blue-100 text-blue-600 dark:bg-blue-500/20 dark:text-blue-400', i: '<i class="fa-solid fa-file-word text-2xl"></i>' },
            'docx': 'doc',
            'xls': { n: 'type_doc', c: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400', i: '<i class="fa-solid fa-file-excel text-2xl"></i>' },
            'xlsx': 'xls', 'csv': 'xls',
            'ppt': { n: 'type_doc', c: 'bg-orange-100 text-orange-600 dark:bg-orange-500/20 dark:text-orange-400', i: '<i class="fa-solid fa-file-powerpoint text-2xl"></i>' },
            'pptx': 'ppt',
            'txt': { n: 'type_text', c: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400', i: '<i class="fa-solid fa-file-lines text-2xl"></i>' },
            'md': 'txt', 'log': 'txt', 'go': 'txt', 'yml': 'txt', 'yaml': 'txt', 'sh': 'txt', 'conf': 'txt', 'ini': 'txt'
        };
        let result = types[ext];
        if (typeof result === 'string') result = types[result];
        return result || { n: 'type_unknown', ext: ext.toUpperCase(), c: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400', i: '<i class="fa-solid fa-file text-2xl"></i>' };
    },

    /**
     * Reads the CSRF token from the csrf_token cookie set by the server.
     * Use this to attach an X-CSRF-Token header to all POST/PUT/DELETE fetch requests.
     * @returns {string} The CSRF token, or empty string if not found.
     */
    getCsrfToken() {
        const match = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/);
        return match ? decodeURIComponent(match[1]) : '';
    },

    /**
     * Copies text to the clipboard with fallback for non-secure contexts (HTTP).
     * @param {string} text The text to copy.
     * @returns {Promise} A promise that resolves when the text is copied.
     */
    async copyToClipboard(text) {
        if (navigator.clipboard && window.isSecureContext) {
            try {
                await navigator.clipboard.writeText(text);
                return true;
            } catch (err) {
                console.error('navigator.clipboard.writeText failed', err);
            }
        }

        // Fallback for non-secure contexts (HTTP) or failure
        const textArea = document.createElement("textarea");
        textArea.value = text;
        textArea.style.position = "fixed";
        textArea.style.left = "-9999px";
        textArea.style.top = "0";
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        let success = false;
        try {
            success = document.execCommand('copy');
        } catch (err) {
            console.error('Fallback copy failed', err);
        }
        document.body.removeChild(textArea);
        if (!success) throw new Error('Copy failed');
        return true;
    },

    /**
     * Theme management logic
     */
    applyTheme(theme = 'system') {
        const html = document.documentElement;
        const body = document.body;

        // Update data-theme attribute
        if (body) body.setAttribute('data-theme', theme);

        // Dynamic theme loading: load specialized CSS only when needed
        const specializedThemes = ['neon', 'cyberpunk', 'anime', 'lavender', 'forest'];
        const existingLink = document.getElementById('tc-dynamic-theme');

        if (specializedThemes.includes(theme)) {
            if (!existingLink || !existingLink.href.includes(`/${theme}.min.css`)) {
                if (existingLink) existingLink.remove();
                const link = document.createElement('link');
                link.id = 'tc-dynamic-theme';
                link.rel = 'stylesheet';
                link.href = `/static/themes/${theme}.min.css?v=${encodeURIComponent(this.assetVersion)}`;
                document.head.appendChild(link);
            }
        } else if (existingLink) {
            existingLink.remove();
        }

        if (theme === 'system') {
            html.style.colorScheme = 'light dark';
            if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
                html.classList.add('dark');
            } else {
                html.classList.remove('dark');
            }
        } else {
            // Locked themes: Neon, Cyberpunk, Lavender, Forest are dark. Others are light.
            const darkThemes = ['neon', 'cyberpunk', 'lavender', 'forest'];
            if (darkThemes.includes(theme)) {
                html.classList.add('dark');
                html.style.colorScheme = 'dark';
            } else {
                html.classList.remove('dark');
                html.style.colorScheme = 'light';
            }
        }
    },

    initTheme(theme = 'system') {
        this.applyTheme(theme);
        if (this._themeListenerBound || typeof window === 'undefined' || !window.matchMedia) return;
        this._themeListenerBound = true;
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
            // Re-apply if it's currently system
            const currentTheme = (document.body && document.body.getAttribute('data-theme')) || theme;
            if (currentTheme === 'system') {
                this.applyTheme('system');
            }
        });
    },

    getMediaHtml(file, options = {}) {
        if (!file || !file.filename) return '';
        const { filename, size, has_thumb: hasThumb, id } = file;
        const { streamUrl: customStreamUrl, thumbUrl: customThumbUrl, isShare = false, lightboxAttr = true } = options;

        const ext = filename.split('.').pop().toLowerCase();
        const encodedToken = encodeURIComponent(options.shareToken || '');
        const encodedId = id !== undefined && id !== null && id !== '' ? encodeURIComponent(id) : '';
        const streamUrl = customStreamUrl || (isShare
            ? (encodedId ? `/s/${encodedToken}/file/${encodedId}/stream` : `/s/${encodedToken}/stream`)
            : `/api/files/${encodedId}/stream`);
        const thumbUrl = customThumbUrl || (isShare
            ? (encodedId ? `/s/${encodedToken}/file/${encodedId}/thumb` : `/s/${encodedToken}/thumb`)
            : `/api/files/${encodedId}/thumb`);

        const imgExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'heic', 'heif'];
        const videoExts = ['mp4', 'webm', 'ogg', 'mov', 'mkv', 'ogv', '3gp', 'flv', 'wmv'];
        const audioExts = ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'opus', 'oga', 'aac', 'm4b'];

        const safeFilename = this.escapeHtml(filename);
        const safeStreamUrl = this.escapeHtml(streamUrl);
        const safeThumbUrl = this.escapeHtml(thumbUrl);
        const safeId = this.escapeHtml(id ?? '');

        if (imgExts.includes(ext)) {
            const isBlur = size > 50 * 1024 * 1024 ? 'blur-[2px] opacity-60' : '';
            const lbAttr = lightboxAttr ? `data-lightbox-src="${safeStreamUrl}" data-lightbox-name="${safeFilename}"` : '';

            const finalSrc = hasThumb ? safeThumbUrl : safeStreamUrl;
            if (!finalSrc) return '';

            return `<img src="${finalSrc}" alt="${safeFilename}" data-lightbox-id="${safeId}" decoding="async" class="max-h-64 object-contain rounded-[1rem] w-full shadow-md cursor-zoom-in ${isBlur} opacity-0 scale-95 transition-all duration-700 transform" onload="this.classList.remove('opacity-0', 'scale-95'); this.classList.add('opacity-100', 'scale-100')" onerror="this.style.display='none'" ${lbAttr}>`;
        } else if (videoExts.includes(ext)) {
            if (this.isAppleDevice() && ext === 'mkv') {
                return `
                <div class="w-full mb-2">
                    <div class="w-full p-6 flex flex-col items-center justify-center bg-rose-50 dark:bg-rose-500/10 rounded-2xl border border-dashed border-rose-200 dark:border-rose-500/30 animate-fade-in text-center">
                        <i class="fa-solid fa-circle-xmark text-4xl text-rose-500 mb-3 animate-pulse"></i>
                        <p class="text-sm text-rose-800 dark:text-rose-400 font-bold mb-2">${this.escapeHtml(this.t('err_video_mkv_apple_title'))}</p>
                        <p class="text-xs text-rose-600 dark:text-rose-500/80">${this.escapeHtml(this.t('err_video_mkv_apple_desc'))}</p>
                    </div>
                </div>`;
            }
            const playerId = isShare ? 'tele-player' : 'index-tele-player';
            return `<div class="w-full aspect-video relative z-20 rounded-[1rem] bg-black shadow-md overflow-hidden"><div id="${playerId}" class="w-full h-full"></div></div>`;
        } else if (audioExts.includes(ext)) {
            const mimeTypes = { 'mp3': 'audio/mpeg', 'wav': 'audio/wav', 'flac': 'audio/flac', 'm4a': 'audio/mp4', 'ogg': 'audio/ogg', 'opus': 'audio/opus', 'oga': 'audio/ogg', 'aac': 'audio/aac', 'm4b': 'audio/mp4' };
            const typeAttr = mimeTypes[ext] || 'audio/mpeg';
            const coverHtml = hasThumb ? `<img src="${safeThumbUrl}" decoding="async" class="w-48 h-48 mx-auto rounded-2xl mb-4 object-cover shadow-md">` : `<div class="w-48 h-48 mx-auto rounded-2xl mb-4 flex items-center justify-center bg-white dark:bg-slate-800 shadow-sm"><i class="fa-solid fa-music text-6xl text-slate-300 dark:text-slate-500"></i></div>`;
            const playerId = isShare ? 'tele-player' : 'index-tele-player';
            return `<div class="w-full max-w-md mx-auto relative z-20 rounded-[1rem] p-2 sm:p-4 glass-panel shadow-inner">${coverHtml}<audio id="${playerId}" controls preload="none"><source src="${safeStreamUrl}" type="${typeAttr}"></audio></div>`;
        }
        return '';
    },

    getShareMediaHtml(file, shareToken) {
        return this.getMediaHtml(file, { shareToken, isShare: true, lightboxAttr: true });
    }
};

// Initialize locale and translation load
TeleCloud.applyDocumentLocale(TeleCloud.lang);
if (typeof fetch === 'function' && typeof window !== 'undefined') {
    TeleCloud.translationsPromise = TeleCloud.loadTranslations(TeleCloud.lang);
}

// Export for Node unit tests without breaking classic browser builds
if (typeof module !== 'undefined' && module.exports) {
    module.exports = TeleCloud;
}

// Console welcome message
if (typeof window !== 'undefined') {
    (function() {
        const ascii = `
  ╔╦╗┌─┐┬  ┌─┐╔═╗┬  ┌─┐┬ ┬┌┬┐
   ║ ├┤ │  ├┤ ║  │  │ ││ │ ││
   ╩ └─┘┴─┘└─┘╚═╝┴─┘└─┘└─┘─┴┘
`;
        console.log(`%c${ascii}%cTeleCloud %c${TeleCloud.version} %c- Powered by %c@dabeecao`,
            "color: #3b82f6; font-weight: bold; font-family: monospace;",
            "color: #64748b; font-weight: bold;",
            "color: #3b82f6; font-weight: bold;",
            "color: #64748b;",
            "color: #3b82f6; font-weight: bold;"
        );
        console.log("%cJoin our Telegram group: %chttps://t.me/+p-d0qfGRbX4wNzJl", "color: #64748b;", "color: #3b82f6; text-decoration: underline;");
    })();
}
