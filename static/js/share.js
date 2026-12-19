/**
 * Entry bundle for public share pages: share.html and share_folder.html
 */
import Alpine from 'alpinejs';
import collapse from '@alpinejs/collapse';
import {
    silenceArtplayerLogs,
    initLazyObservers,
    ensureAudioPlayerLoaded,
    ensureVideoPlayerLoaded,
    ensurePrismLoaded,
    artplayerI18n,
    setupChapterDetection,
    buildArtplayerSubtitleSetting,
    applySubtitleStyles,
    buildSubtitleBackgroundSetting,
    buildSubtitleSizeSetting,
    buildSubtitleColorSetting,
} from './modules/loaders.js';
import {
    createMediaPlayerMixin,
    formatMediaTime,
    savePlaybackPosition,
    getSavedPlaybackPosition,
    clearPlaybackPosition,
} from './modules/media-player.js';
import { createImageLightboxMixin } from './modules/image-lightbox.js';
import { createComicReaderMixin } from './modules/comic-reader.js';
import { createEpubReaderMixin } from './modules/epub-reader.js';
import { createPdfViewerMixin } from './modules/pdf-viewer.js';
import { apiFetch } from './modules/api-client.js';

silenceArtplayerLogs();
initLazyObservers();
Alpine.plugin(collapse);
window.Alpine = Alpine;

