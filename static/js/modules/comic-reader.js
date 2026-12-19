export function createComicReaderMixin({ isSingleShare = false } = {}) {
    return {
    saveComicProgress() {
        if (this.comicViewer.file && this.comicViewer.file.id) {
            try {
                localStorage.setItem(`comic-page-${this.comicViewer.file.id}`, this.comicViewer.currentPageIndex);
            } catch(e) {}
        }
    },
    openComicViewer(file, isShare = false, shareToken = '') {
        this.comicViewer.show = true;
        this.comicViewer.file = file;
        this.comicViewer.pages = [];
        this.comicViewer.pageUrls = [];
        this.comicViewer.zoomActive = false;
        
        let savedPage = 0;
        if (file && file.id) {
            try {
                const saved = localStorage.getItem(`comic-page-${file.id}`);
                if (saved !== null) {
                    savedPage = parseInt(saved, 10) || 0;
                }
            } catch(e) {}
        }
        this.comicViewer.currentPageIndex = savedPage;
        
        this.comicViewer.scrollMode = 'page';
        this.comicViewer.loading = true;
        this.comicViewer.settingsOpen = false;

        let savedDirection = 'ltr';
        try { savedDirection = localStorage.getItem('comic-reader-direction') || 'ltr'; } catch(e) {}
        this.comicViewer.direction = savedDirection;

        let savedViewMode = 'single';
        try { savedViewMode = localStorage.getItem('comic-reader-view-mode') || 'single'; } catch(e) {}
        this.comicViewer.viewMode = savedViewMode;

        let savedFilter = 'none';
        try { savedFilter = localStorage.getItem('comic-reader-filter') || 'none'; } catch(e) {}
        this.comicViewer.filter = savedFilter;
        
        const hasShareToken = !!(this.shareToken || this.token || shareToken);
        const token = this.shareToken || this.token || shareToken;
        
        const listUrl = hasShareToken 
            ? (!isSingleShare && file.id ? `/s/${token}/file/${file.id}/cbz/list` : `/s/${token}/cbz/list`)
            : `/api/files/${file.id}/cbz/list`;

        fetch(listUrl)
            .then(res => {
                if (!res.ok) throw new Error("Failed to load comic structure");
                return res.json();
            })
            .then(data => {
                if (!this.comicViewer.show || !this.comicViewer.file || String(this.comicViewer.file.id) !== String(file.id) || this.comicViewer.file.filename !== file.filename) return;
                this.comicViewer.pages = data.pages || [];
                
                if (file) {
                    this.comicViewer.pageUrls = this.comicViewer.pages.map(pagePath => {
                        return hasShareToken
                            ? (!isSingleShare && file.id ? `/s/${token}/file/${file.id}/cbz/page?path=${encodeURIComponent(pagePath)}` : `/s/${token}/cbz/page?path=${encodeURIComponent(pagePath)}`)
                            : `/api/files/${file.id}/cbz/page?path=${encodeURIComponent(pagePath)}`;
                    });
                } else {
                    this.comicViewer.pageUrls = [];
                }
                
                this.comicViewer.loading = false;
                if (this.comicViewer.pages.length > 0) {
                    if (this.comicViewer.currentPageIndex >= this.comicViewer.pages.length) {
                        this.comicViewer.currentPageIndex = 0;
                    }
                    this.loadComicPage(token);
                    this.preloadNextComicPage();

                    this.$nextTick(() => {
                        const container = document.getElementById('comic-continuous-container') || 
                                          document.getElementById('share-comic-continuous-container') || 
                                          document.getElementById('share-folder-comic-continuous-container');
                        if (container) {
                            container.onscroll = () => {
                                if (this.comicViewer.scrollMode !== 'continuous') return;
                                const wrappers = container.querySelectorAll('.comic-page-wrapper');
                                let activeIndex = 0;
                                let minDiff = Infinity;
                                wrappers.forEach((wrapper, idx) => {
                                    const rect = wrapper.getBoundingClientRect();
                                    const diff = Math.abs(rect.top);
                                    if (diff < minDiff) {
                                        minDiff = diff;
                                        activeIndex = idx;
                                    }
                                });
                                if (activeIndex !== this.comicViewer.currentPageIndex && activeIndex >= 0 && activeIndex < this.comicViewer.pages.length) {
                                    this.comicViewer.currentPageIndex = activeIndex;
                                    this.saveComicProgress();
                                }
                            };
                        }

                        setTimeout(() => {
                            if (this.comicViewer.scrollMode === 'continuous') {
                                if (container) {
                                    const wrapper = container.querySelector(`.comic-page-wrapper[data-index="${this.comicViewer.currentPageIndex}"]`);
                                    if (wrapper) {
                                        wrapper.scrollIntoView({ behavior: 'auto', block: 'start' });
                                    }
                                }
                            }
                        }, 400);
                    });
                }
            })
            .catch(err => {
                console.error(err);
                this.showToast(this.t('err_loading_comic'), 'error');
                this.comicViewer.show = false;
                this.comicViewer.loading = false;
            });
    },
    loadComicPage(tokenOpt) {
        if (this.comicViewer.currentPageIndex < 0 || this.comicViewer.currentPageIndex >= this.comicViewer.pages.length) return;
        const file = this.comicViewer.file;
        if (!file) return;
        
        const pageUrl = this.comicViewer.pageUrls[this.comicViewer.currentPageIndex];
        if (!pageUrl) return;
        
        // Set loading = true; the DOM img's @load/@error events will clear it
        this.comicViewer.pageLoading = true;
    },
    nextComicPage() {
        this.comicViewer.zoomActive = false;
        this.changeComicPageIndex(1);
    },
    prevComicPage() {
        this.comicViewer.zoomActive = false;
        this.changeComicPageIndex(-1);
    },
    handleComicTouchStart(e) {
        if (this.comicViewer.zoomActive || this.comicViewer.scrollMode !== 'page') return;
        this.comicViewer.touchStartX = e.changedTouches[0].screenX;
        this.comicViewer.touchStartY = e.changedTouches[0].screenY;
    },
    handleComicTouchEnd(e) {
        if (this.comicViewer.zoomActive || this.comicViewer.scrollMode !== 'page') return;
        const endX = e.changedTouches[0].screenX;
        const endY = e.changedTouches[0].screenY;
        const diffX = endX - this.comicViewer.touchStartX;
        const diffY = endY - this.comicViewer.touchStartY;
        if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > 50) {
            const isRTL = this.comicViewer.direction === 'rtl';
            if (diffX > 0) {
                if (isRTL) this.nextComicPage();
                else this.prevComicPage();
            } else {
                if (isRTL) this.prevComicPage();
                else this.nextComicPage();
            }
        }
    },
    changeComicPageIndex(logicalStep) {
        const pagesCount = this.comicViewer.pages.length;
        if (pagesCount <= 0) return;
        
        let cur = this.comicViewer.currentPageIndex;
        let target = cur;
        const viewMode = this.comicViewer.viewMode || 'single';
        
        if (viewMode === 'single') {
            target = cur + logicalStep;
        } else if (viewMode === 'double') {
            if (cur % 2 !== 0) {
                cur = cur - 1;
            }
            target = cur + (logicalStep * 2);
            if (target < 0) target = 0;
        }
        
        if (target < 0) target = 0;
        if (target >= pagesCount) {
            if (viewMode === 'double') {
                target = Math.floor((pagesCount - 1) / 2) * 2;
            } else {
                target = pagesCount - 1;
            }
        }
        
        if (target !== this.comicViewer.currentPageIndex) {
            this.comicViewer.currentPageIndex = target;
            this.loadComicPage();
            if (logicalStep > 0) {
                this.preloadNextComicPage();
            }
            this.saveComicProgress();
        }
    },
    getComicPagesToRender() {
        const pagesCount = this.comicViewer.pages.length;
        if (pagesCount <= 0) return [];
        
        const cur = this.comicViewer.currentPageIndex;
        const viewMode = this.comicViewer.viewMode || 'single';
        
        if (viewMode === 'single' || this.comicViewer.scrollMode === 'continuous') {
            return [cur];
        }
        
        if (viewMode === 'double') {
            let pairStart = cur;
            if (cur % 2 !== 0) {
                pairStart = cur - 1;
            }
            const result = [pairStart];
            if (pairStart + 1 < pagesCount) {
                result.push(pairStart + 1);
            }
            return result;
        }
        
        return [cur];
    },
    setComicDirection(dir) {
        this.comicViewer.direction = dir;
        try { localStorage.setItem('comic-reader-direction', dir); } catch(e) {}
    },
    setComicViewMode(mode) {
        this.comicViewer.viewMode = mode;
        try { localStorage.setItem('comic-reader-view-mode', mode); } catch(e) {}
        if (mode !== 'single') {
            let cur = this.comicViewer.currentPageIndex;
            if (mode === 'double') {
                if (cur % 2 !== 0) {
                    this.comicViewer.currentPageIndex = Math.max(0, cur - 1);
                }
            }
        }
    },
    setComicFilter(filter) {
        this.comicViewer.filter = filter;
        try { localStorage.setItem('comic-reader-filter', filter); } catch(e) {}
    },
    getComicFilterStyle() {
        const f = this.comicViewer.filter || 'none';
        if (f === 'eye-care') return 'sepia(0.35) saturate(1.2) hue-rotate(-10deg)';
        if (f === 'sepia') return 'sepia(0.85) contrast(0.95)';
        if (f === 'contrast') return 'contrast(1.4) brightness(1.05)';
        if (f === 'grayscale') return 'grayscale(1) contrast(1.1)';
        return 'none';
    },
    toggleComicZoom(event) {
        if (this.comicViewer.scrollMode !== 'page') return;
        this.comicViewer.zoomActive = !this.comicViewer.zoomActive;
        if (this.comicViewer.zoomActive) {
            this.$nextTick(() => {
                const container = event.target.closest('.overflow-auto') || event.target.parentElement;
                if (container) {
                    let isDown = false;
                    let startX, startY;
                    let scrollLeft, scrollTop;
                    
                    const onMouseDown = (e) => {
                        if (!this.comicViewer.zoomActive) return;
                        isDown = true;
                        container.classList.add('cursor-grabbing');
                        startX = e.pageX - container.offsetLeft;
                        startY = e.pageY - container.offsetTop;
                        scrollLeft = container.scrollLeft;
                        scrollTop = container.scrollTop;
                    };
                    
                    const onMouseLeaveOrUp = () => {
                        isDown = false;
                        container.classList.remove('cursor-grabbing');
                    };
                    
                    const onMouseMove = (e) => {
                        if (!isDown || !this.comicViewer.zoomActive) return;
                        e.preventDefault();
                        const x = e.pageX - container.offsetLeft;
                        const y = e.pageY - container.offsetTop;
                        const walkX = (x - startX) * 1.5;
                        const walkY = (y - startY) * 1.5;
                        container.scrollLeft = scrollLeft - walkX;
                        container.scrollTop = scrollTop - walkY;
                    };
                    
                    container.removeEventListener('mousedown', container._onMouseDown);
                    container.removeEventListener('mouseleave', container._onMouseLeave);
                    container.removeEventListener('mouseup', container._onMouseUp);
                    container.removeEventListener('mousemove', container._onMouseMove);
                    
                    container._onMouseDown = onMouseDown;
                    container._onMouseLeave = onMouseLeaveOrUp;
                    container._onMouseUp = onMouseLeaveOrUp;
                    container._onMouseMove = onMouseMove;
                    
                    container.addEventListener('mousedown', onMouseDown);
                    container.addEventListener('mouseleave', onMouseLeaveOrUp);
                    container.addEventListener('mouseup', onMouseLeaveOrUp);
                    container.addEventListener('mousemove', onMouseMove);
                }
            });
        } else {
            const container = event.target.closest('.overflow-auto') || event.target.parentElement;
            if (container) {
                container.classList.remove('cursor-grabbing');
                container.scrollLeft = 0;
                container.scrollTop = 0;
            }
        }
    },
    preloadNextComicPage() {
        const nextIndex = this.comicViewer.currentPageIndex + 1;
        if (nextIndex < this.comicViewer.pages.length) {
            const file = this.comicViewer.file;
            if (!file) return;
            
            const pageUrl = this.comicViewer.pageUrls[nextIndex];
            if (!pageUrl) return;
            
            const img = new Image();
            img.src = pageUrl;
        }
    },
    closeComicViewer() {
        // 1. Kill rAF immediately without triggering Alpine reactivity
        if (window._comicAutoScrollRaf) {
            cancelAnimationFrame(window._comicAutoScrollRaf);
            window._comicAutoScrollRaf = null;
        }
        if (window._comicIntersectionObserver) {
            window._comicIntersectionObserver.disconnect();
            window._comicIntersectionObserver = null;
        }
        // 2. Hide immediately to trigger the Alpine.js leaving transition
        this.comicViewer.show = false;
        this.comicViewer.autoScrollActive = false;
        // 3. Snapshot the closing file identity and blob URLs for later cleanup
        const closingFile = this.comicViewer.file;
        const urls = this.comicViewer.pageUrls ? [...this.comicViewer.pageUrls] : [];
        // 4. Defer nuke and state reset to let transition complete cleanly.
        //    Guard: only clear state if the viewer has NOT been reopened for another file
        //    during the 400ms window (prevents the deferred null from blanking a fresh open).
        setTimeout(() => {
            if (this.comicViewer.show) return; // viewer was reopened — leave state alone
            if (this.comicViewer.file && closingFile &&
                (String(this.comicViewer.file.id) !== String(closingFile.id) ||
                 this.comicViewer.file.filename !== closingFile.filename)) return; // different file opened
            const pageImg = document.getElementById('comic-viewer-img') || document.getElementById('comic-viewer-img-file') || document.getElementById('comic-viewer-img-folder');
            if (pageImg) pageImg.removeAttribute('src');
            this.comicViewer.file = null;
            this.comicViewer.pages = [];
            this.comicViewer.pageUrls = [];
            this.comicViewer.settingsOpen = false;
            urls.forEach(u => { if (u && u.startsWith('blob:')) try { URL.revokeObjectURL(u); } catch(e) {} });
        }, 400);
    },
    toggleComicAutoScroll() {
        this.comicViewer.autoScrollActive = !this.comicViewer.autoScrollActive;
        if (this.comicViewer.autoScrollActive) {
            this.startComicAutoScroll();
        } else {
            this.stopComicAutoScroll();
        }
    },
    startComicAutoScroll() {
        if (window._comicAutoScrollRaf) {
            cancelAnimationFrame(window._comicAutoScrollRaf);
        }
        const scrollLoop = () => {
            if (!this.comicViewer.show || !this.comicViewer.autoScrollActive) {
                this.comicViewer.autoScrollActive = false;
                if (window._comicAutoScrollRaf) {
                    cancelAnimationFrame(window._comicAutoScrollRaf);
                    window._comicAutoScrollRaf = null;
                }
                return;
            }
            try {
                const container = document.getElementById('comic-continuous-container') || 
                                  document.getElementById('share-comic-continuous-container') || 
                                  document.getElementById('share-folder-comic-continuous-container');
                if (container) {
                    container.scrollTop += Math.pow(this.comicViewer.autoScrollSpeed, 2) * 0.25;
                } else {
                    this.stopComicAutoScroll();
                    return;
                }
            } catch (e) {
                console.error("Comic auto-scroll error:", e);
                this.stopComicAutoScroll();
                return;
            }
            window._comicAutoScrollRaf = requestAnimationFrame(scrollLoop);
        };
        window._comicAutoScrollRaf = requestAnimationFrame(scrollLoop);
    },
    stopComicAutoScroll() {
        this.comicViewer.autoScrollActive = false;
        if (window._comicAutoScrollRaf) {
            cancelAnimationFrame(window._comicAutoScrollRaf);
            window._comicAutoScrollRaf = null;
        }
    },
    changeComicAutoScrollSpeed(amount) {
        this.comicViewer.autoScrollSpeed = Math.max(1, Math.min(10, this.comicViewer.autoScrollSpeed + amount));
    },
    };
}
