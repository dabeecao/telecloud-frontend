export function createEpubReaderMixin({ isSingleShare = false } = {}) {
    return {
    openEpubViewer(file, isShare = false, shareToken = '') {
        this._transitioningChapter = false;
        this.epubViewer.show = true;
        this.epubViewer.file = file;
        this.epubViewer.loading = true;
        this.epubViewer.toc = [];
        this.epubViewer.sidebarOpen = false;
        this.epubViewer.fontSize = 100;
        this.epubViewer.pageProgress = 0;
        this.epubViewer.spine = [];
        this.epubViewer.currentChapter = 0;
        this.epubViewer.title = '';
        this.epubViewer.settingsOpen = false;
        
        // Restore theme & fontFamily
        let savedTheme = 'system';
        try { savedTheme = localStorage.getItem('epub-reader-theme') || 'system'; } catch(e) {}
        this.epubViewer.theme = savedTheme;

        let savedFontFamily = 'sans-serif';
        try { savedFontFamily = localStorage.getItem('epub-reader-font-family') || 'sans-serif'; } catch(e) {}
        this.epubViewer.fontFamily = savedFontFamily;
        
        const token = this.shareToken || this.token || shareToken || '';
        const hasShareToken = !!token;
        
        const metaUrl = hasShareToken
            ? (!isSingleShare && file.id ? `/s/${token}/file/${file.id}/epub/meta` : `/s/${token}/epub/meta`)
            : `/api/files/${file.id}/epub/meta`;
        
        const resourceBaseUrl = hasShareToken
            ? (!isSingleShare && file.id ? `/s/${token}/file/${file.id}/epub/resource` : `/s/${token}/epub/resource`)
            : `/api/files/${file.id}/epub/resource`;
        
        this.epubViewer.resourceBaseUrl = resourceBaseUrl;

        // Clean up previous
        if (window._epubBook) {
            try { window._epubBook.destroy(); } catch(e) {}
            window._epubBook = null;
            window._epubRendition = null;
        }

        this.$nextTick(() => {
            const area = document.getElementById('epub-viewer-area');
            if (area) area.innerHTML = '<iframe id="epub-iframe" class="w-full h-full border-0" sandbox="allow-same-origin" style="background:#fff"></iframe>';
            
            (async () => {
                try {
                    const res = await fetch(metaUrl, { credentials: 'same-origin' });
                    if (!res.ok) throw new Error('meta_fetch_failed');
                    const meta = await res.json();
                    
                    if (!this.epubViewer.show || !this.epubViewer.file || String(this.epubViewer.file.id) !== String(file.id) || this.epubViewer.file.filename !== file.filename) return;
                    
                    // Flatten TOC recursively and add indent levels + unique ids
                    const flattenToc = (items, level = 0) => {
                        let result = [];
                        items.forEach((item, idx) => {
                            result.push({
                                id: `toc-${level}-${idx}-${Math.random().toString(36).substr(2, 9)}`,
                                label: item.label,
                                href: item.href,
                                level: level
                            });
                            if (item.children && item.children.length > 0) {
                                result = result.concat(flattenToc(item.children, level + 1));
                            }
                        });
                        return result;
                    };
                    this.epubViewer.toc = flattenToc(meta.toc || []);
                    this.epubViewer.spine = meta.spine || [];
                    this.epubViewer.title = meta.title || file.filename;
                    
                    // Restore reading position
                    const savedChapter = file.id ? parseInt(localStorage.getItem(`epub-ch-${file.id}`) || '0') : 0;
                    this.epubViewer.currentChapter = Math.max(0, Math.min(savedChapter, this.epubViewer.spine.length - 1));
                    
                    this._loadEpubChapter(file, false, true);
                } catch (err) {
                    console.error('EPUB meta failed:', err);
                    if (this.epubViewer.file && String(this.epubViewer.file.id) === String(file.id) && this.epubViewer.file.filename === file.filename) {
                        this.showToast(this.t('err_loading_epub'), 'error');
                        this.epubViewer.show = false;
                        this.epubViewer.loading = false;
                    }
                }
            })();
        });
    },
    _normalizePath(p) {
        if (!p) return '';
        try { p = decodeURIComponent(p); } catch(e) {}
        p = p.replace(/\\/g, '/'); // normalize backslashes
        if (p.startsWith('./')) p = p.substring(2);
        p = p.replace(/\/+/g, '/');
        return p.trim();
    },
    _resolveRelativePath(base, relative) {
        if (relative.startsWith('/')) return relative.substring(1);
        if (relative.includes('://')) return relative;
        
        const baseParts = base.split('/');
        baseParts.pop(); // remove filename
        
        const relParts = relative.split('/');
        for (const part of relParts) {
            if (part === '.' || part === '') {
                continue;
            } else if (part === '..') {
                if (baseParts.length > 0) baseParts.pop();
            } else {
                baseParts.push(part);
            }
        }
        return baseParts.join('/');
    },
    _loadEpubChapter(file, startAtBottom = false, restoreScroll = false) {
        const chapter = this.epubViewer.spine[this.epubViewer.currentChapter];
        if (!chapter) return;
        
        this.epubViewer.loading = true;
        const iframe = document.getElementById('epub-iframe');
        if (!iframe) return;
        
        iframe.onload = () => {
            if (!this.epubViewer.show || !this.epubViewer.file || String(this.epubViewer.file.id) !== String(file.id) || this.epubViewer.file.filename !== file.filename) return;
            this.epubViewer.loading = false;
            this._transitioningChapter = false;
            this.applyEpubTheme();
            
            const win = iframe.contentWindow;
            const doc = iframe.contentDocument;
            
            // Intercept links inside the iframe
            doc.querySelectorAll('a').forEach(a => {
                a.addEventListener('click', (e) => {
                    const href = a.getAttribute('href');
                    if (!href) return;
                    
                    if (href.startsWith('http://') || href.startsWith('https://') || href.startsWith('mailto:') || href.startsWith('tel:')) {
                        e.preventDefault();
                        window.open(href, '_blank');
                        return;
                    }
                    
                    e.preventDefault();
                    const currentChapter = this.epubViewer.spine[this.epubViewer.currentChapter];
                    if (currentChapter) {
                        const resolvedHref = this._resolveRelativePath(currentChapter.href, href);
                        this.navigateToCfi(resolvedHref);
                    }
                });
            });

            // Restore/set scroll position
            if (startAtBottom) {
                try { win.scrollTo(0, doc.documentElement.scrollHeight || doc.body.scrollHeight || 999999); } catch(e) {}
            } else {
                const savedScroll = (restoreScroll && file.id) ? localStorage.getItem(`epub-scroll-${file.id}`) : null;
                if (savedScroll) {
                    try { win.scrollTo(0, parseInt(savedScroll)); } catch(e) {}
                    localStorage.removeItem(`epub-scroll-${file.id}`);
                } else {
                    win.scrollTo(0, 0);
                }
            }
            
            // Add scroll listener inside the iframe to save progress and auto-navigate chapters
            let lastScrollTime = 0;
            let lastScrollTop = win.scrollY || doc.documentElement.scrollTop || 0;
            
            win.addEventListener('scroll', () => {
                const scrollTop = win.scrollY || doc.documentElement.scrollTop || 0;
                const scrollHeight = doc.documentElement.scrollHeight || doc.body.scrollHeight || 0;
                const clientHeight = doc.documentElement.clientHeight || win.innerHeight || 0;
                
                const isScrollingUp = scrollTop < lastScrollTop;
                lastScrollTop = scrollTop;
                
                // Throttle progress saving
                const now = Date.now();
                if (now - lastScrollTime > 1000) {
                    this._saveEpubScroll();
                    lastScrollTime = now;
                }
            });


        };
        
        iframe.src = `${this.epubViewer.resourceBaseUrl}/${chapter.href}`;
        
        // Save reading position
        if (file.id) {
            try { localStorage.setItem(`epub-ch-${file.id}`, this.epubViewer.currentChapter); } catch(e) {}
        }
        
        // Update progress
        if (this.epubViewer.spine.length > 0) {
            this.epubViewer.pageProgress = Math.round(((this.epubViewer.currentChapter + 1) / this.epubViewer.spine.length) * 100);
        }
    },
    nextEpubChapter() {
        if (this.epubViewer.currentChapter < this.epubViewer.spine.length - 1) {
            this.epubViewer.currentChapter++;
            if (this.epubViewer.file && this.epubViewer.file.id) {
                try {
                    localStorage.setItem(`epub-ch-${this.epubViewer.file.id}`, this.epubViewer.currentChapter);
                    localStorage.removeItem(`epub-scroll-${this.epubViewer.file.id}`);
                } catch(e) {}
            }
            this._loadEpubChapter(this.epubViewer.file, false, false);
        }
    },
    prevEpubChapter(startAtBottom = false) {
        if (this.epubViewer.currentChapter > 0) {
            this.epubViewer.currentChapter--;
            if (this.epubViewer.file && this.epubViewer.file.id) {
                try {
                    localStorage.setItem(`epub-ch-${this.epubViewer.file.id}`, this.epubViewer.currentChapter);
                    localStorage.removeItem(`epub-scroll-${this.epubViewer.file.id}`);
                } catch(e) {}
            }
            this._loadEpubChapter(this.epubViewer.file, startAtBottom, false);
        }
    },
    _saveEpubScroll() {
        const iframe = document.getElementById('epub-iframe');
        if (iframe && iframe.contentWindow && this.epubViewer.file && this.epubViewer.file.id) {
            try { localStorage.setItem(`epub-scroll-${this.epubViewer.file.id}`, iframe.contentWindow.scrollY || iframe.contentDocument.documentElement.scrollTop || 0); } catch(e) {}
        }
    },
    navigateToCfi(href) {
        const fullHref = typeof href === 'string' ? href : (href && href.href ? href.href : '');
        const parts = fullHref.split('#');
        const rawBaseHref = parts[0];
        const fragment = parts[1] || '';
        
        const baseHref = this._normalizePath(rawBaseHref);
        
        const idx = this.epubViewer.spine.findIndex(s => {
            const spineHref = this._normalizePath(s.href);
            return spineHref === baseHref || spineHref.endsWith('/' + baseHref) || baseHref.endsWith('/' + spineHref);
        });
        
        if (idx >= 0) {
            this.epubViewer.currentChapter = idx;
            if (this.epubViewer.file && this.epubViewer.file.id) {
                try {
                    localStorage.setItem(`epub-ch-${this.epubViewer.file.id}`, this.epubViewer.currentChapter);
                    localStorage.removeItem(`epub-scroll-${this.epubViewer.file.id}`);
                } catch(e) {}
            }
            this._loadEpubChapter(this.epubViewer.file, false, false);
            if (fragment) {
                setTimeout(() => {
                    const iframe = document.getElementById('epub-iframe');
                    if (iframe && iframe.contentDocument) {
                        let el = iframe.contentDocument.getElementById(fragment);
                        if (!el) {
                            const els = iframe.contentDocument.getElementsByName(fragment);
                            if (els && els.length > 0) el = els[0];
                        }
                        if (el) el.scrollIntoView({ behavior: 'smooth' });
                    }
                }, 500);
            }
        }
        this.epubViewer.sidebarOpen = false;
    },
    applyEpubTheme() {
        const iframe = document.getElementById('epub-iframe');
        if (!iframe || !iframe.contentDocument) return;
        
        const doc = iframe.contentDocument;
        const win = iframe.contentWindow;
        const isDark = document.documentElement.classList.contains('dark');
        
        let themeKey = this.epubViewer.theme || 'system';
        if (themeKey === 'system') {
            themeKey = isDark ? 'dark' : 'light';
        }
        
        const EPUB_THEMES = {
            light: { bg: '#ffffff', fg: '#0f172a', scrollbarThumb: '#cbd5e1', scrollbarThumbHover: '#94a3b8' },
            dark: { bg: '#0f172a', fg: '#f1f5f9', scrollbarThumb: '#475569', scrollbarThumbHover: '#64748b' },
            sepia: { bg: '#f4ecd8', fg: '#433422', scrollbarThumb: '#cbbb97', scrollbarThumbHover: '#ab9c78' },
            cream: { bg: '#faf6ee', fg: '#2c2c2c', scrollbarThumb: '#d5c4b1', scrollbarThumbHover: '#c5b19b' },
            olive: { bg: '#e8f5e9', fg: '#1b4332', scrollbarThumb: '#a3cfad', scrollbarThumbHover: '#82ba8f' }
        };
        
        const theme = EPUB_THEMES[themeKey] || EPUB_THEMES.light;
        const bg = theme.bg;
        const fg = theme.fg;
        
        const FONT_FAMILIES = {
            'sans-serif': 'Inter, system-ui, -apple-system, sans-serif',
            'serif': 'Georgia, Cambria, "Times New Roman", serif',
            'monospace': 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            'dyslexic': '"Comic Sans MS", "Chalkboard SE", sans-serif'
        };
        const font = FONT_FAMILIES[this.epubViewer.fontFamily || 'sans-serif'] || FONT_FAMILIES['sans-serif'];
        
        let style = doc.getElementById('tc-epub-theme');
        if (!style) {
            style = doc.createElement('style');
            style.id = 'tc-epub-theme';
            doc.head.appendChild(style);
        }
        style.textContent = `
            body { background: ${bg} !important; color: ${fg} !important; font-size: ${this.epubViewer.fontSize}% !important; line-height: 1.6 !important; padding: 20px !important; max-width: 800px !important; margin: 0 auto !important; font-family: ${font} !important; }
            p, span, div, li, td, th, h1, h2, h3, h4, h5, h6 { color: ${fg} !important; font-family: ${font} !important; }
            a { color: #3b82f6 !important; }
            img, svg { max-width: 100% !important; height: auto !important; }
            
            /* Custom slim scrollbar inside iframe */
            ::-webkit-scrollbar {
                width: 8px;
                height: 8px;
            }
            ::-webkit-scrollbar-track {
                background: transparent;
            }
            ::-webkit-scrollbar-thumb {
                background: ${theme.scrollbarThumb};
                border-radius: 4px;
            }
            ::-webkit-scrollbar-thumb:hover {
                background: ${theme.scrollbarThumbHover};
            }
        `;
    },
    setEpubTheme(theme) {
        this.epubViewer.theme = theme;
        try { localStorage.setItem('epub-reader-theme', theme); } catch(e) {}
        this.applyEpubTheme();
    },
    setEpubFontFamily(fontFamily) {
        this.epubViewer.fontFamily = fontFamily;
        try { localStorage.setItem('epub-reader-font-family', fontFamily); } catch(e) {}
        this.applyEpubTheme();
    },
    getEpubThemeStyles() {
        const isDark = document.documentElement.classList.contains('dark');
        let themeKey = this.epubViewer.theme || 'system';
        if (themeKey === 'system') {
            themeKey = isDark ? 'dark' : 'light';
        }
        
        const EPUB_THEMES = {
            light: {
                bg: '#ffffff',
                fg: '#0f172a',
                headerBg: '#f8fafc',
                sidebarBg: '#f8fafc',
                footerBg: '#f8fafc',
                border: '#e2e8f0',
                hoverBg: 'rgba(15, 23, 42, 0.05)'
            },
            dark: {
                bg: '#0f172a',
                fg: '#f1f5f9',
                headerBg: '#1e293b',
                sidebarBg: '#1e293b',
                footerBg: '#1e293b',
                border: '#334155',
                hoverBg: 'rgba(241, 245, 249, 0.1)'
            },
            sepia: {
                bg: '#f4ecd8',
                fg: '#433422',
                headerBg: '#ebdcb9',
                sidebarBg: '#ebdcb9',
                footerBg: '#ebdcb9',
                border: '#decfa6',
                hoverBg: 'rgba(67, 52, 34, 0.08)'
            },
            cream: {
                bg: '#faf6ee',
                fg: '#2c2c2c',
                headerBg: '#f2eae0',
                sidebarBg: '#f2eae0',
                footerBg: '#f2eae0',
                border: '#e4d5c3',
                hoverBg: 'rgba(44, 44, 44, 0.06)'
            },
            olive: {
                bg: '#e8f5e9',
                fg: '#1b4332',
                headerBg: '#d4edda',
                sidebarBg: '#d4edda',
                footerBg: '#d4edda',
                border: '#c3e6cb',
                hoverBg: 'rgba(27, 67, 50, 0.08)'
            }
        };
        
        const theme = EPUB_THEMES[themeKey] || EPUB_THEMES.light;
        
        return `
            background-color: ${theme.bg};
            color: ${theme.fg};
            --epub-bg: ${theme.bg};
            --epub-fg: ${theme.fg};
            --epub-header-bg: ${theme.headerBg};
            --epub-sidebar-bg: ${theme.sidebarBg};
            --epub-footer-bg: ${theme.footerBg};
            --epub-border: ${theme.border};
            --epub-hover-bg: ${theme.hoverBg};
        `;
    },
    changeEpubFontSize(delta) {
        this.epubViewer.fontSize = Math.max(50, Math.min(250, this.epubViewer.fontSize + delta));
        this.applyEpubTheme();
    },
    nextEpubPage() { this.nextEpubChapter(); },
    prevEpubPage() { this.prevEpubChapter(); },
    closeEpubViewer() {
        // 1. Kill rAF immediately without triggering Alpine reactivity
        if (window._epubAutoScrollRaf) {
            cancelAnimationFrame(window._epubAutoScrollRaf);
            window._epubAutoScrollRaf = null;
        }
        // 2. Cancel any pending chapter transition timeouts
        this._transitioningChapter = false;
        // 3. Save scroll position while iframe is still alive
        try { this._saveEpubScroll(); } catch(e) {}
        // 4. Hide immediately to trigger the Alpine.js leaving transition
        this.epubViewer.show = false;
        this.epubViewer.autoScrollActive = false;
        // 5. Defer nuke and state reset to let transition complete cleanly
        setTimeout(() => {
            const iframe = document.getElementById('epub-iframe');
            if (iframe) { iframe.onload = null; iframe.src = 'about:blank'; }
            if (window._epubBook) {
                try { window._epubBook.destroy(); } catch(e) {}
                window._epubBook = null;
                window._epubRendition = null;
            }
            const area = document.getElementById('epub-viewer-area');
            if (area) area.innerHTML = '';
            this.epubViewer.file = null;
            this.epubViewer.toc = [];
            this.epubViewer.spine = [];
            this.epubViewer.settingsOpen = false;
        }, 400);
    },
    toggleEpubAutoScroll() {
        this.epubViewer.autoScrollActive = !this.epubViewer.autoScrollActive;
        if (this.epubViewer.autoScrollActive) {
            this.startEpubAutoScroll();
        } else {
            this.stopEpubAutoScroll();
        }
    },
    startEpubAutoScroll() {
        if (window._epubAutoScrollRaf) cancelAnimationFrame(window._epubAutoScrollRaf);
        const scrollLoop = () => {
            if (!this.epubViewer.show || !this.epubViewer.autoScrollActive) {
                this.epubViewer.autoScrollActive = false;
                if (window._epubAutoScrollRaf) {
                    cancelAnimationFrame(window._epubAutoScrollRaf);
                    window._epubAutoScrollRaf = null;
                }
                return;
            }
            // Skip scrolling while chapter is transitioning to avoid accessing a reloading iframe
            if (this._transitioningChapter) {
                window._epubAutoScrollRaf = requestAnimationFrame(scrollLoop);
                return;
            }
            try {
                const iframe = document.getElementById('epub-iframe');
                if (iframe && iframe.contentWindow && iframe.contentDocument && iframe.contentDocument.readyState === 'complete') {
                    iframe.contentWindow.scrollBy(0, Math.pow(this.epubViewer.autoScrollSpeed, 2) * 0.25);
                } else if (!iframe) {
                    this.stopEpubAutoScroll();
                    return;
                }
                // If iframe exists but not ready, just skip this frame
            } catch (e) {
                // Silently skip - iframe may be reloading during chapter transition
                if (!this.epubViewer.show) {
                    this.stopEpubAutoScroll();
                    return;
                }
            }
            window._epubAutoScrollRaf = requestAnimationFrame(scrollLoop);
        };
        window._epubAutoScrollRaf = requestAnimationFrame(scrollLoop);
    },
    stopEpubAutoScroll() {
        this.epubViewer.autoScrollActive = false;
        if (window._epubAutoScrollRaf) {
            cancelAnimationFrame(window._epubAutoScrollRaf);
            window._epubAutoScrollRaf = null;
        }
    },
    changeEpubAutoScrollSpeed(amount) {
        this.epubViewer.autoScrollSpeed = Math.max(1, Math.min(10, this.epubViewer.autoScrollSpeed + amount));
    },
    };
}
