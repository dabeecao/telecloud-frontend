export function createImageLightboxMixin() {
    const preloadedUrls = new Set();
    let touchStartX = 0;
    let touchStartY = 0;
    let touchActive = false;

    const preloadUrl = (url) => {
        if (!url || typeof Image === 'undefined' || preloadedUrls.has(url)) return;
        if (preloadedUrls.size >= 32) {
            const first = preloadedUrls.values().next().value;
            preloadedUrls.delete(first);
        }
        preloadedUrls.add(url);
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
    };

    return {
    _preloadAdjacentImages() {
        const list = (this.imageViewer?.isSlideshow && this.imageViewer.slideshowFiles?.length > 1)
            ? this.imageViewer.slideshowFiles
            : (this.imageFiles || []);
        if (list.length <= 1 || !this.imageViewer?.currentFile) return;
        const idx = list.findIndex(f => String(f.id) === String(this.imageViewer.currentFile.id));
        if (idx === -1) return;
        const urlFor = (f) => this.shareToken ? `/s/${this.shareToken}/file/${f.id}/stream` : `/api/files/${f.id}/stream`;
        const nextFile = list[(idx + 1) % list.length];
        const prevFile = list[(idx - 1 + list.length) % list.length];
        if (nextFile) preloadUrl(urlFor(nextFile));
        if (prevFile && prevFile.id !== nextFile?.id) preloadUrl(urlFor(prevFile));
    },
    handleLightboxTouchStart(e) {
        if (!e.touches || e.touches.length !== 1) {
            touchActive = false;
            return;
        }
        touchActive = true;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
    },
    handleLightboxTouchEnd(e) {
        if (!touchActive || this.lightboxZoomed || !e.changedTouches || e.changedTouches.length !== 1) {
            touchActive = false;
            return;
        }
        touchActive = false;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3) {
            if (dx < 0) this.nextImage();
            else this.prevImage();
        }
    },
    openImageViewer(src, filename, file = null) {
        if (this.imageViewer.src === src && this.imageViewer.filename === filename) {
            this.imageViewer.show = true;
            if (file) {
                this.imageViewer.currentFile = file;
            }
            return;
        }
        this.lightboxLoading = true;
        this.imageViewer = { 
            show: true, 
            src, 
            filename, 
            currentFile: file,
            isSlideshow: this.imageViewer.isSlideshow,
            slideshowInterval: this.imageViewer.slideshowInterval,
            slideshowSpeed: this.imageViewer.slideshowSpeed || 5000,
            slideshowFiles: this.imageViewer.slideshowFiles || [],
            slideshowIndex: this.imageViewer.slideshowIndex || 0,
            transitionDirection: this.imageViewer.transitionDirection || 'next'
        };
    },
    onLightboxImageLoad() {
        this.lightboxLoading = false;
        this._preloadAdjacentImages();
        if (this.imageViewer.isSlideshow && this.imageViewer.slideshowInterval) {
            if (this.imageViewer.slideshowInterval !== 'waiting') {
                clearTimeout(this.imageViewer.slideshowInterval);
            }
            this.imageViewer.slideshowInterval = setTimeout(() => {
                this.nextSlideshowImage();
            }, this.imageViewer.slideshowSpeed);
        }
    },
    prevImage() {
        this.imageViewer.transitionDirection = 'prev';
        if (this.imageViewer.isSlideshow && this.imageViewer.slideshowFiles.length > 0) {
            this.prevSlideshowImage();
            return;
        }
        const images = this.imageFiles;
        if (images.length <= 1 || !this.imageViewer.currentFile) return;
        const currentIndex = images.findIndex(f => String(f.id) === String(this.imageViewer.currentFile.id));
        if (currentIndex === -1) return;
        let prevIndex = currentIndex - 1;
        if (prevIndex < 0) prevIndex = images.length - 1;
        const prevFile = images[prevIndex];
        this.lightboxLoading = true;
        let src = '';
        if (this.shareToken) {
            src = `/s/${this.shareToken}/file/${prevFile.id}/stream`;
        } else {
            src = `/api/files/${prevFile.id}/stream`;
        }
        this.imageViewer.src = src;
        this.imageViewer.filename = prevFile.filename;
        this.imageViewer.currentFile = prevFile;
    },
    nextImage() {
        this.imageViewer.transitionDirection = 'next';
        if (this.imageViewer.isSlideshow && this.imageViewer.slideshowFiles.length > 0) {
            this.nextSlideshowImage();
            return;
        }
        const images = this.imageFiles;
        if (images.length <= 1 || !this.imageViewer.currentFile) return;
        const currentIndex = images.findIndex(f => String(f.id) === String(this.imageViewer.currentFile.id));
        if (currentIndex === -1) return;
        let nextIndex = currentIndex + 1;
        if (nextIndex >= images.length) nextIndex = 0;
        const nextFile = images[nextIndex];
        this.lightboxLoading = true;
        let src = '';
        if (this.shareToken) {
            src = `/s/${this.shareToken}/file/${nextFile.id}/stream`;
        } else {
            src = `/api/files/${nextFile.id}/stream`;
        }
        this.imageViewer.src = src;
        this.imageViewer.filename = nextFile.filename;
        this.imageViewer.currentFile = nextFile;
    },
    startSlideshow() {
        if (this.imageViewer.slideshowInterval && this.imageViewer.slideshowInterval !== 'waiting') {
            clearTimeout(this.imageViewer.slideshowInterval);
        }
        this.imageViewer.isSlideshow = true;
        if (!this.lightboxLoading) {
            this.imageViewer.slideshowInterval = setTimeout(() => {
                this.nextSlideshowImage();
            }, this.imageViewer.slideshowSpeed);
        } else {
            this.imageViewer.slideshowInterval = 'waiting';
        }
    },
    stopSlideshow() {
        if (this.imageViewer.slideshowInterval && this.imageViewer.slideshowInterval !== 'waiting') {
            clearTimeout(this.imageViewer.slideshowInterval);
        }
        this.imageViewer.slideshowInterval = null;
        this.imageViewer.isSlideshow = false;
    },
    toggleSlideshow() {
        if (this.imageViewer.slideshowInterval) {
            this.stopSlideshow();
        } else {
            this.startSlideshow();
        }
    },
    nextSlideshowImage() {
        this.imageViewer.transitionDirection = 'next';
        const files = this.imageViewer.slideshowFiles;
        if (!files || files.length === 0) return;
        // Only 1 image: reschedule timer without reloading (src unchanged → @load won't fire)
        if (files.length === 1) {
            if (this.imageViewer.slideshowInterval && this.imageViewer.slideshowInterval !== 'waiting') {
                clearTimeout(this.imageViewer.slideshowInterval);
            }
            if (this.imageViewer.slideshowInterval !== null) {
                this.imageViewer.slideshowInterval = setTimeout(() => {
                    this.nextSlideshowImage();
                }, this.imageViewer.slideshowSpeed);
            }
            return;
        }
        let nextIndex = this.imageViewer.slideshowIndex + 1;
        if (nextIndex >= files.length) nextIndex = 0;
        this.imageViewer.slideshowIndex = nextIndex;
        const nextFile = files[nextIndex];
        
        let wasPlaying = !!this.imageViewer.slideshowInterval;
        if (this.imageViewer.slideshowInterval && this.imageViewer.slideshowInterval !== 'waiting') {
            clearTimeout(this.imageViewer.slideshowInterval);
        }
        this.imageViewer.slideshowInterval = wasPlaying ? 'waiting' : null;

        this.lightboxLoading = true;
        let src = '';
        if (this.shareToken) {
            src = `/s/${this.shareToken}/file/${nextFile.id}/stream`;
        } else {
            src = `/api/files/${nextFile.id}/stream`;
        }
        this.imageViewer.src = src;
        this.imageViewer.filename = nextFile.filename;
        this.imageViewer.currentFile = nextFile;
    },
    prevSlideshowImage() {
        this.imageViewer.transitionDirection = 'prev';
        const files = this.imageViewer.slideshowFiles;
        if (!files || files.length === 0) return;
        // Only 1 image: reschedule timer without reloading
        if (files.length === 1) {
            if (this.imageViewer.slideshowInterval && this.imageViewer.slideshowInterval !== 'waiting') {
                clearTimeout(this.imageViewer.slideshowInterval);
            }
            if (this.imageViewer.slideshowInterval !== null) {
                this.imageViewer.slideshowInterval = setTimeout(() => {
                    this.nextSlideshowImage();
                }, this.imageViewer.slideshowSpeed);
            }
            return;
        }
        let prevIndex = this.imageViewer.slideshowIndex - 1;
        if (prevIndex < 0) prevIndex = files.length - 1;
        this.imageViewer.slideshowIndex = prevIndex;
        const prevFile = files[prevIndex];
        
        let wasPlaying = !!this.imageViewer.slideshowInterval;
        if (this.imageViewer.slideshowInterval && this.imageViewer.slideshowInterval !== 'waiting') {
            clearTimeout(this.imageViewer.slideshowInterval);
        }
        this.imageViewer.slideshowInterval = wasPlaying ? 'waiting' : null;

        this.lightboxLoading = true;
        let src = '';
        if (this.shareToken) {
            src = `/s/${this.shareToken}/file/${prevFile.id}/stream`;
        } else {
            src = `/api/files/${prevFile.id}/stream`;
        }
        this.imageViewer.src = src;
        this.imageViewer.filename = prevFile.filename;
        this.imageViewer.currentFile = prevFile;
    },
    startSelectedSlideshow() {
        let slideshowFiles = [];
        const imgExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'heic', 'heif'];
        if (this.selectedIds && this.selectedIds.length > 0) {
            let selectedFiles = this.files.filter(f => this.selectedIds.includes(f.id));
            slideshowFiles = selectedFiles.filter(f => !f.is_folder && imgExts.includes(f.filename.split('.').pop().toLowerCase()));
            if (slideshowFiles.length === 0) {
                this.showToast(this.t('slideshow_no_images_selected'), 'error');
                return;
            }
        } else {
            slideshowFiles = this.imageFiles;
            if (slideshowFiles.length === 0) {
                this.showToast(this.t('no_images_to_play'), 'error');
                return;
            }
        }
        this.imageViewer.isSlideshow = true;
        this.imageViewer.slideshowFiles = slideshowFiles;
        this.imageViewer.slideshowIndex = 0;
        this.imageViewer.slideshowSpeed = 5000;
        const firstFile = slideshowFiles[0];
        let src = '';
        if (this.shareToken) {
            src = `/s/${this.shareToken}/file/${firstFile.id}/stream`;
        } else {
            src = `/api/files/${firstFile.id}/stream`;
        }
        this.openImageViewer(src, firstFile.filename, firstFile);
        this.startSlideshow();
    },
    };
}
