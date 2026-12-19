import { ensurePdfLoaded } from './loaders.js';

export function createPdfViewerMixin({ isSingleShare = false } = {}) {
    return {
    openPdfViewer(file, isShare = false, shareToken = '') {
        this.pdfViewer.show = true;
        this.pdfViewer.file = file;
        this.pdfViewer.loading = true;
        this.pdfViewer.pageLoading = true;
        this.pdfViewer.sidebarOpen = false;
        this.pdfViewer.zoom = 'width';
        this.pdfViewer.pageProgress = 0;
        this.pdfViewer.currentPage = 1;
        this.pdfViewer.numPages = 0;
        this.pdfViewer.settingsOpen = false;
        this.pdfViewer.toc = [];
        this.pdfViewer.autoScrollActive = false;
        this.pdfViewer.autoScrollSpeed = 2;
        
        const isDarkGlobal = document.documentElement.classList.contains('dark');
        this.pdfViewer.darkModeFilter = isDarkGlobal;

        const token = this.shareToken || this.token || shareToken || '';
        const hasShareToken = !!token;
        
        let downloadUrl;
        if (hasShareToken) {
            if (!isSingleShare && file && file.id) {
                downloadUrl = `/s/${token}/file/${file.id}/stream`;
            } else {
                downloadUrl = `/s/${token}/stream`;
            }
        } else {
            downloadUrl = `/api/files/${file.id}/stream`;
        }

        if (window._pdfLoadingTask) {
            try { window._pdfLoadingTask.destroy(); } catch(e) {}
            window._pdfLoadingTask = null;
        }
        if (window._pdfRenderTask) {
            try { window._pdfRenderTask.cancel(); } catch(e) {}
            window._pdfRenderTask = null;
        }
        window._pdfDoc = null;

        if (window._pdfResizeHandler) {
            window.removeEventListener('resize', window._pdfResizeHandler);
        }
        window._pdfResizeHandler = () => {
            if (this.pdfViewer.show && (this.pdfViewer.zoom === 'width' || this.pdfViewer.zoom === 'height')) {
                if (window._pdfResizeTimeout) clearTimeout(window._pdfResizeTimeout);
                window._pdfResizeTimeout = setTimeout(() => {
                    if (this.pdfViewer.scrollMode === 'continuous') {
                        const container = document.getElementById('pdf-continuous-container') || 
                                          document.getElementById('share-pdf-continuous-container') || 
                                          document.getElementById('share-folder-pdf-continuous-container');
                        if (container) {
                            const wrappers = container.querySelectorAll('.pdf-page-wrapper');
                            const containerRect = container.getBoundingClientRect();
                            wrappers.forEach(wrapper => {
                                const canvas = wrapper.querySelector('canvas');
                                if (canvas) canvas.removeAttribute('data-rendered');
                                const rect = wrapper.getBoundingClientRect();
                                if (rect.bottom >= containerRect.top && rect.top <= containerRect.bottom) {
                                    const pageNum = parseInt(wrapper.getAttribute('data-page'), 10);
                                    this.renderPdfContinuousPage(pageNum);
                                }
                            });
                        }
                    } else {
                        this.renderPdfPage(this.pdfViewer.currentPage);
                    }
                }, 150);
            }
        };
        window.addEventListener('resize', window._pdfResizeHandler);

        this.$nextTick(async () => {
            try {
                await ensurePdfLoaded();
                const loadingTask = pdfjsLib.getDocument({
                    url: downloadUrl,
                    withCredentials: true,
                    disableAutoFetch: true,
                    disableStream: false,
                    rangeChunkSize: 524288, // 512 KiB chunks aligned with Telegram range reader
                });
                window._pdfLoadingTask = loadingTask;
                
                const pdfDoc = await loadingTask.promise;
                if (!this.pdfViewer.show || !this.pdfViewer.file || String(this.pdfViewer.file.id || '') !== String(file.id || '') || this.pdfViewer.file.filename !== file.filename) {
                    return;
                }
                
                window._pdfDoc = pdfDoc;
                this.pdfViewer.numPages = pdfDoc.numPages;
                this.pdfViewer.loading = false;

                try {
                    const outline = await pdfDoc.getOutline();
                    if (outline && outline.length > 0) {
                        const resolveOutline = async (items) => {
                            const result = [];
                            for (const item of items) {
                                let pageNumber = null;
                                if (item.dest) {
                                    try {
                                        let dest = item.dest;
                                        if (typeof dest === 'string') {
                                            dest = await pdfDoc.getDestination(dest);
                                        }
                                        if (dest && Array.isArray(dest)) {
                                            const pageRef = dest[0];
                                            const pageIndex = await pdfDoc.getPageIndex(pageRef);
                                            pageNumber = pageIndex + 1;
                                        }
                                    } catch (e) {
                                        console.error("Outline dest resolution error:", e);
                                    }
                                }
                                const node = { title: item.title, page: pageNumber };
                                if (item.items && item.items.length > 0) {
                                    node.children = await resolveOutline(item.items);
                                }
                                result.push(node);
                            }
                            return result;
                        };
                        const resolved = await resolveOutline(outline);
                        const flatten = (nodes, depth = 0) => {
                            let list = [];
                            nodes.forEach(n => {
                                list.push({ title: n.title, page: n.page, depth });
                                if (n.children) {
                                    list = list.concat(flatten(n.children, depth + 1));
                                }
                            });
                            return list;
                        };
                        this.pdfViewer.toc = flatten(resolved);
                    }
                } catch (e) {
                    console.error("Failed to parse outline:", e);
                }

                let startPage = 1;
                if (file && file.id) {
                    const saved = localStorage.getItem(`pdf-page-${file.id}`);
                    if (saved) {
                        const p = parseInt(saved);
                        if (p >= 1 && p <= pdfDoc.numPages) {
                            startPage = p;
                        }
                    }
                    const savedMode = localStorage.getItem(`pdf-scroll-mode-${file.id}`);
                    if (savedMode) {
                        this.pdfViewer.scrollMode = savedMode;
                    } else {
                        this.pdfViewer.scrollMode = 'page';
                    }
                } else {
                    this.pdfViewer.scrollMode = 'page';
                }
                this.pdfViewer.currentPage = startPage;
                this.pdfViewer.pageProgress = Math.round((startPage / pdfDoc.numPages) * 100);
                if (this.pdfViewer.scrollMode === 'continuous') {
                    this.$nextTick(() => {
                        setTimeout(() => {
                            const container = document.getElementById('pdf-continuous-container') || 
                                              document.getElementById('share-pdf-continuous-container') || 
                                              document.getElementById('share-folder-pdf-continuous-container');
                            if (container) {
                                const wrapper = container.querySelector(`.pdf-page-wrapper[data-page="${startPage}"]`);
                                if (wrapper) {
                                    wrapper.scrollIntoView({ behavior: 'auto', block: 'start' });
                                }
                            }
                        }, 300);
                    });
                } else {
                    this.renderPdfPage(startPage);
                }
                
                // Setup pinch-to-zoom gesture on the viewer area
                this.$nextTick(() => {
                    const viewerArea = document.getElementById('pdf-viewer-area');
                    if (viewerArea) this._setupPdfPinchZoom(viewerArea);
                });

            } catch (err) {
                console.error("PDF.js initialization failed:", err);
                this.showToast(this.t('err_loading_pdf'), 'error');
                this.pdfViewer.show = false;
                this.pdfViewer.loading = false;
                this.pdfViewer.pageLoading = false;
            }
        });
    },
    renderPdfPage(pageNumber) {
        if (!window._pdfDoc) return;
        if (pageNumber < 1 || pageNumber > this.pdfViewer.numPages) return;
        
        this.pdfViewer.pageLoading = true;
        this.pdfViewer.currentPage = pageNumber;
        
        if (this.pdfViewer.file && this.pdfViewer.file.id) {
            try { localStorage.setItem(`pdf-page-${this.pdfViewer.file.id}`, pageNumber); } catch(e) {}
        }
        
        this.pdfViewer.pageProgress = Math.round((pageNumber / this.pdfViewer.numPages) * 100);
        
        if (window._pdfRenderTask) {
            try { window._pdfRenderTask.cancel(); } catch(e) {}
            window._pdfRenderTask = null;
        }
        
        window._pdfDoc.getPage(pageNumber).then(page => {
            const canvas = document.getElementById('pdf-canvas');
            if (!canvas) {
                this.pdfViewer.pageLoading = false;
                return;
            }
            
            const context = canvas.getContext('2d');
            const container = document.getElementById('pdf-viewer-area');
            if (!container) {
                this.pdfViewer.pageLoading = false;
                return;
            }
            
            let scale = 1.0;
            const unscaledViewport = page.getViewport({ scale: 1.0 });
            
            if (this.pdfViewer.zoom === 'width') {
                scale = (container.clientWidth - 32) / unscaledViewport.width;
            } else if (this.pdfViewer.zoom === 'height') {
                scale = (container.clientHeight - 32) / unscaledViewport.height;
            } else {
                scale = (parseInt(this.pdfViewer.zoom) || 100) / 100;
            }
            
            const outputScale = window.devicePixelRatio || 1;
            const viewport = page.getViewport({ scale: scale });
            
            canvas.width = Math.floor(viewport.width * outputScale);
            canvas.height = Math.floor(viewport.height * outputScale);
            canvas.style.width = Math.floor(viewport.width) + "px";
            canvas.style.height = Math.floor(viewport.height) + "px";
            
            const transform = outputScale !== 1
                ? [outputScale, 0, 0, outputScale, 0, 0]
                : null;
            
            const renderContext = {
                canvasContext: context,
                viewport: viewport,
                transform: transform
            };
            
            const renderTask = page.render(renderContext);
            window._pdfRenderTask = renderTask;
            
            renderTask.promise.then(() => {
                this.pdfViewer.pageLoading = false;
                window._pdfRenderTask = null;
            }).catch(err => {
                if (err.name === 'RenderingCancelledException') return;
                console.error("PDF page rendering error:", err);
                this.pdfViewer.pageLoading = false;
            });
        }).catch(err => {
            console.error("Failed to render PDF page:", err);
            this.pdfViewer.pageLoading = false;
        });
    },
    pdfZoomIn() {
        if (this.pdfViewer.zoom === 'width' || this.pdfViewer.zoom === 'height') {
            this.pdfViewer.zoom = 100;
        } else {
            this.pdfViewer.zoom = Math.min(300, this.pdfViewer.zoom + 25);
        }
        if (this.pdfViewer.scrollMode === 'continuous') {
            const container = document.getElementById('pdf-continuous-container') || 
                              document.getElementById('share-pdf-continuous-container') || 
                              document.getElementById('share-folder-pdf-continuous-container');
            if (container) {
                const wrappers = container.querySelectorAll('.pdf-page-wrapper');
                const containerRect = container.getBoundingClientRect();
                wrappers.forEach(wrapper => {
                    const canvas = wrapper.querySelector('canvas');
                    if (canvas) canvas.removeAttribute('data-rendered');
                    const rect = wrapper.getBoundingClientRect();
                    if (rect.bottom >= containerRect.top && rect.top <= containerRect.bottom) {
                        const pageNum = parseInt(wrapper.getAttribute('data-page'), 10);
                        this.renderPdfContinuousPage(pageNum);
                    }
                });
            }
        } else {
            this.renderPdfPage(this.pdfViewer.currentPage);
        }
    },
    pdfZoomOut() {
        if (this.pdfViewer.zoom === 'width' || this.pdfViewer.zoom === 'height') {
            this.pdfViewer.zoom = 100;
        } else {
            this.pdfViewer.zoom = Math.max(50, this.pdfViewer.zoom - 25);
        }
        if (this.pdfViewer.scrollMode === 'continuous') {
            const container = document.getElementById('pdf-continuous-container') || 
                              document.getElementById('share-pdf-continuous-container') || 
                              document.getElementById('share-folder-pdf-continuous-container');
            if (container) {
                const wrappers = container.querySelectorAll('.pdf-page-wrapper');
                const containerRect = container.getBoundingClientRect();
                wrappers.forEach(wrapper => {
                    const canvas = wrapper.querySelector('canvas');
                    if (canvas) canvas.removeAttribute('data-rendered');
                    const rect = wrapper.getBoundingClientRect();
                    if (rect.bottom >= containerRect.top && rect.top <= containerRect.bottom) {
                        const pageNum = parseInt(wrapper.getAttribute('data-page'), 10);
                        this.renderPdfContinuousPage(pageNum);
                    }
                });
            }
        } else {
            this.renderPdfPage(this.pdfViewer.currentPage);
        }
    },
    pdfSetZoom(val) {
        this.pdfViewer.zoom = val;
        if (this.pdfViewer.scrollMode === 'continuous') {
            const container = document.getElementById('pdf-continuous-container') || 
                              document.getElementById('share-pdf-continuous-container') || 
                              document.getElementById('share-folder-pdf-continuous-container');
            if (container) {
                const wrappers = container.querySelectorAll('.pdf-page-wrapper');
                const containerRect = container.getBoundingClientRect();
                wrappers.forEach(wrapper => {
                    const canvas = wrapper.querySelector('canvas');
                    if (canvas) canvas.removeAttribute('data-rendered');
                    const rect = wrapper.getBoundingClientRect();
                    if (rect.bottom >= containerRect.top && rect.top <= containerRect.bottom) {
                        const pageNum = parseInt(wrapper.getAttribute('data-page'), 10);
                        this.renderPdfContinuousPage(pageNum);
                    }
                });
            }
        } else {
            this.renderPdfPage(this.pdfViewer.currentPage);
        }
    },
    togglePdfZoom(event) {
        if (this.pdfViewer.scrollMode !== 'page') return;
        const currentZoom = this.pdfViewer.zoom;
        let nextZoom = 200;
        if (currentZoom === 200 || currentZoom === '200') {
            nextZoom = 'height';
        }
        this.pdfSetZoom(nextZoom);
        
        this.$nextTick(() => {
            const container = document.getElementById('pdf-viewer-area');
            if (!container) return;
            this._setupPdfDragPan(container, nextZoom);
        });
    },
    _setupPdfDragPan(container, zoomVal) {
        // Mouse drag-to-scroll panning
        container.removeEventListener('mousedown', container._pdfMouseDown);
        container.removeEventListener('mouseleave', container._pdfMouseLeave);
        container.removeEventListener('mouseup', container._pdfMouseUp);
        container.removeEventListener('mousemove', container._pdfMouseMove);
        
        if (zoomVal !== 200 && zoomVal !== '200') {
            container.classList.remove('cursor-grabbing');
            container.scrollLeft = 0;
            container.scrollTop = 0;
            return;
        }
        
        let isDown = false;
        let startX, startY, scrollLeft, scrollTop;
        
        container._pdfMouseDown = (e) => {
            isDown = true;
            container.classList.add('cursor-grabbing');
            startX = e.pageX - container.offsetLeft;
            startY = e.pageY - container.offsetTop;
            scrollLeft = container.scrollLeft;
            scrollTop = container.scrollTop;
        };
        container._pdfMouseLeave = () => { isDown = false; container.classList.remove('cursor-grabbing'); };
        container._pdfMouseUp = () => { isDown = false; container.classList.remove('cursor-grabbing'); };
        container._pdfMouseMove = (e) => {
            if (!isDown) return;
            e.preventDefault();
            const x = e.pageX - container.offsetLeft;
            const y = e.pageY - container.offsetTop;
            container.scrollLeft = scrollLeft - (x - startX) * 1.5;
            container.scrollTop = scrollTop - (y - startY) * 1.5;
        };
        
        container.addEventListener('mousedown', container._pdfMouseDown);
        container.addEventListener('mouseleave', container._pdfMouseLeave);
        container.addEventListener('mouseup', container._pdfMouseUp);
        container.addEventListener('mousemove', container._pdfMouseMove);
    },
    _setupPdfPinchZoom(container) {
        // Remove old listeners to avoid duplicates
        if (container._pdfPinchStart) container.removeEventListener('touchstart', container._pdfPinchStart);
        if (container._pdfPinchMove) container.removeEventListener('touchmove', container._pdfPinchMove);
        if (container._pdfPinchEnd) container.removeEventListener('touchend', container._pdfPinchEnd);
        
        let initialDist = 0;
        let initialZoom = 100;
        let isPinching = false;
        let touchScrollStartX = 0;
        let touchScrollStartY = 0;
        let scrollLeftStart = 0;
        let scrollTopStart = 0;
        
        const getTouchDist = (t) => {
            const dx = t[0].clientX - t[1].clientX;
            const dy = t[0].clientY - t[1].clientY;
            return Math.sqrt(dx * dx + dy * dy);
        };
        
        container._pdfPinchStart = (e) => {
            if (this.pdfViewer.scrollMode !== 'page') return;
            if (e.touches.length === 2) {
                isPinching = true;
                initialDist = getTouchDist(e.touches);
                const z = this.pdfViewer.zoom;
                initialZoom = (z === 'width' || z === 'height') ? 100 : (parseInt(z) || 100);
                e.preventDefault();
            } else if (e.touches.length === 1) {
                isPinching = false;
                touchScrollStartX = e.touches[0].clientX;
                touchScrollStartY = e.touches[0].clientY;
                scrollLeftStart = container.scrollLeft;
                scrollTopStart = container.scrollTop;
            }
        };
        
        container._pdfPinchMove = (e) => {
            if (this.pdfViewer.scrollMode !== 'page') return;
            if (e.touches.length === 2 && isPinching) {
                e.preventDefault();
                const dist = getTouchDist(e.touches);
                const ratio = dist / initialDist;
                const newZoom = Math.min(300, Math.max(50, Math.round(initialZoom * ratio / 25) * 25));
                if (newZoom !== this.pdfViewer.zoom) {
                    this.pdfSetZoom(newZoom);
                    this.$nextTick(() => {
                        this._setupPdfDragPan(container, newZoom);
                    });
                }
            } else if (e.touches.length === 1 && !isPinching) {
                // Single finger scroll when zoomed in
                const z = this.pdfViewer.zoom;
                const curZoom = (z === 'width' || z === 'height') ? 100 : (parseInt(z) || 100);
                if (curZoom > 100) {
                    e.preventDefault();
                    const dx = touchScrollStartX - e.touches[0].clientX;
                    const dy = touchScrollStartY - e.touches[0].clientY;
                    container.scrollLeft = scrollLeftStart + dx;
                    container.scrollTop = scrollTopStart + dy;
                }
            }
        };
        
        container._pdfPinchEnd = () => { isPinching = false; };
        
        container.addEventListener('touchstart', container._pdfPinchStart, { passive: false });
        container.addEventListener('touchmove', container._pdfPinchMove, { passive: false });
        container.addEventListener('touchend', container._pdfPinchEnd);
    },
    pdfNextPage() {
        if (this.pdfViewer.currentPage < this.pdfViewer.numPages) {
            this.renderPdfPage(this.pdfViewer.currentPage + 1);
            this.$nextTick(() => {
                const area = document.getElementById('pdf-viewer-area');
                if (area) area.scrollTop = 0;
            });
        }
    },
    pdfPrevPage() {
        if (this.pdfViewer.currentPage > 1) {
            this.renderPdfPage(this.pdfViewer.currentPage - 1);
            this.$nextTick(() => {
                const area = document.getElementById('pdf-viewer-area');
                if (area) area.scrollTop = 0;
            });
        }
    },
    pdfJumpToPage(page) {
        const p = parseInt(page);
        if (p >= 1 && p <= this.pdfViewer.numPages) {
            if (this.pdfViewer.scrollMode === 'continuous') {
                this.pdfViewer.currentPage = p;
                this.$nextTick(() => {
                    const container = document.getElementById('pdf-continuous-container') || 
                                      document.getElementById('share-pdf-continuous-container') || 
                                      document.getElementById('share-folder-pdf-continuous-container');
                    if (container) {
                        const wrapper = container.querySelector(`.pdf-page-wrapper[data-page="${p}"]`);
                        if (wrapper) {
                            wrapper.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }
                    }
                });
            } else {
                this.renderPdfPage(p);
                this.$nextTick(() => {
                    const area = document.getElementById('pdf-viewer-area');
                    if (area) area.scrollTop = 0;
                });
            }
        }
    },
    closePdfViewer() {
        if (window._pdfIntersectionObserver) {
            window._pdfIntersectionObserver.disconnect();
            window._pdfIntersectionObserver = null;
        }
        if (window._pdfAutoScrollRaf) {
            cancelAnimationFrame(window._pdfAutoScrollRaf);
            window._pdfAutoScrollRaf = null;
        }
        this.pdfViewer.show = false;
        this.pdfViewer.autoScrollActive = false;
        
        if (window._pdfResizeHandler) {
            window.removeEventListener('resize', window._pdfResizeHandler);
            window._pdfResizeHandler = null;
        }
        setTimeout(() => {
            if (window._pdfLoadingTask) {
                try { window._pdfLoadingTask.destroy(); } catch(e) {}
                window._pdfLoadingTask = null;
            }
            if (window._pdfRenderTask) {
                try { window._pdfRenderTask.cancel(); } catch(e) {}
                window._pdfRenderTask = null;
            }
            window._pdfDoc = null;
            const canvas = document.getElementById('pdf-canvas');
            if (canvas) {
                const context = canvas.getContext('2d');
                context.clearRect(0, 0, canvas.width, canvas.height);
            }
            this.pdfViewer.file = null;
            this.pdfViewer.toc = [];
            this.pdfViewer.settingsOpen = false;
        }, 400);
    },
    togglePdfAutoScroll() {
        this.pdfViewer.autoScrollActive = !this.pdfViewer.autoScrollActive;
        if (this.pdfViewer.autoScrollActive) {
            this.startPdfAutoScroll();
        } else {
            this.stopPdfAutoScroll();
        }
    },
    startPdfAutoScroll() {
        if (window._pdfAutoScrollRaf) cancelAnimationFrame(window._pdfAutoScrollRaf);
        const scrollLoop = () => {
            if (!this.pdfViewer.show || !this.pdfViewer.autoScrollActive) {
                this.pdfViewer.autoScrollActive = false;
                if (window._pdfAutoScrollRaf) {
                    cancelAnimationFrame(window._pdfAutoScrollRaf);
                    window._pdfAutoScrollRaf = null;
                }
                return;
            }
            try {
                const container = document.getElementById('pdf-viewer-area');
                if (container) {
                    container.scrollBy(0, Math.pow(this.pdfViewer.autoScrollSpeed, 2) * 0.25);
                    if (container.scrollTop + container.clientHeight >= container.scrollHeight - 1) {
                        if (this.pdfViewer.currentPage < this.pdfViewer.numPages) {
                            this.pdfNextPage();
                            container.scrollTop = 0;
                        } else {
                            this.stopPdfAutoScroll();
                            return;
                        }
                    }
                } else {
                    this.stopPdfAutoScroll();
                    return;
                }
            } catch (e) {
                if (!this.pdfViewer.show) {
                    this.stopPdfAutoScroll();
                    return;
                }
            }
            window._pdfAutoScrollRaf = requestAnimationFrame(scrollLoop);
        };
        window._pdfAutoScrollRaf = requestAnimationFrame(scrollLoop);
    },
    stopPdfAutoScroll() {
        this.pdfViewer.autoScrollActive = false;
        if (window._pdfAutoScrollRaf) {
            cancelAnimationFrame(window._pdfAutoScrollRaf);
            window._pdfAutoScrollRaf = null;
        }
    },
    changePdfAutoScrollSpeed(amount) {
        this.pdfViewer.autoScrollSpeed = Math.max(1, Math.min(10, this.pdfViewer.autoScrollSpeed + amount));
    },
    renderPdfContinuousPage(pageNum) {
        if (!window._pdfDoc) return;
        const canvas = document.getElementById(`pdf-canvas-${pageNum}`);
        if (!canvas || canvas.getAttribute('data-rendered') === 'true') return;
        
        window._pdfDoc.getPage(pageNum).then(page => {
            const context = canvas.getContext('2d');
            const container = document.getElementById('pdf-continuous-container') || 
                              document.getElementById('share-pdf-continuous-container') || 
                              document.getElementById('share-folder-pdf-continuous-container');
            if (!container) return;
            
            let scale = 1.0;
            const unscaledViewport = page.getViewport({ scale: 1.0 });
            
            if (this.pdfViewer.zoom === 'width') {
                scale = (container.clientWidth - 32) / unscaledViewport.width;
            } else if (this.pdfViewer.zoom === 'height') {
                scale = (container.clientHeight - 32) / unscaledViewport.height;
            } else {
                scale = (parseInt(this.pdfViewer.zoom) || 100) / 100;
            }
            
            const outputScale = window.devicePixelRatio || 1;
            const viewport = page.getViewport({ scale: scale });
            
            canvas.width = Math.floor(viewport.width * outputScale);
            canvas.height = Math.floor(viewport.height * outputScale);
            canvas.style.width = Math.floor(viewport.width) + "px";
            canvas.style.height = Math.floor(viewport.height) + "px";
            
            const transform = outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : null;
            const renderContext = {
                canvasContext: context,
                viewport: viewport,
                transform: transform
            };
            
            page.render(renderContext).promise.then(() => {
                canvas.setAttribute('data-rendered', 'true');
            });
        });
    },
    trackPdfContinuousScroll(container) {
        if (this.pdfViewer.scrollMode !== 'continuous') return;
        const wrappers = container.querySelectorAll('.pdf-page-wrapper');
        let activePage = 1;
        let minDiff = Infinity;
        const containerTop = container.getBoundingClientRect().top;
        wrappers.forEach((wrapper) => {
            const rect = wrapper.getBoundingClientRect();
            const diff = Math.abs(rect.top - containerTop);
            if (diff < minDiff) {
                minDiff = diff;
                activePage = parseInt(wrapper.getAttribute('data-page'), 10);
            }
        });
        if (activePage !== this.pdfViewer.currentPage) {
            this.pdfViewer.currentPage = activePage;
            this.pdfViewer.pageProgress = Math.round((activePage / this.pdfViewer.numPages) * 100);
            if (this.pdfViewer.file && this.pdfViewer.file.id) {
                try { localStorage.setItem(`pdf-page-${this.pdfViewer.file.id}`, activePage); } catch(e) {}
            }
        }
    },
    togglePdfScrollMode() {
        const nextMode = this.pdfViewer.scrollMode === 'page' ? 'continuous' : 'page';
        this.pdfViewer.scrollMode = nextMode;
        if (this.pdfViewer.file && this.pdfViewer.file.id) {
            try { localStorage.setItem(`pdf-scroll-mode-${this.pdfViewer.file.id}`, nextMode); } catch(e) {}
        }
        if (nextMode === 'continuous') {
            this.$nextTick(() => {
                setTimeout(() => {
                    const container = document.getElementById('pdf-continuous-container') || 
                                      document.getElementById('share-pdf-continuous-container') || 
                                      document.getElementById('share-folder-pdf-continuous-container');
                    if (container) {
                        const wrapper = container.querySelector(`.pdf-page-wrapper[data-page="${this.pdfViewer.currentPage}"]`);
                        if (wrapper) {
                            wrapper.scrollIntoView({ behavior: 'auto', block: 'start' });
                        }
                    }
                }, 100);
            });
        } else {
            this.renderPdfPage(this.pdfViewer.currentPage);
        }
    },
    };
}