function shareApp() {
    return {
        shareToken: '',
        showPrivacyModal: false,
        currentTheme: localStorage.getItem('theme') || 'system',
        currentTab: 'files',
        viewMode: localStorage.getItem('viewMode') || 'list',
        toggleViewMode() {
            this.viewMode = this.viewMode === 'list' ? 'grid' : 'list';
            localStorage.setItem('viewMode', this.viewMode);
        },
        sortBy: 'name',
        sortOrder: 'asc',
        isLoading: false, 
        isRefreshing: false,
        isPreparingDownload: false,
        batchDownload: {
            active: false,
            total: 0,
            current: 0,
            error: false
        },
        lang: TeleCloud.lang,
        toastModal: { show: false, message: '', type: 'success', persistent: false },
        showToast(msg, type = 'success', duration = 3500) {
            if (this.toastTimeout) clearTimeout(this.toastTimeout);
            this.toastModal = { show: true, message: msg, type: type, persistent: duration === 0 };
            if (duration > 0) {
                this.toastTimeout = setTimeout(() => { this.toastModal.show = false; }, duration);
            }
        },
        t(key, params) { return TeleCloud.t(key, params, this.lang); },
        formatBytes(b, d) { return TeleCloud.formatBytes(b, d); },
        formatDate(d) { return TeleCloud.formatDate(d, this.lang); },
        getFileTypeData(f) { return TeleCloud.getFileTypeData(f); },
        parseMarkdown(t) { return TeleCloud.parseMarkdown(t); },
        async toggleLang() { 
            this.lang = await TeleCloud.toggleLang();
        },
        async setLang(code) {
            this.lang = await TeleCloud.setLang(code);
        },
        
        startDownload(fileId) {
            this.isPreparingDownload = true;
            document.cookie = "dl_started=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
            const iframe = document.createElement('iframe');
            iframe.style.display = 'none';
            iframe.src = `/s/${this.shareToken}/file/${fileId}/dl`;
            document.body.appendChild(iframe);
            let checkCookie = setInterval(() => {
                if (document.cookie.includes('dl_started=1')) {
                    clearInterval(checkCookie);
                    this.isPreparingDownload = false;
                    document.cookie = "dl_started=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
                    setTimeout(() => iframe.remove(), 2000); 
                }
            }, 500);
            setTimeout(() => {
                if (this.isPreparingDownload) {
                    clearInterval(checkCookie);
                    this.isPreparingDownload = false;
                    iframe.remove();
                }
            }, 15000);
        },


        async downloadSelectedBatch() {
            const fileIdsToDownload = this.selectedIds.map(Number).filter(id => {
                const f = this.files.find(file => file.id === id);
                return f && !f.is_folder;
            });
            if (fileIdsToDownload.length === 0) {
                this.showToast(this.t('toast_only_files'), 'error');
                return;
            }
            if (this.selectedIds.length !== fileIdsToDownload.length) {
                this.showToast(this.t('toast_skipped_folders'));
            }

            // Start Batch Download UX
            this.batchDownload.active = true;
            this.batchDownload.total = fileIdsToDownload.length;
            this.batchDownload.current = 0;

            for (let i = 0; i < fileIdsToDownload.length; i++) {
                this.batchDownload.current = i + 1;
                const fileId = fileIdsToDownload[i];
                
                const iframe = document.createElement('iframe');
                iframe.style.display = 'none';
                iframe.src = `/s/${this.shareToken}/file/${fileId}/dl`;
                document.body.appendChild(iframe);
                
                // Cleanup iframe after some time
                setTimeout(() => iframe.remove(), 30000);

                if (i < fileIdsToDownload.length - 1) {
                    // Small delay to allow browser to handle multiple downloads
                    await new Promise(resolve => setTimeout(resolve, 2000));
                }
            }

            // End Batch Download UX
            setTimeout(() => {
                this.batchDownload.active = false;
                this.showToast(this.t('toast_dl_started'), 'success');
            }, 2000);

            this.selectedIds = [];
        },

        files: [], 
        totalSize: 0,
        searchQuery: '',
        currentPage: 1,
        itemsPerPage: 30,
        get imageFiles() {
            const imgExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'heic', 'heif'];
            return this.filteredFiles.filter(f => !f.is_folder && imgExts.includes(f.filename.split('.').pop().toLowerCase()));
        },
        get filteredFiles() {
            let results = [...this.files];
            if (this.searchQuery.trim() !== '') {
                const query = this.searchQuery.toLowerCase();
                results = results.filter(f => f.filename.toLowerCase().includes(query));
            }

            return results.sort((a, b) => {
                if (a.is_folder && !b.is_folder) return -1;
                if (!a.is_folder && b.is_folder) return 1;

                if (this.sortBy === 'name') {
                    const order = this.sortOrder === 'asc' ? 1 : -1;
                    return a.filename.localeCompare(b.filename, undefined, { numeric: true, sensitivity: 'base' }) * order;
                }

                let valA, valB;
                if (this.sortBy === 'date') {
                    valA = new Date(a.created_at).getTime() || 0;
                    valB = new Date(b.created_at).getTime() || 0;
                } else if (this.sortBy === 'size') {
                    valA = a.size || 0;
                    valB = b.size || 0;
                }

                if (valA < valB) return this.sortOrder === 'asc' ? -1 : 1;
                if (valA > valB) return this.sortOrder === 'asc' ? 1 : -1;
                return 0;
            });
        },
        toggleSort(field) {
            if (this.sortBy === field) {
                this.sortOrder = this.sortOrder === 'asc' ? 'desc' : 'asc';
            } else {
                this.sortBy = field;
                this.sortOrder = 'asc';
            }
        },
        get totalPages() {
            return Math.ceil(this.filteredFiles.length / this.itemsPerPage) || 1;
        },
        get displayedFiles() {
            const start = (this.currentPage - 1) * this.itemsPerPage;
            const end = start + this.itemsPerPage;
            return this.filteredFiles.slice(start, end);
        },
        get isOnlyFoldersSelected() {
            if (this.selectedIds.length === 0) return false;
            return this.selectedIds.every(id => {
                const f = this.files.find(file => file.id === Number(id));
                return f && f.is_folder;
            });
        },
        currentPath: '/', 
        openMenuId: null,
        selectedIds: [], 

        plyrInstance: null,
        imageViewer: { 
            show: false, 
            src: '', 
            filename: '', 
            currentFile: null, 
            isSlideshow: false, 
            slideshowInterval: null, 
            slideshowSpeed: 5000, 
            slideshowFiles: [], 
            slideshowIndex: 0,
            transitionDirection: 'next'
        },
        lightboxLoading: false,
        lightboxZoomed: false,
        lightboxControlsVisible: true,
        lightboxControlsTimeout: null,
        resetLightboxControlsTimeout() {
            this.lightboxControlsVisible = true;
            if (this.lightboxControlsTimeout) {
                clearTimeout(this.lightboxControlsTimeout);
            }
            this.lightboxControlsTimeout = setTimeout(() => {
                if (this.imageViewer.show) {
                    this.lightboxControlsVisible = false;
                }
            }, 3000);
        },
        comicViewer: { show: false, file: null, pages: [], pageUrls: [], currentPageIndex: 0, loading: false, fitMode: 'height', pageLoading: false, scrollMode: 'page', autoScrollActive: false, autoScrollSpeed: 2, settingsOpen: false, direction: 'ltr', viewMode: 'single', filter: 'none', zoomActive: false, touchStartX: 0, touchStartY: 0 },
        epubViewer: { show: false, file: null, loading: false, sidebarOpen: false, toc: [], fontSize: 100, pageProgress: 0, scrollMode: 'scrolled', autoScrollActive: false, autoScrollSpeed: 2, settingsOpen: false, spine: [], resourceBaseUrl: '', currentChapter: 0, title: '', theme: 'system', fontFamily: 'sans-serif' },
        pdfViewer: { show: false, file: null, loading: false, sidebarOpen: false, toc: [], zoom: 100, pageProgress: 0, settingsOpen: false, currentPage: 1, numPages: 0, darkModeFilter: false, pageLoading: false, autoScrollActive: false, autoScrollSpeed: 2, scrollMode: 'page' },
        fileInfoModal: { show: false, file: null, typeName: '', ext: '', svgIcon: '', bgColor: '', isMedia: false, mediaHtml: '', isLarge: false, isPreviewLoading: false, needsLoad: false, tooLarge: false, bypassWarning: false, unsupportedMedia: false },
        mediaPlayerModal: {
            show: false,
            file: null,
            isAudio: false,
            isPlaying: false,
            minimized: false,
            x: null,
            y: null,
            playlist: [],
            playlistIndex: -1,
            playlistOpen: false,
            bubbleMode: false,
            isDragging: false,
            repeatMode: localStorage.getItem('tc-media-repeat') || 'all',
            shuffleMode: localStorage.getItem('tc-media-shuffle') === 'true',
            resumePrompt: { show: false, time: 0, timeLabel: '', fileId: null },
        },
        contextMenu: { show: false, x: 0, y: 0, file: null },
        
        init() { 
            this.$watch('imageViewer.show', value => {
                if (!value) {
                    this.stopSlideshow();
                    this.imageViewer.isSlideshow = false;
                    this.imageViewer.slideshowFiles = [];
                    this.imageViewer.currentFile = null;
                    this.lightboxZoomed = false;
                    if (this.lightboxControlsTimeout) {
                        clearTimeout(this.lightboxControlsTimeout);
                        this.lightboxControlsTimeout = null;
                    }
                    this.lightboxControlsVisible = true;
                } else {
                    this.resetLightboxControlsTimeout();
                }
            });

            this.$watch('imageViewer.src', () => {
                this.lightboxZoomed = false;
            });

            this.$watch('mediaPlayerModal.minimized', value => {
                if (!value) {
                    this.mediaPlayerModal.x = null;
                    this.mediaPlayerModal.y = null;
                }
                if (this.playerInstance) {
                    setTimeout(() => {
                        try { this.playerInstance.resize(); } catch(e){}
                    }, 350);
                }
            });

            this.$watch('mediaPlayerModal.bubbleMode', value => {
                if (!value && this.mediaPlayerModal.minimized) {
                    if (this.mediaPlayerModal.x !== null && this.mediaPlayerModal.y !== null) {
                        const screenWidth = window.innerWidth;
                        const screenHeight = window.innerHeight;
                        const cardWidth = screenWidth >= 768 ? 380 : Math.min(screenWidth - 32, 340);
                        const cardHeight = this.mediaPlayerModal.playlistOpen ? 420 : 280;
                        
                        let newX = this.mediaPlayerModal.x;
                        let newY = this.mediaPlayerModal.y;
                        
                        if (newX + cardWidth > screenWidth - 10) {
                            newX = screenWidth - cardWidth - 10;
                        }
                        if (newX < 10) {
                            newX = 10;
                        }
                        
                        if (newY + cardHeight > screenHeight - 10) {
                            newY = screenHeight - cardHeight - 10;
                        }
                        if (newY < 10) {
                            newY = 10;
                        }
                        
                        this.mediaPlayerModal.x = newX;
                        this.mediaPlayerModal.y = newY;
                    }
                }
            });

            this.shareToken = this.$refs.token ? this.$refs.token.textContent.trim() : '';
            window.addEventListener('tc-render-pdf-page', (e) => {
                if (this.pdfViewer && this.pdfViewer.show && this.pdfViewer.scrollMode === 'continuous') {
                    this.renderPdfContinuousPage(e.detail.pageNum);
                }
            });

            window.addEventListener('tc-translations-loaded', (e) => {
                this.lang = '';
                this.$nextTick(() => { this.lang = e.detail.lang; });
            });

            window.addEventListener('online', () => this.showToast(this.t('you_are_online'), 'success'));
            window.addEventListener('offline', () => this.showToast(this.t('you_are_offline'), 'error', 0));

            // Anti-Lost Floating Boundary on screen resize/rotate
            window.addEventListener('resize', () => {
                if (this.mediaPlayerModal.show && this.mediaPlayerModal.minimized && this.mediaPlayerModal.x !== null) {
                    const screenWidth = window.innerWidth;
                    const screenHeight = window.innerHeight;
                    const playerWidth = 340; // minimum width
                    const playerHeight = 260; // approximate height
                    let newX = this.mediaPlayerModal.x;
                    let newY = this.mediaPlayerModal.y;
                    if (newX > screenWidth - playerWidth - 10) newX = screenWidth - playerWidth - 10;
                    if (newX < 10) newX = 10;
                    if (newY > screenHeight - playerHeight - 10) newY = screenHeight - playerHeight - 10;
                    if (newY < 10) newY = 10;
                    this.mediaPlayerModal.x = newX;
                    this.mediaPlayerModal.y = newY;
                }
            });

            // Unified Keyboard Shortcuts (Escape, Search /, Ctrl/Cmd+K, Media Player)
            window.addEventListener('keydown', (e) => {
                const key = e.key;
                const activeEl = document.activeElement;
                const isTyping = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable);

                if (key === 'Escape') {
                    if (this.contextMenu?.show) { this.closeContextMenu(); return; }
                    if (this.showPrivacyModal) { this.showPrivacyModal = false; return; }
                    if (this.imageViewer?.show) { this.imageViewer.show = false; return; }
                    if (this.comicViewer?.show) { this.closeComicViewer(); return; }
                    if (this.epubViewer?.show) { this.closeEpubViewer(); return; }
                    if (this.pdfViewer?.show) { this.closePdfViewer(); return; }
                    if (this.fileInfoModal?.show) { this.closeFileInfoModal(); return; }
                }

                const hasModalOpen = this.imageViewer?.show || this.comicViewer?.show || this.epubViewer?.show ||
                    this.pdfViewer?.show || this.fileInfoModal?.show || this.showPrivacyModal ||
                    (this.mediaPlayerModal?.show && !this.mediaPlayerModal.minimized);
                if (((key === '/' && !isTyping) || ((e.ctrlKey || e.metaKey) && key.toLowerCase() === 'k')) && !hasModalOpen) {
                    if (this.$refs.searchInput) {
                        e.preventDefault();
                        this.$refs.searchInput.focus();
                        this.$refs.searchInput.select();
                        return;
                    }
                }

                if (!this.mediaPlayerModal.show) return;
                if (isTyping) {
                    return;
                }
                if (key === 'n' || key === 'N') {
                    e.preventDefault();
                    this.playNextTrack();
                } else if (key === 'p' || key === 'P') {
                    e.preventDefault();
                    this.playPrevTrack();
                }
                if (this.mediaPlayerModal.isAudio && this.plyrInstance) {
                    if (key === ' ' || key === 'k') {
                        e.preventDefault();
                        this.plyrInstance.togglePlay();
                    } else if (key === 'ArrowLeft') {
                        e.preventDefault();
                        this.plyrInstance.rewind(5);
                    } else if (key === 'ArrowRight') {
                        e.preventDefault();
                        this.plyrInstance.forward(5);
                    } else if (key === 'ArrowUp') {
                        e.preventDefault();
                        this.plyrInstance.volume = Math.min(1, this.plyrInstance.volume + 0.05);
                    } else if (key === 'ArrowDown') {
                        e.preventDefault();
                        this.plyrInstance.volume = Math.max(0, this.plyrInstance.volume - 0.05);
                    }
                } else if (!this.mediaPlayerModal.isAudio && this.playerInstance) {
                    if (key === ' ' || key === 'k') {
                        e.preventDefault();
                        this.playerInstance.toggle();
                    } else if (key === 'ArrowLeft') {
                        e.preventDefault();
                        this.playerInstance.backward = 5;
                    } else if (key === 'ArrowRight') {
                        e.preventDefault();
                        this.playerInstance.forward = 5;
                    } else if (key === 'ArrowUp') {
                        e.preventDefault();
                        this.playerInstance.volume = Math.min(1, this.playerInstance.volume + 0.05);
                    } else if (key === 'ArrowDown') {
                        e.preventDefault();
                        this.playerInstance.volume = Math.max(0, this.playerInstance.volume - 0.05);
                    }
                }
            });

            TeleCloud.initTheme('system');

            this.fetchFiles(false);

            // Fade out preloader once translations are ready and Alpine has finished loading the initial view
            this.$nextTick(() => {
                TeleCloud.waitForTranslations(1500).then(() => {
                    setTimeout(() => {
                        const preloader = document.getElementById('app-preloader');
                        if (preloader) {
                            preloader.classList.add('preloader-hidden');
                            setTimeout(() => preloader.remove(), 400);
                        }
                        document.body.classList.remove('preloader-active');
                    }, 100);
                });
            });
        },
        openContextMenu(e, file) {
            if (!file || file.is_folder) return; 
            this.contextMenu.file = file;
            let x = e.clientX; let y = e.clientY;
            if (window.innerWidth - x < 210) x = window.innerWidth - 210;
            if (window.innerHeight - y < 250) y = window.innerHeight - 250;
            this.contextMenu.x = x;
            this.contextMenu.y = y;
            this.contextMenu.show = true;
        },
        closeContextMenu() { this.contextMenu.show = false; },
        getBreadcrumbs() { return this.currentPath === '/' ? [] : this.currentPath.split('/').filter(Boolean); },
        navigateToFolder(folderName) { if (this.isLoading || this.isRefreshing) return; this.currentPath = this.currentPath === '/' ? '/' + folderName : this.currentPath + '/' + folderName; this.fetchFiles(); },
        navigateToIndex(index) { if (this.isLoading || this.isRefreshing) return; this.currentPath = '/' + this.getBreadcrumbs().slice(0, index + 1).join('/'); this.fetchFiles(); },
        navigateTo(path) { if (this.isLoading || this.isRefreshing) return; this.currentPath = path; this.fetchFiles(); },
        async fetchFiles(silentLoad = false) {
            if (this.isLoading || this.isRefreshing) return;
            const startTime = Date.now();
            if (!silentLoad && (!this.files || this.files.length === 0)) { this.isLoading = true; } else { this.isRefreshing = true; }
            try {
                const res = await apiFetch(`/s/${this.shareToken}/api/files?path=${encodeURIComponent(this.currentPath)}`, { skipAuthRedirect: true });
                const data = await res.json();
                this.files = data.files || [];
                this.totalSize = data.total_size || 0;
                this.selectedIds = this.selectedIds.filter(id => this.files.some(f => f.id === id));
                if (!silentLoad) { this.searchQuery = ''; this.currentPage = 1; } else { if (this.currentPage > this.totalPages) this.currentPage = Math.max(1, this.totalPages); }
            } catch (e) { console.error('Fetch error', e); } finally { 
                const elapsed = Date.now() - startTime;
                if (elapsed < 500 && this.isRefreshing) await new Promise(r => setTimeout(r, 500 - elapsed));
                this.isLoading = false; this.isRefreshing = false; 
            }
        },
        
        closeFileInfoModal() {
            this.fileInfoModal.show = false;
            if (this.playerInstance) {
                try {
                    this.playerInstance.destroy();
                } catch(e) {
                    console.error("Error destroying player:", e);
                }
                this.playerInstance = null;
            }
            if (this.plyrInstance) { this.plyrInstance.destroy(); this.plyrInstance = null; }
            setTimeout(() => { if (!this.fileInfoModal.show) { this.fileInfoModal.isMedia = false; this.fileInfoModal.mediaHtml = ''; this.fileInfoModal.isLarge = false; this.fileInfoModal.isPreviewLoading = false; this.fileInfoModal.needsLoad = false; this.fileInfoModal.tooLarge = false; this.fileInfoModal.bypassWarning = false; this.fileInfoModal.unsupportedMedia = false; } }, 300);
        },
        ...createMediaPlayerMixin({ isShare: true }),
        ...createImageLightboxMixin(),
        ...createComicReaderMixin(),
        ...createEpubReaderMixin(),
        ...createPdfViewerMixin(),
        async showFileInfo(file) {
            if (file.is_folder) return;
            const typeData = this.getFileTypeData(file.filename);
            const ext = file.filename.split('.').pop().toLowerCase();
            const imgExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'heic', 'heif'];
            const videoExts = ['mp4', 'webm', 'ogg', 'mov', 'mkv', 'ogv', '3gp', 'flv', 'wmv'];
            const audioExts = ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'opus', 'oga', 'aac', 'm4b'];
            const textExts = ['txt', 'md', 'log', 'json', 'js', 'py', 'go', 'html', 'css', 'yml', 'yaml', 'sql', 'sh', 'conf', 'ini', 'c', 'cpp', 'h', 'hpp', 'cs', 'java', 'rb', 'rs', 'swift'];
            const isComicOrEpubOrPdf = (typeData.n === 'type_comic' || typeData.n === 'type_epub' || typeData.n === 'type_pdf');
            const isTooLarge = (imgExts.includes(ext) && file.size > 50 * 1024 * 1024) || 
                               (isComicOrEpubOrPdf && file.size > 150 * 1024 * 1024) || 
                               (textExts.includes(ext) && file.size > 10 * 1024 * 1024);
            
            const mimeTypes = { 
                'mp4': 'video/mp4', 'webm': 'video/webm', 'ogg': 'video/ogg', 'ogv': 'video/ogg',
                'mov': 'video/mp4', 'mkv': 'video/webm', 'mp3': 'audio/mpeg', 'wav': 'audio/wav', 
                'flac': 'audio/flac', 'm4a': 'audio/mp4', 'opus': 'audio/ogg', 'oga': 'audio/ogg',
                'aac': 'audio/aac', 'm4b': 'audio/mp4'
            };
            let isMedia = false;
            let mediaHtml = '';
            let isLarge = false;
            mediaHtml = TeleCloud.getMediaHtml(file, { isShare: true, shareToken: this.shareToken });
            if (mediaHtml) {
                isMedia = true;
                isLarge = true; // Make media modals larger by default
            } else if (textExts.includes(ext)) {
                this.fileInfoModal = { show: true, file: file, typeName: typeData.n, ext: typeData.ext || '', svgIcon: typeData.i, bgColor: typeData.c, isMedia: false, mediaHtml: '', isLarge: true, isPreviewLoading: false, needsLoad: false, tooLarge: isTooLarge, bypassWarning: false, unsupportedMedia: false };
                
                if (isTooLarge) {
                    // Handled by tooLarge property
                } else {
                    this.fileInfoModal.needsLoad = true;
                }
                return;
            }
            
            const isUnsupportedMkv = (TeleCloud.isAppleDevice() && ext === 'mkv');
            this.fileInfoModal = { show: true, file: file, typeName: typeData.n, ext: typeData.ext || '', svgIcon: typeData.i, bgColor: typeData.c, isMedia: isMedia, mediaHtml: mediaHtml, isLarge: isLarge, isPreviewLoading: false, tooLarge: isTooLarge, bypassWarning: false, unsupportedMedia: isUnsupportedMkv };
        },
        async loadFilePreview() {
            this.fileInfoModal.needsLoad = false;
            const file = this.fileInfoModal.file;
            const ext = file.filename.split('.').pop().toLowerCase();
            const streamUrl = `/s/${this.shareToken}/file/${file.id}/stream`;
            const langMap = { 'js': 'javascript', 'json': 'json', 'py': 'python', 'go': 'go', 'html': 'markup', 'css': 'css', 'yml': 'yaml', 'yaml': 'yaml', 'sql': 'sql', 'sh': 'bash', 'md': 'markdown' };

            this.fileInfoModal.isPreviewLoading = true;
            this.fileInfoModal.isMedia = false;

            try {
                const response = await apiFetch(streamUrl, { headers: { 'Range': 'bytes=0-262144' }, skipAuthRedirect: true });
                if (!response.ok && response.status !== 206) throw new Error("Failed to fetch");
                const content = await response.text();
                
                let mediaHtml = '';
                if (ext === 'md') {
                    mediaHtml = `<div class="text-preview-container markdown-preview !max-h-[70vh] overflow-auto shadow-inner">${this.parseMarkdown(content)}</div>`;
                } else {
                    const lang = langMap[ext] || 'none';
                    mediaHtml = `<div class="text-preview-container !max-h-[70vh] overflow-auto bg-slate-900 shadow-inner relative"><pre class="!m-0 !p-4 !bg-transparent !overflow-visible"><code class="language-${lang} !whitespace-pre !word-break-normal">${content.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code></pre></div>`;
                }
                this.fileInfoModal.mediaHtml = mediaHtml;
                this.fileInfoModal.isMedia = true;
                
                if (ext !== 'md') {
                    ensurePrismLoaded().then(() => {
                        setTimeout(() => window.Prism.highlightAllUnder(document.querySelector('#media-preview-container')), 50);
                    });
                }
            } catch (e) {
                console.error("Preview failed", e);
                this.fileInfoModal.mediaHtml = `<div class="p-4 text-center text-red-500 text-sm">${this.t('preview_error')}</div>`;
                this.fileInfoModal.isMedia = true;
            } finally {
                this.fileInfoModal.isPreviewLoading = false;
            }
        }
    }
}

