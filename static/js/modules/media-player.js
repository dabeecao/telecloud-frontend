import {
    ensureAudioPlayerLoaded,
    ensureVideoPlayerLoaded,
    artplayerI18n,
    findSubtitlesForVideo,
    buildArtplayerSubtitleSetting,
    buildSubtitleBackgroundSetting,
    buildSubtitleSizeSetting,
    buildSubtitleColorSetting,
    applySubtitleStyles,
    setupChapterDetection,
} from './loaders.js';

const PLAYBACK_POS_PREFIX = 'tc-media-pos-';
const REPEAT_MODE_KEY = 'tc-media-repeat';
const SHUFFLE_MODE_KEY = 'tc-media-shuffle';

const AUDIO_MIME_BY_EXT = {
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    m4b: 'audio/mp4',
    mp4: 'audio/mp4',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    opus: 'audio/opus',
    wav: 'audio/wav',
    flac: 'audio/flac',
    aac: 'audio/aac',
    webm: 'audio/webm',
};

export function getAudioMimeType(ext) {
    const clean = String(ext || '').trim().toLowerCase().replace(/^\./, '');
    return AUDIO_MIME_BY_EXT[clean] || 'audio/mpeg';
}

export function pickNextPlaylistIndex(
    length,
    currentIndex,
    { repeatMode = 'all', shuffleMode = false, direction = 1, isAutoEnd = false, rng = Math.random } = {}
) {
    if (!Number.isFinite(length) || length <= 0) return -1;
    if (isAutoEnd && repeatMode === 'one') return currentIndex;
    if (isAutoEnd && repeatMode === 'off' && !shuffleMode && currentIndex >= length - 1) return -1;
    if (shuffleMode && length > 1) {
        let next = Math.floor(rng() * length);
        if (next === currentIndex) next = (currentIndex + 1) % length;
        return next;
    }
    const step = direction >= 0 ? 1 : -1;
    return (currentIndex + step + length) % length;
}

function loadStoredRepeatMode() {
    try {
        const v = localStorage.getItem(REPEAT_MODE_KEY);
        if (v === 'all' || v === 'one' || v === 'off') return v;
    } catch (e) {}
    return 'all';
}

function loadStoredShuffleMode() {
    try {
        return localStorage.getItem(SHUFFLE_MODE_KEY) === 'true';
    } catch (e) {}
    return false;
}