function shareFileApp() {
    return {
        lang: TeleCloud.lang,
        showPrivacyModal: false,
        currentTheme: localStorage.getItem('theme') || 'system',
        token: '',
        id: '',
        filename: '',
        typeKey: '',
        typeExt: '',
        isMedia: false,
        showTextPreviewPrompt: false,
        tooLarge: false,
        bypassWarning: false,
        isPreviewLoading: false,
        unsupportedMedia: false,
        textPreviewHtml: '',
        imageViewer: { show: false, src: '', filename: '' },
        lightboxLoading: false,
        comicViewer: { show: false, file: null, pages: [], pageUrls: [], currentPageIndex: 0, loading: false, fitMode: 'height', pageLoading: false, scrollMode: 'page', autoScrollActive: false, autoScrollSpeed: 2, settingsOpen: false, direction: 'ltr', viewMode: 'single', filter: 'none', zoomActive: false, touchStartX: 0, touchStartY: 0 },
        epubViewer: { show: false, file: null, loading: false, sidebarOpen: false, toc: [], fontSize: 100, pageProgress: 0, scrollMode: 'scrolled', autoScrollActive: false, autoScrollSpeed: 2, settingsOpen: false, spine: [], resourceBaseUrl: '', currentChapter: 0, title: '', theme: 'system', fontFamily: 'sans-serif' },
        pdfViewer: { show: false, file: null, loading: false, sidebarOpen: false, toc: [], zoom: 100, pageProgress: 0, settingsOpen: false, currentPage: 1, numPages: 0, darkModeFilter: false, pageLoading: false, autoScrollActive: false, autoScrollSpeed: 2, scrollMode: 'page' },
        toastModal: { show: false, message: '', type: 'success', persistent: false },
        toastTimeout: null,
        resumePrompt: { show: false, time: 0, timeLabel: '', key: '' },
        
        t(key, params) { return TeleCloud.t(key, params || {}, this.lang); },
        confirmResumePlayback() {
            const prompt = this.resumePrompt;
            if (!prompt?.show) return;
            const targetTime = prompt.time;
            this.resumePrompt = { show: false, time: 0, timeLabel: '', key: '' };
            const p = this.playerInstance;
            if (!p) return;
            try { p.currentTime = targetTime; } catch (e) {}
            try {
                const playRes = p.play?.();
                if (playRes && typeof playRes.catch === 'function') playRes.catch(() => {});
            } catch (e) {}
        },
        restartFromBeginning() {
            const key = this.resumePrompt?.key || `share-${this.token}`;
            this.resumePrompt = { show: false, time: 0, timeLabel: '', key: '' };
            clearPlaybackPosition(key);
            const p = this.playerInstance;
            if (!p) return;
            try { p.currentTime = 0; } catch (e) {}
            try {
                const playRes = p.play?.();
                if (playRes && typeof playRes.catch === 'function') playRes.catch(() => {});
            } catch (e) {}
        },
        dismissResumePrompt() {
            this.resumePrompt = { show: false, time: 0, timeLabel: '', key: '' };
        },
        async toggleLang() { this.lang = await TeleCloud.toggleLang(); },
        async setLang(code) { this.lang = await TeleCloud.setLang(code); },
        
        showToast(msg, type = 'success', duration = 3500) {
            if (this.toastTimeout) clearTimeout(this.toastTimeout);
            this.toastModal = { show: true, message: msg, type: type, persistent: duration === 0 };
            if (duration > 0) {
                this.toastTimeout = setTimeout(() => { this.toastModal.show = false; }, duration);
            }
        },

        openImageViewer(src, filename) { 
            if (this.imageViewer.src === src) {
                this.imageViewer.show = true;
                return;
            }
            this.lightboxLoading = true;
            this.imageViewer = { show: true, src, filename }; 
        },
        ...createComicReaderMixin({ isSingleShare: true }),
        ...createEpubReaderMixin({ isSingleShare: true }),
        ...createPdfViewerMixin({ isSingleShare: true }),
        init() {
            window.addEventListener('tc-render-pdf-page', (e) => {
                if (this.pdfViewer && this.pdfViewer.show && this.pdfViewer.scrollMode === 'continuous') {
                    this.renderPdfContinuousPage(e.detail.pageNum);
                }
            });

            window.addEventListener('tc-translations-loaded', (e) => {
                this.lang = '';
                this.$nextTick(() => { this.lang = e.detail.lang; });
            });
            window.addEventListener('online', () => this.showToast(this.t('you_are_online'), 'success'));
            window.addEventListener('offline', () => this.showToast(this.t('you_are_offline'), 'error', 0));
            TeleCloud.initTheme('system');

            this.$nextTick(() => {
                const tokenEl = this.$refs.token;
                const sizeEl = this.$refs.size;
                const thumbEl = this.$refs.hasThumb;
                const nameEl = document.getElementById('raw-filename');
                
                if (!tokenEl || !nameEl) return;

                this.token = tokenEl.textContent.trim();
                const rawSize = parseInt(sizeEl ? sizeEl.textContent : '0') || 0;
                const hasThumb = (thumbEl ? thumbEl.textContent.trim() : '') === 'true' || (thumbEl ? thumbEl.textContent.trim() : '') === '1';
                this.filename = nameEl.textContent.trim();
                
                const ext = this.filename.split('.').pop().toLowerCase();
                this.unsupportedMedia = (TeleCloud.isAppleDevice() && ext === 'mkv');
                const streamUrl = `/s/${this.token}/stream`;
                
                const result = TeleCloud.getFileTypeData(this.filename);
                const container = document.getElementById('file-icon-container');
                if (container) {
                    container.className = 'w-24 h-24 rounded-[2rem] flex items-center justify-center shadow-inner mb-6 transition-all duration-300 ' + result.c;
                    container.innerHTML = result.i.replace('text-2xl', 'text-5xl');
                }
                this.typeKey = result.n;
                this.typeExt = result.ext || '';

                const imgExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'heic', 'heif'];
                const videoExts = ['mp4', 'webm', 'ogg', 'mov', 'mkv', 'ogv', '3gp', 'flv', 'wmv'];
                const audioExts = ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'opus', 'oga', 'aac', 'm4b'];
                const textExts = ['txt', 'md', 'log', 'json', 'js', 'py', 'go', 'html', 'css', 'yml', 'yaml', 'sql', 'sh', 'conf', 'ini', 'c', 'cpp', 'h', 'hpp', 'cs', 'java', 'rb', 'rs', 'swift'];
                const isComicOrEpubOrPdf = (result.n === 'type_comic' || result.n === 'type_epub' || result.n === 'type_pdf');
                this.tooLarge = (imgExts.includes(ext) && rawSize > 50 * 1024 * 1024) || 
                                (isComicOrEpubOrPdf && rawSize > 150 * 1024 * 1024) || 
                                (textExts.includes(ext) && rawSize > 10 * 1024 * 1024);

                const mediaInjectedContent = document.getElementById('media-injected-content');
                const idEl = this.$refs.id;
                const rawId = idEl ? idEl.textContent.trim() : '';
                this.id = rawId;

                let injectedHtml = TeleCloud.getShareMediaHtml({ id: rawId, filename: this.filename, size: rawSize, has_thumb: hasThumb }, this.token);

                if (injectedHtml) {
                    this.isMedia = true;
                    if (mediaInjectedContent) mediaInjectedContent.innerHTML = injectedHtml;
                } else if (textExts.includes(ext)) {
                    this.isMedia = true;
                    this.showTextPreviewPrompt = true;
                    this.loadTextPreview = () => {
                        if (this.isPreviewLoading) return;
                        this.isPreviewLoading = true;
                        apiFetch(streamUrl, { headers: { 'Range': 'bytes=0-262144' }, skipAuthRedirect: true })
                            .then(r => r.text())
                            .then(content => {
                                const langMap = {
                                    'js': 'javascript', 'json': 'json', 'py': 'python', 'go': 'go', 
                                    'html': 'markup', 'css': 'css', 'yml': 'yaml', 'yaml': 'yaml',
                                    'sql': 'sql', 'sh': 'bash', 'md': 'markdown', 'c': 'clike', 'cpp': 'clike',
                                    'h': 'clike', 'hpp': 'clike', 'cs': 'clike', 'java': 'java', 'rb': 'ruby',
                                    'rs': 'rust', 'swift': 'swift'
                                };
                                const langClass = 'language-' + (langMap[ext] || 'none');
                                const escaped = content.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                                this.textPreviewHtml = `<div class='w-full max-h-[70vh] overflow-auto rounded-2xl bg-slate-900 text-left relative shadow-inner border border-white/5'><pre class='!m-0 !p-5 !bg-transparent !overflow-visible'><code class='${langClass} !whitespace-pre !word-break-normal'>${escaped}</code></pre></div>`;
                                this.showTextPreviewPrompt = false;
                                this.$nextTick(() => {
                                    ensurePrismLoaded().then(() => {
                                        window.Prism.highlightAllUnder(document.querySelector('#media-preview-container'));
                                    });
                                });
                            })
                            .catch(err => {
                                this.textPreviewHtml = `<div class='p-6 text-center text-red-500'><i class='fa-solid fa-circle-exclamation text-4xl mb-3'></i><p class='text-sm'>${TeleCloud.t('preview_error')}</p></div>`;
                                this.showTextPreviewPrompt = false;
                            })
                            .finally(() => { this.isPreviewLoading = false; });
                    };
                }

                if (this.isMedia) {
                    const mainCard = document.getElementById('main-card');
                    const contentGrid = document.getElementById('main-content-grid');
                    const iconContainer = document.getElementById('file-icon-container');
                    if (iconContainer) {
                        iconContainer.classList.remove('w-24', 'h-24', 'mb-6', 'rounded-[2rem]');
                        iconContainer.classList.add('w-16', 'h-16', 'mb-4', 'rounded-[1.2rem]');
                        const icon = iconContainer.querySelector('i');
                        if (icon) { icon.classList.remove('text-5xl'); icon.classList.add('text-3xl'); }
                    }
                    
                    if (nameEl) {
                        nameEl.classList.remove('text-2xl', 'sm:text-3xl', 'mb-2');
                        nameEl.classList.add('text-xl', 'mb-1');
                    }
                    
                    const typeEl = document.getElementById('file-type-name');
                    if (typeEl) {
                        typeEl.classList.remove('mb-6', 'text-sm');
                        typeEl.classList.add('mb-4', 'text-xs');
                        const detailsBox = typeEl.nextElementSibling;
                        if (detailsBox && detailsBox.tagName === 'DIV') { 
                            detailsBox.classList.remove('p-4', 'space-y-3'); 
                            detailsBox.classList.add('p-3', 'space-y-2'); 
                        }
                    }
                    
                    if (mainCard && contentGrid) {
                        if (audioExts.includes(ext)) { 
                            mainCard.classList.remove('max-w-lg', 'sm:max-w-xl', 'lg:max-w-2xl', 'xl:max-w-3xl'); 
                            mainCard.classList.add('max-w-lg', 'sm:max-w-xl'); 
                            contentGrid.className = 'flex flex-col gap-6 w-full'; 
                        } else { 
                            mainCard.classList.remove('max-w-lg', 'sm:max-w-xl', 'lg:max-w-2xl', 'xl:max-w-3xl'); 
                            mainCard.classList.add('max-w-4xl', 'lg:max-w-6xl', '2xl:max-w-7xl'); 
                            contentGrid.className = 'grid grid-cols-1 lg:grid-cols-[1fr_1.5fr] gap-8 w-full items-center'; 
                        }
                    }

                    if ((videoExts.includes(ext) || audioExts.includes(ext)) && !(TeleCloud.isAppleDevice() && ext === 'mkv')) { 
                        setTimeout(async () => { 
                            const isAudio = audioExts.includes(ext);
                            if (isAudio) {
                                await ensureAudioPlayerLoaded();
                            } else {
                                await ensureVideoPlayerLoaded({ needsAss: false });
                            }
                            if (this.playerInstance) {
                                try {
                                    if (this.playerInstance._tcLocalSubUrl) {
                                        URL.revokeObjectURL(this.playerInstance._tcLocalSubUrl);
                                        this.playerInstance._tcLocalSubUrl = null;
                                    }
                                    const vid = this.playerInstance.video;
                                    if (vid) {
                                        vid.pause();
                                        vid.removeAttribute('src');
                                        vid.load();
                                    }
                                } catch (e) {}
                                try { this.playerInstance.destroy(); } catch (e) {}
                                this.playerInstance = null;
                            }
                            const accentColor = getComputedStyle(document.body).getPropertyValue('--accent-color').trim() || '#3b82f6';
                            const thumbUrl = `/s/${this.token}/thumb`;
                            const resumeKey = `share-${this.token}`;
                            let lastSavedAt = 0;
                            let errorToasted = false;
                            const notifyPlaybackError = (isAppleVideo = false) => {
                                if (errorToasted) return;
                                errorToasted = true;
                                if (isAppleVideo) {
                                    this.showToast(this.t('err_video_unsupported_apple'), 'error');
                                } else {
                                    const msg = this.t('err_media_playback');
                                    this.showToast(
                                        msg && msg !== 'err_media_playback'
                                            ? msg
                                            : 'Playback failed: unsupported codec or network interrupted. Try downloading the file.',
                                        'error'
                                    );
                                }
                            };
                            const setupShareMediaSession = () => {
                                if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
                                try {
                                    if (typeof MediaMetadata !== 'undefined') {
                                        navigator.mediaSession.metadata = new MediaMetadata({
                                            title: this.filename,
                                            artist: 'TeleCloud',
                                            artwork: thumbUrl ? [{ src: thumbUrl, sizes: '320x320', type: 'image/jpeg' }] : [],
                                        });
                                    }
                                    const setHandler = (action, fn) => {
                                        try { navigator.mediaSession.setActionHandler(action, fn); } catch (e) {}
                                    };
                                    setHandler('play', () => { try { this.playerInstance?.play?.(); } catch (e) {} });
                                    setHandler('pause', () => { try { this.playerInstance?.pause?.(); } catch (e) {} });
                                    setHandler('seekto', (details) => {
                                        if (this.playerInstance && typeof details?.seekTime === 'number') {
                                            this.playerInstance.currentTime = details.seekTime;
                                        }
                                    });
                                } catch (e) {}
                            };
                            const saveOnLeave = () => {
                                if (this.resumePrompt?.show) return;
                                if (this.playerInstance) {
                                    savePlaybackPosition(resumeKey, this.playerInstance.currentTime, this.playerInstance.duration);
                                }
                            };
                            if (this._shareMediaPagehide) {
                                window.removeEventListener('pagehide', this._shareMediaPagehide);
                            }
                            this._shareMediaPagehide = saveOnLeave;
                            window.addEventListener('pagehide', this._shareMediaPagehide);
                            setupShareMediaSession();

                            if (isAudio) {
                                const plyrOpts = { controls: ['play-large', 'play', 'progress', 'current-time', 'duration', 'mute', 'settings'], settings: ['speed'], speed: { selected: 1, options: [0.5, 0.75, 1, 1.25, 1.5, 2] } };
                                this.playerInstance = new Plyr('#tele-player', plyrOpts);
                                this.playerInstance.on('play', () => {
                                    errorToasted = false;
                                    if (this.resumePrompt?.show) {
                                        this.dismissResumePrompt();
                                    }
                                    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
                                        try { navigator.mediaSession.playbackState = 'playing'; } catch (e) {}
                                    }
                                });
                                this.playerInstance.on('pause', () => {
                                    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
                                        try { navigator.mediaSession.playbackState = 'paused'; } catch (e) {}
                                    }
                                    saveOnLeave();
                                });
                                this.playerInstance.on('loadedmetadata', () => {
                                    const saved = getSavedPlaybackPosition(resumeKey, this.playerInstance?.duration);
                                    if (saved > 0 && this.playerInstance) {
                                        this.resumePrompt = {
                                            show: true,
                                            time: saved,
                                            timeLabel: formatMediaTime(saved),
                                            key: resumeKey,
                                        };
                                    }
                                });
                                this.playerInstance.on('timeupdate', () => {
                                    const now = Date.now();
                                    if (now - lastSavedAt < 5000) return;
                                    lastSavedAt = now;
                                    saveOnLeave();
                                });
                                this.playerInstance.on('ended', () => clearPlaybackPosition(resumeKey));
                                this.playerInstance.on('error', () => notifyPlaybackError(false));
                            } else {
                                const matchedSubs = [];
                                this.playerInstance = new Artplayer({
                                    logger: false,
                                    container: '#tele-player',
                                    lang: this.lang === 'vi' ? 'vi' : 'en',
                                    i18n: artplayerI18n,
                                    url: streamUrl,
                                    poster: thumbUrl,
                                    title: this.filename,
                                    theme: accentColor,
                                    fullscreen: true,
                                    fullscreenWeb: true,
                                    pip: true,
                                    setting: true,
                                    playbackRate: true,
                                    aspectRatio: true,
                                    autoSize: false,
                                    autoMini: true,
                                    playsInline: true,
                                    lock: true,
                                    fastForward: true,
                                    autoPlayback: false,
                                    airplay: true,
                                    type: this.filename.split('.').pop().toLowerCase() === 'mkv' ? 'mp4' : this.filename.split('.').pop().toLowerCase(),
                                    moreVideoAttr: {
                                        'playsinline': true,
                                        'webkit-playsinline': true,
                                        'x5-video-player-type': 'h5-page',
                                    },
                                    subtitle: {
                                        url: matchedSubs.length > 0 ? matchedSubs[0].url : '',
                                        type: matchedSubs.length > 0 ? matchedSubs[0].type : 'vtt',
                                        style: {
                                            color: '#ffffff',
                                            fontSize: '20px',
                                            textShadow: '0 0 4px #000, 0 0 4px #000',
                                        },
                                        escape: false,
                                    },
                                    settings: [
                                        buildArtplayerSubtitleSetting(this.filename, [], true, this.token, (k) => this.t(k)),
                                        buildSubtitleBackgroundSetting((k) => this.t(k)),
                                        buildSubtitleSizeSetting((k) => this.t(k)),
                                        buildSubtitleColorSetting((k) => this.t(k))
                                    ],
                                    plugins: (function() {
                                        const plugins = [];
                                        if (window.artplayerPluginChapter) {
                                            plugins.push(window.artplayerPluginChapter({ chapters: [] }));
                                        }
                                        return plugins;
                                    })(),
                                    icons: {
                                        loading: '<div class="premium-loader mx-auto"></div>',
                                        state: '<svg viewBox="0 0 24 24" width="36" height="36" fill="currentColor" style="transform: translateX(2px);"><path d="M8 5v14l11-7z"/></svg>',
                                        play: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
                                        pause: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>',
                                    }
                                });
                                applySubtitleStyles(this.playerInstance);
                                setupChapterDetection(this.playerInstance, this.filename, [], true, this.token);
                                this.playerInstance.on('ready', () => {
                                    applySubtitleStyles(this.playerInstance);
                                    const saved = getSavedPlaybackPosition(resumeKey, this.playerInstance?.duration);
                                    if (saved > 0 && this.playerInstance) {
                                        this.resumePrompt = {
                                            show: true,
                                            time: saved,
                                            timeLabel: formatMediaTime(saved),
                                            key: resumeKey,
                                        };
                                    }
                                });
                                this.playerInstance.on('play', () => {
                                    errorToasted = false;
                                    if (this.resumePrompt?.show) {
                                        this.dismissResumePrompt();
                                    }
                                    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
                                        try { navigator.mediaSession.playbackState = 'playing'; } catch (e) {}
                                    }
                                });
                                this.playerInstance.on('pause', () => {
                                    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
                                        try { navigator.mediaSession.playbackState = 'paused'; } catch (e) {}
                                    }
                                    saveOnLeave();
                                });
                                this.playerInstance.on('video:timeupdate', () => {
                                    const now = Date.now();
                                    if (now - lastSavedAt < 5000) return;
                                    lastSavedAt = now;
                                    saveOnLeave();
                                });
                                this.playerInstance.on('video:ended', () => clearPlaybackPosition(resumeKey));
                                this.playerInstance.on('error', () => {
                                    const ua = navigator.userAgent;
                                    const isApple = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Safari') && !ua.includes('Chrome') && !ua.includes('Edg'));
                                    notifyPlaybackError(isApple);
                                });
                                this.playerInstance.on('fullscreen', (state) => document.body.classList.toggle('art-fullscreen-active', state));
                                this.playerInstance.on('fullscreenWeb', (state) => document.body.classList.toggle('art-fullscreen-active', state));
                            }
                        }, 50); 
                    }
                }

                // Restore download form logic
                const form = document.getElementById('download-form');
                const overlay = document.getElementById('download-overlay');
                if (form && overlay) {
                    form.addEventListener('submit', () => {
                        overlay.classList.remove('hidden'); 
                        overlay.classList.add('flex');
                        setTimeout(() => overlay.classList.remove('opacity-0'), 10);
                        
                        document.cookie = 'dl_started=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;';
                        
                        let checkCookie = setInterval(() => {
                            if (document.cookie.includes('dl_started=1')) {
                                clearInterval(checkCookie); 
                                overlay.classList.add('opacity-0');
                                setTimeout(() => { 
                                    overlay.classList.add('hidden'); 
                                    overlay.classList.remove('flex'); 
                                }, 300); 
                                document.cookie = 'dl_started=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;';
                            }
                        }, 500);
                        
                        setTimeout(() => { 
                            clearInterval(checkCookie); 
                            overlay.classList.add('opacity-0'); 
                            setTimeout(() => { 
                                overlay.classList.add('hidden'); 
                                overlay.classList.remove('flex'); 
                            }, 300); 
                        }, 15000);
                    });
                }

                // Fade out preloader once translations are ready and initial layout changes are complete
                TeleCloud.waitForTranslations(1500).then(() => {
                    setTimeout(() => {
                        const preloader = document.getElementById('app-preloader');
                        if (preloader) {
                            preloader.classList.add('preloader-hidden');
                            setTimeout(() => preloader.remove(), 400);
                        }
                        document.body.classList.remove('preloader-active');
                    }, 100);
                });
            });
        }
    }
}

window.shareApp = shareApp;
window.shareFileApp = shareFileApp;

document.addEventListener('DOMContentLoaded', () => {
    Alpine.start();
});