export function formatMediaTime(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function savePlaybackPosition(fileId, currentTime, duration, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
    if (!storage || !fileId) return;
    const cur = Number(currentTime);
    const dur = Number(duration);
    if (!Number.isFinite(cur) || !Number.isFinite(dur) || dur < 60) return;
    const key = PLAYBACK_POS_PREFIX + fileId;
    try {
        if (cur / dur >= 0.95) {
            storage.removeItem(key);
        } else if (cur >= 10) {
            storage.setItem(key, String(Math.floor(cur)));
        }
    } catch (e) {}
}

export function getSavedPlaybackPosition(fileId, duration, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
    if (!storage || !fileId) return 0;
    try {
        const raw = storage.getItem(PLAYBACK_POS_PREFIX + fileId);
        const saved = Number(raw);
        if (!Number.isFinite(saved) || saved < 10) return 0;
        const dur = Number(duration);
        if (Number.isFinite(dur) && dur > 0 && saved >= dur - 15) return 0;
        return saved;
    } catch (e) {
        return 0;
    }
}

export function clearPlaybackPosition(fileId, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
    if (!storage || !fileId) return;
    try {
        storage.removeItem(PLAYBACK_POS_PREFIX + fileId);
    } catch (e) {}
}

export function createMediaPlayerMixin({ isShare = false } = {}) {
    return {
    _saveActivePlaybackPosition() {
        const file = this.mediaPlayerModal?.file;
        if (!file?.id) return;
        if (this.mediaPlayerModal?.resumePrompt?.show) return;
        const p = this.mediaPlayerModal.isAudio ? this.plyrInstance : this.playerInstance;
        if (p) {
            savePlaybackPosition(file.id, p.currentTime, p.duration);
        }
    },
    confirmResumePlayback() {
        const prompt = this.mediaPlayerModal?.resumePrompt;
        if (!prompt?.show) return;
        const targetTime = prompt.time;
        this.mediaPlayerModal.resumePrompt = { show: false, time: 0, timeLabel: '', fileId: null };
        const p = this.mediaPlayerModal.isAudio ? this.plyrInstance : this.playerInstance;
        if (!p) return;
        try { p.currentTime = targetTime; } catch (e) {}
        try {
            const playRes = p.play?.();
            if (playRes && typeof playRes.catch === 'function') playRes.catch(() => {});
        } catch (e) {}
    },
    restartFromBeginning() {
        const prompt = this.mediaPlayerModal?.resumePrompt;
        const fileId = prompt?.fileId || this.mediaPlayerModal?.file?.id;
        this.mediaPlayerModal.resumePrompt = { show: false, time: 0, timeLabel: '', fileId: null };
        if (fileId) clearPlaybackPosition(fileId);
        const p = this.mediaPlayerModal.isAudio ? this.plyrInstance : this.playerInstance;
        if (!p) return;
        try { p.currentTime = 0; } catch (e) {}
        try {
            const playRes = p.play?.();
            if (playRes && typeof playRes.catch === 'function') playRes.catch(() => {});
        } catch (e) {}
    },
    dismissResumePrompt() {
        if (!this.mediaPlayerModal) return;
        this.mediaPlayerModal.resumePrompt = { show: false, time: 0, timeLabel: '', fileId: null };
    },
    _ensureMediaPagehideListener() {
        if (typeof window === 'undefined' || this._mediaPagehideBound) return;
        this._mediaPagehideBound = () => this._saveActivePlaybackPosition();
        window.addEventListener('pagehide', this._mediaPagehideBound);
    },
    _removeMediaPagehideListener() {
        if (typeof window === 'undefined' || !this._mediaPagehideBound) return;
        window.removeEventListener('pagehide', this._mediaPagehideBound);
        this._mediaPagehideBound = null;
    },
    cycleRepeatMode() {
        const order = ['all', 'one', 'off'];
        const cur = this.mediaPlayerModal.repeatMode || 'all';
        const next = order[(order.indexOf(cur) + 1) % order.length];
        this.mediaPlayerModal.repeatMode = next;
        try { localStorage.setItem(REPEAT_MODE_KEY, next); } catch (e) {}
    },
    toggleShuffleMode() {
        const next = !this.mediaPlayerModal.shuffleMode;
        this.mediaPlayerModal.shuffleMode = next;
        try { localStorage.setItem(SHUFFLE_MODE_KEY, String(next)); } catch (e) {}
    },
    _maybePrewarmNextTrack(currentTime, duration) {
        if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 20) return;
        if (duration - currentTime > 15) return;
        const modal = this.mediaPlayerModal;
        if (!modal || modal.repeatMode === 'one' || !modal.playlist || modal.playlist.length <= 1) return;
        if (modal.shuffleMode) return;
        const nextIdx = pickNextPlaylistIndex(modal.playlist.length, modal.playlistIndex, {
            repeatMode: modal.repeatMode || 'all',
            shuffleMode: false,
            direction: 1,
            isAutoEnd: true,
        });
        if (nextIdx < 0 || nextIdx === modal.playlistIndex) return;
        const nextFile = modal.playlist[nextIdx];
        if (!nextFile?.id || this._prewarmedTrackId === nextFile.id) return;
        this._prewarmedTrackId = nextFile.id;
        const nextUrl = isShare ? `/s/${this.shareToken}/file/${nextFile.id}/stream` : `/api/files/${nextFile.id}/stream`;
        if (typeof fetch === 'function') {
            fetch(nextUrl, { headers: { Range: 'bytes=0-16383' }, credentials: 'same-origin' })
                .then((res) => (res && res.body && typeof res.body.cancel === 'function' ? res.body.cancel() : res?.arrayBuffer?.()))
                .catch(() => {});
        }
    },
    _destroyArtplayer() {
        if (!this.playerInstance) return;
        const p = this.playerInstance;
        this.playerInstance = null;
        if (p._tcLocalSubUrl) {
            try { URL.revokeObjectURL(p._tcLocalSubUrl); } catch (e) {}
            p._tcLocalSubUrl = null;
        }
        try {
            const video = p.video;
            if (video) {
                video.pause();
                video.removeAttribute('src');
                video.load();
            }
        } catch (e) {}
        try { p.destroy(); } catch (e) {}
    },
    _clearMediaSession() {
        if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
        try {
            navigator.mediaSession.metadata = null;
            navigator.mediaSession.playbackState = 'none';
        } catch (e) {}
    },
    _updateMediaSession(file, thumbUrl, isAudio) {
        if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
        try {
            if (typeof MediaMetadata !== 'undefined') {
                navigator.mediaSession.metadata = new MediaMetadata({
                    title: file.filename,
                    artist: 'TeleCloud',
                    artwork: thumbUrl ? [{ src: thumbUrl, sizes: '320x320', type: 'image/jpeg' }] : [],
                });
            }
            const getActive = () => (isAudio ? this.plyrInstance : this.playerInstance);
            const setHandler = (action, fn) => {
                try { navigator.mediaSession.setActionHandler(action, fn); } catch (e) {}
            };
            setHandler('play', () => {
                const p = getActive();
                if (p && p.play) { try { p.play(); } catch (e) {} }
            });
            setHandler('pause', () => {
                const p = getActive();
                if (p && p.pause) { try { p.pause(); } catch (e) {} }
            });
            setHandler('previoustrack', () => this.playPrevTrack());
            setHandler('nexttrack', () => this.playNextTrack());
            setHandler('seekbackward', (details) => {
                const offset = details?.seekOffset || 10;
                const p = getActive();
                if (!p) return;
                if (isAudio && p.rewind) p.rewind(offset);
                else if (p.backward !== undefined) p.backward = offset;
            });
            setHandler('seekforward', (details) => {
                const offset = details?.seekOffset || 10;
                const p = getActive();
                if (!p) return;
                if (isAudio && p.forward) p.forward(offset);
                else if (p.forward !== undefined) p.forward = offset;
            });
            setHandler('seekto', (details) => {
                const p = getActive();
                if (p && typeof details?.seekTime === 'number') {
                    p.currentTime = details.seekTime;
                }
            });
        } catch (e) {}
    },
    _setMediaPlaybackState(state) {
        if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
        try { navigator.mediaSession.playbackState = state; } catch (e) {}
    },
    openMediaPlayer(file) {
        this.closeFileInfoModal();
        const ext = file.filename.split('.').pop().toLowerCase();
        const videoExts = ['mp4', 'webm', 'ogg', 'mov', 'mkv', 'ogv', '3gp', 'flv', 'wmv'];
        const audioExts = ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'opus', 'oga', 'aac', 'm4b'];
        const isAudio = audioExts.includes(ext);
        const streamUrl = isShare ? `/s/${this.shareToken}/file/${file.id}/stream` : `/api/files/${file.id}/stream`;
        const thumbUrl = isShare ? `/s/${this.shareToken}/file/${file.id}/thumb` : `/api/files/${file.id}/thumb`;
        
        const prevRepeat = this.mediaPlayerModal?.repeatMode || loadStoredRepeatMode();
        const prevShuffle = typeof this.mediaPlayerModal?.shuffleMode === 'boolean'
            ? this.mediaPlayerModal.shuffleMode
            : loadStoredShuffleMode();
        this._prewarmedTrackId = null;
        const openSeq = (this._mediaOpenSeq = (this._mediaOpenSeq || 0) + 1);

        this.mediaPlayerModal = {
            show: true,
            file: file,
            isAudio: isAudio,
            isPlaying: false,
            minimized: false,
            x: null,
            y: null,
            playlist: [],
            playlistIndex: -1,
            playlistOpen: false,
            bubbleMode: false,
            isDragging: false,
            repeatMode: prevRepeat,
            shuffleMode: prevShuffle,
            resumePrompt: { show: false, time: 0, timeLabel: '', fileId: null },
        };
        this.initPlaylist(file);
        this._ensureMediaPagehideListener();
        
        setTimeout(async () => {
            if (openSeq !== this._mediaOpenSeq || !this.mediaPlayerModal.show) return;
            const matchedSubs = isAudio
                ? []
                : findSubtitlesForVideo(file.filename, this.files || [], isShare, this.shareToken || '');
            if (isAudio) {
                await ensureAudioPlayerLoaded();
            } else {
                const needsAss = matchedSubs.length > 0 && matchedSubs[0].type === 'ass';
                await ensureVideoPlayerLoaded({ needsAss });
            }
            if (openSeq !== this._mediaOpenSeq || !this.mediaPlayerModal.show) return;
            this._destroyArtplayer();
            if (this.plyrInstance) { try { this.plyrInstance.destroy(); } catch(e){} this.plyrInstance = null; }
            
            // Network connection cleanup for previous audio
            const oldAudioEl = document.getElementById('cinema-audio-player');
            if (oldAudioEl) {
                try {
                    oldAudioEl.pause();
                    oldAudioEl.innerHTML = '';
                    oldAudioEl.load();
                } catch(e){}
            }
            
            const accentColor = getComputedStyle(document.body).getPropertyValue('--accent-color').trim() || '#3b82f6';
            this._updateMediaSession(file, thumbUrl, isAudio);
            let lastSavedAt = 0;
            let errorToasted = false;
            const notifyPlaybackError = (isAppleVideo = false) => {
                if (errorToasted || typeof this.showToast !== 'function') return;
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

            const hasSavedPos = getSavedPlaybackPosition(file.id) > 0;

            if (isAudio) {
                const plyrOpts = { controls: ['play-large', 'play', 'progress', 'current-time', 'duration', 'mute', 'settings'], settings: ['speed'], speed: { selected: 1, options: [0.5, 0.75, 1, 1.25, 1.5, 2] } };
                const audioEl = document.getElementById('cinema-audio-player');
                if (audioEl) {
                    audioEl.innerHTML = `<source src="${streamUrl}" type="${getAudioMimeType(ext)}">`;
                    this.plyrInstance = new Plyr(audioEl, plyrOpts);
                    this.plyrInstance.on('play', () => {
                        errorToasted = false;
                        if (this.mediaPlayerModal.resumePrompt?.show) {
                            this.dismissResumePrompt();
                        }
                        this.mediaPlayerModal.isPlaying = true;
                        this._setMediaPlaybackState('playing');
                    });
                    this.plyrInstance.on('pause', () => {
                        this.mediaPlayerModal.isPlaying = false;
                        this._setMediaPlaybackState('paused');
                        if (!this.mediaPlayerModal.resumePrompt?.show) {
                            savePlaybackPosition(file.id, this.plyrInstance?.currentTime, this.plyrInstance?.duration);
                        }
                    });
                    this.plyrInstance.on('loadedmetadata', () => {
                        const saved = getSavedPlaybackPosition(file.id, this.plyrInstance?.duration);
                        if (saved > 0 && this.plyrInstance) {
                            try { this.plyrInstance?.pause?.(); } catch (e) {}
                            this.mediaPlayerModal.resumePrompt = {
                                show: true,
                                time: saved,
                                timeLabel: formatMediaTime(saved),
                                fileId: file.id,
                            };
                        } else {
                            this.dismissResumePrompt();
                            if (openSeq === this._mediaOpenSeq && this.mediaPlayerModal.show) {
                                try {
                                    const p = this.plyrInstance?.play?.();
                                    if (p && typeof p.catch === 'function') p.catch(() => {});
                                } catch (e) {}
                            }
                        }
                    });
                    this.plyrInstance.on('timeupdate', () => {
                        const cur = this.plyrInstance?.currentTime;
                        const dur = this.plyrInstance?.duration;
                        this._maybePrewarmNextTrack(cur, dur);
                        if (this.mediaPlayerModal.resumePrompt?.show) return;
                        const now = Date.now();
                        if (now - lastSavedAt < 5000) return;
                        lastSavedAt = now;
                        savePlaybackPosition(file.id, cur, dur);
                    });
                    this.plyrInstance.on('error', () => notifyPlaybackError(false));
                    this.plyrInstance.on('ended', () => {
                        clearPlaybackPosition(file.id);
                        if (this.mediaPlayerModal.repeatMode === 'one' && this.plyrInstance) {
                            this.plyrInstance.currentTime = 0;
                            try {
                                const p = this.plyrInstance.play();
                                if (p && typeof p.catch === 'function') p.catch(() => {});
                            } catch (e) {}
                            return;
                        }
                        this.playNextTrack({ isAutoEnd: true });
                    });
                    if (!hasSavedPos) {
                        setTimeout(() => {
                            if (openSeq !== this._mediaOpenSeq || !this.mediaPlayerModal.show) return;
                            try {
                                const p = this.plyrInstance?.play?.();
                                if (p && typeof p.catch === 'function') p.catch(() => {});
                            } catch(e) {
                                try {
                                    const p = audioEl.play();
                                    if (p && typeof p.catch === 'function') p.catch(() => {});
                                } catch(err){}
                            }
                        }, 100);
                    }
                }
            } else {
                this.playerInstance = new Artplayer({
                    logger: false,
                    container: '#cinema-video-player',
                    lang: this.lang === 'vi' ? 'vi' : 'en',
                    i18n: artplayerI18n,
                    url: streamUrl,
                    poster: thumbUrl,
                    title: file.filename,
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
                    autoplay: !hasSavedPos,
                    airplay: true,
                    type: ext === 'mkv' ? 'mp4' : ext,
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
                        buildArtplayerSubtitleSetting(file.filename, this.files || [], isShare, this.shareToken || '', (k) => this.t(k)),
                        buildSubtitleBackgroundSetting((k) => this.t(k)),
                        buildSubtitleSizeSetting((k) => this.t(k)),
                        buildSubtitleColorSetting((k) => this.t(k))
                    ],
                    plugins: (function() {
                        const plugins = [];
                        if (window.artplayerPluginJassub && matchedSubs.length > 0 && matchedSubs[0].type === 'ass') {
                            plugins.push(window.artplayerPluginJassub({ subUrl: matchedSubs[0].url }));
                        }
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
                setupChapterDetection(this.playerInstance, file.filename, this.files || [], isShare, this.shareToken || '');
                this.playerInstance.on('ready', () => {
                    applySubtitleStyles(this.playerInstance);
                    const saved = getSavedPlaybackPosition(file.id, this.playerInstance?.duration);
                    if (saved > 0 && this.playerInstance) {
                        try { this.playerInstance.pause(); } catch (e) {}
                        this.mediaPlayerModal.resumePrompt = {
                            show: true,
                            time: saved,
                            timeLabel: formatMediaTime(saved),
                            fileId: file.id,
                        };
                    } else {
                        try { this.playerInstance.play(); } catch (e) {}
                    }
                });
                this.playerInstance.on('video:timeupdate', () => {
                    const cur = this.playerInstance?.currentTime;
                    const dur = this.playerInstance?.duration;
                    this._maybePrewarmNextTrack(cur, dur);
                    if (this.mediaPlayerModal.resumePrompt?.show) return;
                    const now = Date.now();
                    if (now - lastSavedAt < 5000) return;
                    lastSavedAt = now;
                    savePlaybackPosition(file.id, cur, dur);
                });
                this.playerInstance.on('video:ended', () => {
                    clearPlaybackPosition(file.id);
                    if (this.mediaPlayerModal.repeatMode === 'one' && this.playerInstance) {
                        this.playerInstance.currentTime = 0;
                        try { this.playerInstance.play(); } catch (e) {}
                        return;
                    }
                    this.playNextTrack({ isAutoEnd: true });
                });
                this.playerInstance.on('play', () => {
                    errorToasted = false;
                    if (this.mediaPlayerModal.resumePrompt?.show) {
                        this.dismissResumePrompt();
                    }
                    this.mediaPlayerModal.isPlaying = true;
                    this._setMediaPlaybackState('playing');
                });
                this.playerInstance.on('pause', () => {
                    this.mediaPlayerModal.isPlaying = false;
                    this._setMediaPlaybackState('paused');
                    if (!this.mediaPlayerModal.resumePrompt?.show) {
                        savePlaybackPosition(file.id, this.playerInstance?.currentTime, this.playerInstance?.duration);
                    }
                });
                this.playerInstance.on('error', () => {
                    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
                    const isApple = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Safari') && !ua.includes('Chrome') && !ua.includes('Edg'));
                    notifyPlaybackError(isApple);
                });
                this.playerInstance.on('fullscreen', (state) => document.body.classList.toggle('art-fullscreen-active', state));
                this.playerInstance.on('fullscreenWeb', (state) => document.body.classList.toggle('art-fullscreen-active', state));
            }
        }, 50);
    },
    closeMediaPlayerModal() {
        this._mediaOpenSeq = (this._mediaOpenSeq || 0) + 1;
        this._saveActivePlaybackPosition();
        this._removeMediaPagehideListener();
        this._prewarmedTrackId = null;
        this.mediaPlayerModal.show = false;
        this.mediaPlayerModal.isPlaying = false;
        this.mediaPlayerModal.resumePrompt = { show: false, time: 0, timeLabel: '', fileId: null };
        this._clearMediaSession();
        this._destroyArtplayer();
        if (this.plyrInstance) {
            try { this.plyrInstance.destroy(); } catch(e){}
            this.plyrInstance = null;
        }
        const audioEl = document.getElementById('cinema-audio-player');
        if (audioEl) {
            try {
                audioEl.pause();
                audioEl.innerHTML = '';
                audioEl.load();
            } catch(e){}
        }
        setTimeout(() => {
            if (!this.mediaPlayerModal.show) {
                this.mediaPlayerModal.minimized = false;
                this.mediaPlayerModal.x = null;
                this.mediaPlayerModal.y = null;
                this.mediaPlayerModal.file = null;
            }
        }, 300);
    },
    startDrag(e) {
        if (!this.mediaPlayerModal.minimized) return;
        if (e.target.closest('button') || e.target.closest('a') || e.target.closest('audio') || e.target.closest('video')) {
            return;
        }
        if (!e.type.startsWith('touch')) {
            e.preventDefault();
        }
        const modalEl = e.currentTarget.closest('.fixed');
        if (!modalEl) return;
        const rect = modalEl.getBoundingClientRect();
        if (this.mediaPlayerModal.x === null) {
            this.mediaPlayerModal.x = rect.left;
            this.mediaPlayerModal.y = rect.top;
        }
        const clientX = e.type.startsWith('touch') ? e.touches[0].clientX : e.clientX;
        const clientY = e.type.startsWith('touch') ? e.touches[0].clientY : e.clientY;
        const dragStartX = clientX;
        const dragStartY = clientY;
        const playerStartX = this.mediaPlayerModal.x;
        const playerStartY = this.mediaPlayerModal.y;
        this.mediaPlayerModal.isDragging = false;
        let moved = false;
        const onDrag = (moveEvent) => {
            if (moveEvent.cancelable) {
                moveEvent.preventDefault();
            }
            const curX = moveEvent.type.startsWith('touch') ? moveEvent.touches[0].clientX : moveEvent.clientX;
            const curY = moveEvent.type.startsWith('touch') ? moveEvent.touches[0].clientY : moveEvent.clientY;
            const deltaX = curX - dragStartX;
            const deltaY = curY - dragStartY;
            if (Math.abs(deltaX) > 5 || Math.abs(deltaY) > 5) {
                moved = true;
                this.mediaPlayerModal.isDragging = true;
            }
            let newX = playerStartX + deltaX;
            let newY = playerStartY + deltaY;
            const screenWidth = window.innerWidth;
            const screenHeight = window.innerHeight;
            const playerWidth = rect.width;
            const playerHeight = rect.height;
            if (newX < 10) newX = 10;
            if (newX > screenWidth - playerWidth - 10) newX = screenWidth - playerWidth - 10;
            if (newY < 10) newY = 10;
            if (newY > screenHeight - playerHeight - 10) newY = screenHeight - playerHeight - 10;
            this.mediaPlayerModal.x = newX;
            this.mediaPlayerModal.y = newY;
        };
        const onDragEnd = () => {
            document.removeEventListener('mousemove', onDrag);
            document.removeEventListener('mouseup', onDragEnd);
            document.removeEventListener('touchmove', onDrag);
            document.removeEventListener('touchend', onDragEnd);
            if (moved) {
                setTimeout(() => {
                    this.mediaPlayerModal.isDragging = false;
                }, 50);
            }
        };
        document.addEventListener('mousemove', onDrag);
        document.addEventListener('mouseup', onDragEnd);
        document.addEventListener('touchmove', onDrag, { passive: false });
        document.addEventListener('touchend', onDragEnd);
    },
    initPlaylist(currentFile) {
        const ext = currentFile.filename.split('.').pop().toLowerCase();
        const videoExts = ['mp4', 'webm', 'ogg', 'mov', 'mkv', 'ogv', '3gp', 'flv', 'wmv'];
        const audioExts = ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'opus', 'oga', 'aac', 'm4b'];
        const allFiles = this.filteredFiles || [];
        this.mediaPlayerModal.playlist = allFiles.filter(f => {
            const fExt = f.filename.split('.').pop().toLowerCase();
            return videoExts.includes(fExt) || audioExts.includes(fExt);
        });
        this.mediaPlayerModal.playlistIndex = this.mediaPlayerModal.playlist.findIndex(f => String(f.id) === String(currentFile.id));
    },
    playTrackByIndex(index) {
        if (index < 0 || index >= this.mediaPlayerModal.playlist.length) return;
        const file = this.mediaPlayerModal.playlist[index];
        const minimized = this.mediaPlayerModal.minimized;
        const playlist = this.mediaPlayerModal.playlist;
        const playlistOpen = this.mediaPlayerModal.playlistOpen;
        const x = this.mediaPlayerModal.x;
        const y = this.mediaPlayerModal.y;
        const repeatMode = this.mediaPlayerModal.repeatMode || 'all';
        const shuffleMode = !!this.mediaPlayerModal.shuffleMode;

        this._saveActivePlaybackPosition();
        this.openMediaPlayer(file);

        this.mediaPlayerModal.minimized = minimized;
        this.mediaPlayerModal.playlist = playlist;
        this.mediaPlayerModal.playlistIndex = index;
        this.mediaPlayerModal.playlistOpen = playlistOpen;
        this.mediaPlayerModal.x = x;
        this.mediaPlayerModal.y = y;
        this.mediaPlayerModal.bubbleMode = false;
        this.mediaPlayerModal.repeatMode = repeatMode;
        this.mediaPlayerModal.shuffleMode = shuffleMode;
    },
    playNextTrack({ isAutoEnd = false } = {}) {
        const nextIndex = pickNextPlaylistIndex(
            this.mediaPlayerModal.playlist.length,
            this.mediaPlayerModal.playlistIndex,
            {
                repeatMode: this.mediaPlayerModal.repeatMode || 'all',
                shuffleMode: !!this.mediaPlayerModal.shuffleMode,
                direction: 1,
                isAutoEnd,
            }
        );
        if (nextIndex < 0) return;
        this.playTrackByIndex(nextIndex);
    },
    playPrevTrack() {
        const prevIndex = pickNextPlaylistIndex(
            this.mediaPlayerModal.playlist.length,
            this.mediaPlayerModal.playlistIndex,
            {
                repeatMode: this.mediaPlayerModal.repeatMode || 'all',
                shuffleMode: !!this.mediaPlayerModal.shuffleMode,
                direction: -1,
                isAutoEnd: false,
            }
        );
        if (prevIndex < 0) return;
        this.playTrackByIndex(prevIndex);
    },
    };
}
