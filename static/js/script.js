/**
 * Entry bundle for authenticated dashboard: index.html
 */
import Alpine from 'alpinejs';
import collapse from '@alpinejs/collapse';
import { SessionUpload, createXhrTransport, getSessionConfig, shouldUseSessions } from './chunked-upload.js';
import {
    silenceArtplayerLogs,
    initLazyObservers,
    ensurePrismLoaded,
} from './modules/loaders.js';
import { createMediaPlayerMixin } from './modules/media-player.js';
import { createImageLightboxMixin } from './modules/image-lightbox.js';
import { createComicReaderMixin } from './modules/comic-reader.js';
import { createEpubReaderMixin } from './modules/epub-reader.js';
import { createPdfViewerMixin } from './modules/pdf-viewer.js';
import { apiFetch } from './modules/api-client.js';

silenceArtplayerLogs();
initLazyObservers();
Alpine.plugin(collapse);
window.Alpine = Alpine;

// Resumable upload sessions (large files). Kept outside the Alpine component on purpose:
// Alpine's reactive proxies break promises and class instances with internal state.
const sessionUploads = new Map(); // taskId -> SessionUpload
let sessionCfgCache = null;       // { at, promise } of GET /api/uploads/config (60 s)
const sessionTransport = createXhrTransport(() => TeleCloud.getCsrfToken());

function cloudApp(bootstrapOrLoggedIn, isAdmin = true, storageUsed = 0, webdavEnabled = false, webdavUser = '', webdavPassword = '', uploadAPIEnabled = false, uploadAPIKey = '', globalWebdavEnabled = true, globalAPIEnabled = true, webauthnRPID = '', webauthnOrigins = '', initialTheme = 'system', s3Enabled = false, s3AccessKey = '', s3SecretKey = '', globalS3Enabled = true, forceChange = false, logGroupId = '', initialBotTokens = '', initialBotStatuses = '{}', initialTelegramUserId = '', initialBotPoolUploadFolder = '') {
    const cfg = (bootstrapOrLoggedIn && typeof bootstrapOrLoggedIn === 'object') ? bootstrapOrLoggedIn : null;
    if (cfg) {
        bootstrapOrLoggedIn = Boolean(cfg.is_logged_in);
        isAdmin = cfg.is_admin ?? false;
        storageUsed = Number(cfg.storage_used ?? 0);
        webdavEnabled = Boolean(cfg.webdav_enabled);
        webdavUser = cfg.webdav_user || '';
        webdavPassword = '';
        uploadAPIEnabled = Boolean(cfg.upload_api_enabled);
        uploadAPIKey = cfg.upload_api_key || '';
        globalWebdavEnabled = cfg.global_webdav_enabled ?? true;
        globalAPIEnabled = cfg.global_api_enabled ?? true;
        webauthnRPID = cfg.webauthn_rpid || '';
        webauthnOrigins = cfg.webauthn_rporigin || '';
        initialTheme = cfg.theme || 'system';
        s3Enabled = Boolean(cfg.s3_enabled);
        s3AccessKey = cfg.s3_access_key || '';
        s3SecretKey = cfg.s3_secret_key || '';
        globalS3Enabled = cfg.global_s3_enabled ?? true;
        forceChange = Boolean(cfg.force_change);
        logGroupId = cfg.log_group_id || '';
        initialBotTokens = cfg.bot_tokens || '';
        initialBotStatuses = cfg.bot_statuses ?? '{}';
        initialTelegramUserId = cfg.telegram_user_id || '';
        initialBotPoolUploadFolder = cfg.bot_pool_upload_folder || 'TelegramUpload';
    }
    let parsedBotStatuses = {};
    if (initialBotStatuses && typeof initialBotStatuses === 'object') {
        parsedBotStatuses = initialBotStatuses;
    } else if (typeof initialBotStatuses === 'string' && initialBotStatuses.trim() !== '') {
        try {
            parsedBotStatuses = JSON.parse(initialBotStatuses);
        } catch (e) {
            parsedBotStatuses = {};
        }
    }
    return {
        isLoggedIn: bootstrapOrLoggedIn,
        isAdmin: isAdmin,
        forceChange: forceChange,
        storageUsed: storageUsed,
        webdavEnabled: webdavEnabled,
        webdavUser: webdavUser,
        webdavPassword: webdavPassword,
        uploadAPIEnabled: uploadAPIEnabled,
        uploadAPIKey: uploadAPIKey,
        globalWebdavEnabled: globalWebdavEnabled,
        globalAPIEnabled: globalAPIEnabled,
        globalS3Enabled: globalS3Enabled,
        showAPIKey: false,
        childAPIKey: '',
        showChildAPIKey: false,
        s3Enabled: s3Enabled,
        s3AccessKey: s3AccessKey,
        s3SecretKey: s3SecretKey,
        ytdlpEnabled: false,
        ytdlpUrl: '',
        ytdlpLoading: false,
        ytdlpInfo: null,
        ytdlpSelectedFormat: '',
        ytdlpDownloadType: 'video',
        ytdlpHasCookie: false,
        torrentEnabled: false,
        torrentInput: '',
        torrentLoading: false,
        storageTotal: 0,
        storageFree: 0,
        currentTheme: initialTheme || 'system',
        batchDownload: {
            active: false,
            total: 0,
            current: 0,
            error: false
        },
        uploadQueue: [],
        backupInfo: { last_time: '', status: '', is_running: false, sqlite_only: false },
        restoreLoading: false,
        logGroupId: logGroupId,
        botTokens: initialBotTokens ? initialBotTokens.split(',').filter(t => t.trim() !== '').map(t => ({ value: t, isSaved: true })) : [],
        botStatuses: parsedBotStatuses,
        botAdminIds: '',
        botPoolUploadFolder: '',
        botUserSettingsForm: {
            telegramUserId: initialTelegramUserId || '',
            botPoolUploadFolder: initialBotPoolUploadFolder || 'TelegramUpload'
        },
        botUserSettingsLoading: false,
        botLoading: false,
        restartingApp: false,
        childSuccessModal: {
            show: false,
            title: '',
            username: '',
            password: '',
            showPassword: false,
            copiedUsername: false,
            copiedPassword: false,
            copiedBoth: false
        },
        async copyTextToSystemClipboard(text, type) {
            try {
                await TeleCloud.copyToClipboard(text);
                const msg = type === 'username' ? (this.t('username_copied') || 'Username copied!') : (this.t('password_copied') || 'Password copied!');
                this.showToast(msg, 'success');
                if (type === 'username') {
                    this.childSuccessModal.copiedUsername = true;
                    setTimeout(() => { this.childSuccessModal.copiedUsername = false; }, 2000);
                } else if (type === 'password') {
                    this.childSuccessModal.copiedPassword = true;
                    setTimeout(() => { this.childSuccessModal.copiedPassword = false; }, 2000);
                }
            } catch (err) {
                this.showToast('Failed to copy', 'error');
            }
        },
        async copyCredentials() {
            const text = `Username: ${this.childSuccessModal.username}\nPassword: ${this.childSuccessModal.password}`;
            try {
                await TeleCloud.copyToClipboard(text);
                this.showToast(this.t('credentials_copied') || 'Username and Password copied!', 'success');
                this.childSuccessModal.copiedBoth = true;
                setTimeout(() => { this.childSuccessModal.copiedBoth = false; }, 2000);
            } catch (err) {
                this.showToast('Failed to copy', 'error');
            }
        },
        addBotToken() {
            this.botTokens.push({ value: '', isSaved: false });
        },
        removeBotToken(index) {
            this.botTokens.splice(index, 1);
        },
        maskToken(token) {
            if (!token) return '';
            const colonIdx = token.indexOf(':');
            if (colonIdx !== -1) {
                return token.substring(0, colonIdx) + '***';
            }
            if (token.length > 7) {
                return token.substring(0, 7) + '***';
            }
            return token + '***';
        },
        formatBotError(err) {
            if (!err) return '';
            let errStr = err.toLowerCase();
            if (errStr === 'offline') {
                return this.t('err_bot_offline') || 'Bot is offline/disabled.';
            }
            if (errStr === 'failed') {
                return this.t('err_bot_failed') || 'Bot failed to initialize at startup.';
            }
            if (errStr.includes('invalid') || errStr.includes('400') || errStr.includes('unauthorized')) {
                if (errStr.includes('peer') || errStr.includes('channel') || errStr.includes('chat') || errStr.includes('resolve')) {
                    return this.t('err_bot_peer_invalid') || 'Bot is not added to the Log Group or lacks permission to send messages.';
                }
                return this.t('err_bot_token_invalid') || 'Invalid or expired bot token. Please check again.';
            }
            if (errStr.includes('write_forbidden') || errStr.includes('forbidden') || errStr.includes('write')) {
                return this.t('err_bot_write_forbidden') || 'Bot lacks Admin permission in the Log Group to send messages.';
            }
            if (errStr.includes('timeout') || errStr.includes('deadline')) {
                return this.t('err_bot_timeout') || 'Telegram connection timed out. Please try again.';
            }
            return err;
        },
        async saveBotPool() {
            let filteredTokens = this.botTokens.map(t => t.value.trim()).filter(t => t !== '');
            this.botLoading = true;
            try {
                let r = await apiFetch('/api/settings/bot-pool', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        tokens: filteredTokens,
                        admin_ids: this.botAdminIds,
                        upload_folder: this.botPoolUploadFolder
                    })
                });
                let res = await r.json();
                if (!r.ok) throw new Error(res.error || 'Failed to save bot pool');

                this.botStatuses = {};
                let hasError = false;
                if (res.results) {
                    res.results.forEach(item => {
                        this.botStatuses[item.token] = item.status === 'success' ? 'success' : 'error:' + item.error;
                        if (item.status !== 'success') {
                            hasError = true;
                        }
                    });
                }

                // Update isSaved state for successfully verified tokens
                this.botTokens.forEach(t => {
                    const status = this.botStatuses[t.value];
                    if (status === 'success') {
                        t.isSaved = true;
                    }
                });

                if (hasError) {
                    this.showToast(this.t('bot_save_some_failed') || 'Some bot tokens failed verification', 'warning');
                } else {
                    this.showToast(this.t('toast_settings_saved'), 'success');
                }
            } catch (e) {
                this.showToast(e.message, 'error');
            } finally {
                this.botLoading = false;
            }
        },
        async saveBotUserSettings() {
            this.botUserSettingsLoading = true;
            try {
                let r = await apiFetch('/api/settings/bot-user', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        telegram_user_id: this.botUserSettingsForm.telegramUserId,
                        bot_pool_upload_folder: this.botUserSettingsForm.botPoolUploadFolder
                    })
                });
                let res = await r.json();
                if (!r.ok) {
                    if (res.error) {
                        throw new Error(this.t(res.error) || res.error);
                    }
                    throw new Error('Failed to save bot user settings');
                }
                this.showToast(this.t('toast_bot_user_saved') || 'Telegram bot upload settings saved successfully!', 'success');
            } catch (err) {
                this.showToast(err.message, 'error');
            } finally {
                this.botUserSettingsLoading = false;
            }
        },
        async restartApp() {
            const confirmed = await this.customConfirm(
                this.t('system_restart') || 'Restart Application',
                this.t('confirm_restart_app') || 'Are you sure you want to restart the application? This will temporarily interrupt active operations.',
                true // isDanger
            );
            if (!confirmed) {
                return;
            }
            this.restartingApp = true;
            try {
                let r = await apiFetch('/api/settings/restart', {
                    method: 'POST'
                });
                let res = await r.json();
                if (!r.ok) throw new Error(res.error || 'Failed to restart application');

                this.showToast(this.t('toast_restarting') || 'Server is restarting, please wait...', 'info');

                // Poll server status until it comes back up
                setTimeout(() => {
                    let checkInterval = setInterval(async () => {
                        try {
                            let ping = await apiFetch('/api/system/status');
                            if (ping.ok) {
                                clearInterval(checkInterval);
                                this.showToast(this.t('toast_restart_success') || 'Server restarted successfully!', 'success');
                                setTimeout(() => window.location.reload(), 1000);
                            }
                        } catch (e) {
                            // Server is still down, keep polling
                        }
                    }, 2000);
                }, 3000);
            } catch (e) {
                this.showToast(e.message, 'error');
                this.restartingApp = false;
            }
        },
        setTheme(theme) {
            this.currentTheme = theme;
            TeleCloud.applyTheme(theme);
            // Save to database
            let fd = new FormData();
            fd.append('theme', theme);
            apiFetch('/api/settings/user/theme', { method: 'POST', body: fd }).catch(e => console.error("Theme save failed:", e));
        },
        applyTheme() {
            TeleCloud.applyTheme(this.currentTheme);
        },
        get filteredYTDLPFormats() {
            if (!this.ytdlpInfo || !this.ytdlpInfo.formats) return [];
            return this.ytdlpInfo.formats.filter(f => {
                const vcodec = String(f.vcodec || '').toLowerCase();
                const acodec = String(f.acodec || '').toLowerCase();
                const res = String(f.resolution || '').toLowerCase();
                const note = String(f.format_note || f.format || '').toLowerCase();
                const ext = String(f.ext || '').toLowerCase();

                // Filter out non-media formats (thumbnails, storyboards)
                if (ext === 'mhtml' || ext === 'jpg' || ext === 'jpeg' || ext === 'png' ||
                    note.includes('storyboard') || note.includes('images')) return false;

                // isAudioOnly: vcodec is "none" OR resolution is "audio only"
                const isAudioOnly = vcodec === 'none' || res === 'audio only';

                if (this.ytdlpDownloadType === 'video') {
                    // For video: include formats that have video (not audio-only)
                    return !isAudioOnly;
                } else {
                    // For audio: include audio-only formats, prefer non-webm for better MP3 conversion
                    return isAudioOnly && acodec !== 'none' && acodec !== '';
                }
            }).sort((a, b) => {
                // Sort video by height desc, then filesize desc
                if (this.ytdlpDownloadType === 'video') {
                    return (b.height || 0) - (a.height || 0) ||
                        (b.filesize || b.filesize_approx || 0) - (a.filesize || a.filesize_approx || 0);
                }
                // Sort audio by filesize desc (higher bitrate usually = larger)
                return (b.filesize || b.filesize_approx || 0) - (a.filesize || a.filesize_approx || 0);
            });
        },
        formatQualityLabel(f) {
            if (!f) return '';
            let label = '';
            if (f.height && f.height > 0) {
                label = f.height + 'p';
            } else if (f.resolution && f.resolution !== 'audio only') {
                label = f.resolution;
            } else if (f.format_note) {
                const note = f.format_note.toLowerCase();
                if (note === 'medium') label = this.t('quality_medium');
                else if (note === 'low') label = this.t('quality_low');
                else if (note === 'tiny') label = this.t('quality_tiny');
                else if (note === 'ultralow') label = this.t('quality_ultralow');
                else label = f.format_note.charAt(0).toUpperCase() + f.format_note.slice(1);
            } else if (f.ext) {
                label = f.ext.toUpperCase();
            } else {
                label = 'Unknown';
            }

            // Standardize format display
            let ext = (f.ext || '').toUpperCase();
            if (this.ytdlpDownloadType === 'video') {
                // We force MP4 merger in backend for best compatibility
                ext = 'MP4';
            } else if (this.ytdlpDownloadType === 'audio') {
                // We force MP3 conversion in backend
                ext = 'MP3';
            }

            let size = '';
            const totalSize = f.filesize || f.filesize_approx;
            if (totalSize) size = ' - ' + this.formatBytes(totalSize);
            return `${label}${ext ? ' (' + ext + ')' : ''}${size}`;
        },
        webauthnRPID: webauthnRPID,
        webauthnOrigins: webauthnOrigins,
        currentTab: 'files',
        settingsTab: 'personal',
        viewMode: localStorage.getItem('viewMode') || 'list',
        toggleViewMode() {
            this.viewMode = this.viewMode === 'list' ? 'grid' : 'list';
            localStorage.setItem('viewMode', this.viewMode);
        },
        updateAvailable: false,
        changelog: [],
        latestReleaseUrl: '',
        sortBy: 'name',
        sortOrder: 'asc',
        settingsForm: { oldPassword: '', newPassword: '', confirmPassword: '' },
        users: [],
        userForm: { username: '', password: '' },
        isCreatingUser: false,
        isLoading: false,
        isRefreshing: false,
        isTrashLoading: false,
        isPreparingDownload: false,
        sharedLinksModal: false,
        sharePasswordModal: false,
        sharePasswordFile: null,
        sharePasswordEnabled: false,
        sharePasswordInput: '',
        sharedLinks: [],
        isSharedLinksLoading: false,
        sharedLinksSearchQuery: '',
        sharedLinksCurrentPage: 1,
        sharedLinksItemsPerPage: 10,
        trashFiles: [],
        trashSearchQuery: '',
        trashCurrentPage: 1,
        trashItemsPerPage: 10,
        ws: null,
        wsReconnectDelay: 2000,
        wsReconnectTimer: null,
        _passkeysLoaded: false,
        _ytdlpCookiesLoaded: false,
        _backupInfoLoaded: false,
        _childAPIKeyLoaded: false,
        lang: TeleCloud.lang,
        t(key, params) { return TeleCloud.t(key, params, this.lang); },
        handleCommonError(errorStr, defaultKey) {
            if (!errorStr) return this.t(defaultKey);
            const errorKey = 'err_' + errorStr.toLowerCase().replace(/ /g, '_');
            const translated = this.t(errorKey);
            return (translated !== errorKey) ? translated : (this.t(defaultKey) + ' (' + errorStr + ')');
        },
        async changePassword() {
            if (this.settingsForm.newPassword !== this.settingsForm.confirmPassword) {
                this.showToast(this.t('toast_pass_mismatch'), 'error');
                return;
            }
            let fd = new FormData();
            // When force-changing, old_password is unknown (temp password generated by server),
            // so we omit it. The backend skips verification for force_password_change users.
            if (!this.forceChange) {
                fd.append('old_password', this.settingsForm.oldPassword);
            }
            fd.append('new_password', this.settingsForm.newPassword);
            try {
                let res = await apiFetch('/api/settings/password', { method: 'POST', body: fd });
                if (res.ok) {
                    this.showToast(this.t('toast_pass_changed'), 'success');
                    this.settingsForm = { oldPassword: '', newPassword: '', confirmPassword: '' };
                    this.forceChange = false;
                } else {
                    let d = await res.json();
                    this.showToast(this.handleCommonError(d.error, 'status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            }
        },
        async toggleWebDAV() {
            let newState = !this.webdavEnabled;
            let fd = new FormData();
            fd.append('enabled', newState);
            let url = this.isAdmin ? '/api/settings/webdav' : '/api/settings/child-webdav';
            try {
                let res = await apiFetch(url, { method: 'POST', body: fd });
                if (res.ok) {
                    this.webdavEnabled = newState;
                } else {
                    let d = await res.json();
                    if (d.error === 'ADMIN_DISABLED') {
                        this.showToast(this.t('err_admin_disabled'), 'error');
                    } else {
                        this.showToast(this.t('webdav_toggle_error'), 'error');
                    }
                }
            } catch(e) {
                this.showToast(this.t('status_error'), 'error');
            }
        },
        async toggleUploadAPI() {
            let newState = !this.uploadAPIEnabled;
            let fd = new FormData();
            fd.append('enabled', newState);
            let url = this.isAdmin ? '/api/settings/upload-api' : '/api/settings/child-api';
            try {
                let res = await apiFetch(url, { method: 'POST', body: fd });
                if (res.ok) {
                    this.uploadAPIEnabled = newState;
                    // Auto-generate a key if enabling and no key exists
                    if (newState && (this.isAdmin ? !this.uploadAPIKey : !this.childAPIKey)) {
                        this.isAdmin ? await this.regenerateAPIKey() : await this.regenerateChildAPIKey();
                    }
                } else {
                    let d = await res.json();
                    if (d.error === 'ADMIN_DISABLED') {
                        this.showToast(this.t('err_admin_disabled'), 'error');
                    } else {
                        this.showToast(this.t('api_toggle_error'), 'error');
                    }
                }
            } catch(e) {
                this.showToast(this.t('status_error'), 'error');
            }
        },
        async toggleS3() {
            let newState = !this.s3Enabled;
            let endpoint = this.isAdmin ? '/api/settings/s3' : '/api/settings/child-s3';
            let fd = new FormData();
            fd.append('enabled', newState);
            try {
                let res = await apiFetch(endpoint, { method: 'POST', body: fd });
                if (res.ok) {
                    this.s3Enabled = newState;
                    this.showToast(this.t('toast_settings_saved'), 'success');
                } else {
                    let d = await res.json();
                    if (d.error === 'ADMIN_DISABLED') {
                        this.showToast(this.t('err_admin_disabled'), 'error');
                    } else {
                        this.showToast(this.t('status_error'), 'error');
                    }
                }
            } catch(e) {
                this.showToast(this.t('status_error'), 'error');
            }
        },
        async generateS3Keys() {
            const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
            let ak = '';
            for (let i = 0; i < 20; i++) ak += chars.charAt(Math.floor(Math.random() * chars.length));

            const secretChars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
            let sk = '';
            for (let i = 0; i < 40; i++) sk += secretChars.charAt(Math.floor(Math.random() * secretChars.length));

            let fd = new FormData();
            fd.append('access_key', ak);
            fd.append('secret_key', sk);
            try {
                let res = await apiFetch('/api/settings/s3/credentials', { method: 'POST', body: fd });
                if (res.ok) {
                    this.s3AccessKey = ak;
                    this.s3SecretKey = sk;
                    this.showToast(this.t('toast_settings_saved'), 'success');
                } else {
                    this.showToast(this.t('status_error'), 'error');
                }
            } catch(e) {
                this.showToast(this.t('status_error'), 'error');
            }
        },
        async regenerateAPIKey() {
            try {
                let res = await apiFetch('/api/settings/upload-api/regenerate-key', { method: 'POST' });
                if (res.ok) {
                    let d = await res.json();
                    this.uploadAPIKey = d.api_key;
                    this.showAPIKey = true;
                    this.showToast(this.t('api_key_regenerated'), 'success');
                } else {
                    this.showToast(this.t('api_toggle_error'), 'error');
                }
            } catch(e) {
                this.showToast(this.t('status_error'), 'error');
            }
        },
        async deleteAPIKey() {
            const confirmed = await this.customConfirm(this.t('api_key_delete_title'), this.t('api_key_delete_msg'), true);
            if (!confirmed) return;
            try {
                let res = await apiFetch('/api/settings/upload-api/key', { method: 'DELETE' });
                if (res.ok) {
                    this.uploadAPIKey = '';
                    this.showAPIKey = false;
                    this.showToast(this.t('api_key_deleted'), 'success');
                }
            } catch(e) {
                this.showToast(this.t('status_error'), 'error');
            }
        },
        async fetchUsers() {
            try {
                const res = await apiFetch('/api/users');
                const data = await res.json();
                if (res.ok) {
                    this.users = data.users || [];
                }
            } catch (e) {
                console.error("Fetch users error", e);
            }
        },
        async fetchActiveTasks() {
            try {
                const res = await apiFetch('/api/tasks');
                const data = await res.json();
                if (res.ok && data.tasks) {
                    for (const [id, task] of Object.entries(data.tasks)) {
                        if (!this.uploadQueue.some(t => t.id === id)) {
                            // Don't restore finished tasks to keep UI clean
                            if (task.status === 'done' || task.status === 'error' || task.status === 'cancelled') continue;

                            const isSinglePhase = id.startsWith('torrent_') || id.startsWith('torrent_file_') || id.startsWith('remote_');
                            let displayProgress = task.percent;
                            if (!isSinglePhase) {
                                if (task.status === 'telegram') {
                                    displayProgress = 50 + Math.round(task.percent / 2);
                                } else if (task.status === 'downloading' || task.status === 'uploading_to_server') {
                                    displayProgress = Math.round(task.percent / 2);
                                }
                            }

                            // Translate status message properly
                            let statusText = this.t(task.status) || task.status;
                            if (task.message) {
                                if (task.message.startsWith('uploading_part_')) {
                                    const matchOf = task.message.match(/uploading_part_(\d+)_of_(\d+)/);
                                    if (matchOf) statusText = this.t('uploading_part_x_of_y', {x: matchOf[1], y: matchOf[2]});
                                    else {
                                        const m = task.message.match(/uploading_part_(\d+)/);
                                        if (m) statusText = this.t('uploading_part', {n: m[1]});
                                    }
                                } else if (task.message && task.message.includes('|')) {
                                    const parts = task.message.split('|');
                                    const key = parts[0];
                                    const params = {};
                                    parts[1].split(',').forEach(p => {
                                        const [k, v] = p.split('=');
                                        params[k] = v;
                                    });
                                    statusText = this.t(key, params);
                                } else if (task.message.startsWith('retrying_part_')) {
                                    const m = task.message.match(/retrying_part_(\d+)_attempt_(\d+)/);
                                    if (m) statusText = this.t('retrying_part_attempt', {x: m[1], y: m[2]});
                                } else if (task.message === 'waiting_slot') {
                                    statusText = this.t('waiting_slot');
                                } else {
                                    const t = this.t(task.message);
                                    if (t !== task.message) statusText = t;
                                }
                            }

                            this.uploadQueue.push({
                                id: id,
                                name: task.filename || 'File',
                                progress: displayProgress,
                                statusText: statusText,
                                hasError: task.status === 'error',
                                isCancelled: task.status === 'cancelled',
                                size: task.size || 0,
                                singlePhase: isSinglePhase
                            });
                        }
                    }
                }
            } catch (e) {
                console.error("Fetch tasks error", e);
            }
        },
        async fetchSystemStatus() {
            try {
                const res = await apiFetch('/api/system/status');
                if (res.ok) {
                    const data = await res.json();
                    this.storageTotal = data.storage_total || 0;
                    this.storageFree = data.storage_free || 0;
                }
            } catch (e) {
                console.error("Fetch system status error", e);
            }
        },
        async fetchBackupInfo() {
            if (!this.isAdmin) return;
            try {
                const res = await apiFetch('/api/settings/backup');
                if (res.ok) {
                    this.backupInfo = await res.json();
                }
            } catch (e) {
                console.error("Fetch backup info error", e);
            }
        },
        async triggerBackup() {
            if (!this.isAdmin) return;
            try {
                const res = await apiFetch('/api/settings/backup', { method: 'POST' });
                if (res.ok) {
                    this.backupInfo.is_running = true;
                    this.showToast(this.t('backup_started'), 'success');
                } else {
                    this.showToast(this.t('status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            }
        },
        async toggleBackupEnabled(e) {
            const enabled = e.target.checked;
            try {
                const formData = new FormData();
                formData.append('enabled', enabled);
                const res = await apiFetch('/api/settings/backup/toggle', {
                    method: 'POST',
                    body: formData
                });
                if (res.ok) {
                    this.showToast(this.t('toast_settings_saved'), 'success');
                    this.backupInfo.enabled = enabled;
                } else {
                    e.target.checked = !enabled;
                    this.showToast(this.t('status_error'), 'error');
                }
            } catch (error) {
                e.target.checked = !enabled;
                this.showToast(this.t('conn_error'), 'error');
            }
        },
        async triggerRestore(e) {
            if (!this.isAdmin) return;
            const fileInput = e.target;
            const file = fileInput.files[0];
            if (!file) return;

            // Reset the file input value so same file can be selected again
            fileInput.value = '';

            // Use the promise-based customConfirm modal
            const confirmed = await this.customConfirm(
                this.t('restore_confirm_title'),
                this.t('restore_confirm_msg'),
                true
            );
            if (!confirmed) return;

            this.restoreLoading = true;
            try {
                const formData = new FormData();
                formData.append('backup_file', file);

                const res = await apiFetch('/api/settings/restore', {
                    method: 'POST',
                    body: formData
                });

                if (res.ok) {
                    this.showToast(this.t('toast_restore_success'), 'success');
                    // Delay a bit so toast is readable, then reload/refresh system after app restarts
                    setTimeout(() => {
                        window.location.reload();
                    }, 5000);
                } else {
                    const data = await res.json();
                    const errMsg = data.error || 'Unknown error';
                    this.showToast(this.t('toast_restore_failed', {err: errMsg}), 'error');
                }
            } catch (err) {
                this.showToast(this.t('toast_restore_failed', {err: err.message}), 'error');
            } finally {
                this.restoreLoading = false;
            }
        },
        async fetchChildAPIKey() {
            try {
                const res = await apiFetch('/api/settings/child-api-key');
                if (res.ok) {
                    const data = await res.json();
                    this.childAPIKey = data.api_key || '';
                }
            } catch (e) {
                console.error("Fetch child API key error", e);
            }
        },
        async regenerateChildAPIKey() {
            try {
                const res = await apiFetch('/api/settings/child-api-key', { method: 'POST' });
                if (res.ok) {
                    const data = await res.json();
                    this.childAPIKey = data.api_key;
                    this.showChildAPIKey = true;
                    this.showToast(this.t('api_key_regenerated'), 'success');
                } else {
                    this.showToast(this.t('api_toggle_error'), 'error');
                }
            } catch(e) {
                this.showToast(this.t('status_error'), 'error');
            }
        },
        async deleteChildAPIKey() {
            const confirmed = await this.customConfirm(this.t('api_key_delete_title'), this.t('api_key_delete_msg'), true);
            if (!confirmed) return;
            try {
                const res = await apiFetch('/api/settings/child-api-key', { method: 'DELETE' });
                if (res.ok) {
                    this.childAPIKey = '';
                    this.showChildAPIKey = false;
                    this.showToast(this.t('api_key_deleted'), 'success');
                }
            } catch(e) {
                this.showToast(this.t('status_error'), 'error');
            }
        },
        async createUser() {
            this.isCreatingUser = true;
            try {
                let username = this.userForm.username;
                let fd = new FormData();
                fd.append('username', username);
                const res = await apiFetch('/api/users', { method: 'POST', body: fd });
                if (res.ok) {
                    const data = await res.json();
                    this.userForm = { username: '' };
                    this.fetchUsers();
                    // Show temp password in the custom success modal
                    this.childSuccessModal = {
                        show: true,
                        title: this.t('toast_user_created_title'),
                        username: username,
                        password: data.temp_password || '',
                        showPassword: false,
                        copiedUsername: false,
                        copiedPassword: false,
                        copiedBoth: false
                    };
                } else {
                    const data = await res.json();
                    this.showToast(this.handleCommonError(data.error, 'status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            } finally {
                this.isCreatingUser = false;
            }
        },
        async deleteUser(username) {
            const confirmed = await this.customConfirm(this.t('delete_user_confirm_title'), this.t('delete_user_confirm_msg', {u: username}), true);
            if (!confirmed) return;
            try {
                const res = await apiFetch(`/api/users/${username}`, { method: 'DELETE' });
                if (res.ok) {
                    this.showToast(this.t('toast_user_deleted'), 'success');
                    this.fetchUsers();
                } else {
                    this.showToast(this.t('status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            }
        },
        async resetUserPassword(username) {
            const confirmed = await this.customConfirm(this.t('reset_password_confirm_title'), this.t('reset_password_confirm_msg', {u: username}), false);
            if (!confirmed) return;
            try {
                const res = await apiFetch(`/api/users/${username}/reset-pass`, { method: 'POST' });
                if (res.ok) {
                    const data = await res.json();
                    // Show temp password in the custom success modal
                    this.childSuccessModal = {
                        show: true,
                        title: this.t('reset_password_confirm_title'),
                        username: username,
                        password: data.temp_password || '',
                        showPassword: false,
                        copiedUsername: false,
                        copiedPassword: false,
                        copiedBoth: false
                    };
                } else {
                    this.showToast(this.t('status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            }
        },
        async saveWebAuthnSettings() {
            let fd = new FormData();
            fd.append('rpid', this.webauthnRPID);
            fd.append('origins', this.webauthnOrigins);
            try {
                let res = await apiFetch('/api/settings/webauthn', { method: 'POST', body: fd });
                if (res.ok) {
                    this.showToast(this.t('toast_passkey_settings_saved'), 'success');
                } else {
                    this.showToast(this.t('status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            }
        },
        autoDetectWebAuthn() {
            this.webauthnRPID = window.location.hostname;
            this.webauthnOrigins = window.location.origin;
        },
        async autoDetectAndSaveWebAuthn() {
            this.autoDetectWebAuthn();
            await this.saveWebAuthnSettings();
        },

        async toggleLang() {
            this.lang = await TeleCloud.toggleLang();
        },
        async setLang(code) {
            this.lang = await TeleCloud.setLang(code);
        },
        formatBytes(b, d) { return TeleCloud.formatBytes(b, d); },
        getSpeedColor(speed) {
            if (speed >= 5242880) return 'text-emerald-500'; // > 5MB/s
            if (speed >= 1048576) return 'text-amber-500';   // > 1MB/s
            return 'text-rose-500';                         // < 1MB/s
        },
        formatDate(d) { return TeleCloud.formatDate(d, this.lang); },
        getFileTypeData(f) { return TeleCloud.getFileTypeData(f); },
        parseMarkdown(t) { return TeleCloud.parseMarkdown(t); },

        startDownload(fileId) {
            this.isPreparingDownload = true;
            document.cookie = "dl_started=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
            const iframe = document.createElement('iframe');
            iframe.style.display = 'none';
            iframe.src = `/download/${fileId}`;
            document.body.appendChild(iframe);
            let checkCookie = setInterval(() => {
                if (document.cookie.includes('dl_started=1')) {
                    clearInterval(checkCookie);
                    this.isPreparingDownload = false;
                    this.showToast(this.t('toast_dl_started'), 'success');
                    document.cookie = "dl_started=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
                    setTimeout(() => iframe.remove(), 2000);
                }
            }, 500);
            setTimeout(() => {
                if (this.isPreparingDownload) {
                    clearInterval(checkCookie);
                    this.isPreparingDownload = false;
                    iframe.remove();
                    this.showToast(this.t('toast_tg_timeout'), 'error');
                }
            }, 15000);
        },
        startDownloadFolder(folderId) {
            this.isPreparingDownload = true;
            document.cookie = "dl_started=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
            const iframe = document.createElement('iframe');
            iframe.style.display = 'none';
            iframe.src = `/download/folder/${folderId}`;
            document.body.appendChild(iframe);
            let checkCookie = setInterval(() => {
                if (document.cookie.includes('dl_started=1')) {
                    clearInterval(checkCookie);
                    this.isPreparingDownload = false;
                    this.showToast(this.t('toast_dl_started'), 'success');
                    document.cookie = "dl_started=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
                    setTimeout(() => iframe.remove(), 2000);
                }
            }, 500);
            setTimeout(() => {
                if (this.isPreparingDownload) {
                    clearInterval(checkCookie);
                    this.isPreparingDownload = false;
                    iframe.remove();
                    this.showToast(this.t('toast_tg_timeout'), 'error');
                }
            }, 30000);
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
                iframe.src = `/download/${fileId}`;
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
        searchQuery: '',
        globalSearchMode: false,
        globalSearchResults: [],
        isGlobalSearching: false,
        _globalSearchTimer: null,
        currentPage: 1,
        itemsPerPage: 30,
        get imageFiles() {
            const imgExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'heic', 'heif'];
            return this.filteredFiles.filter(f => !f.is_folder && imgExts.includes(f.filename.split('.').pop().toLowerCase()));
        },
        get filteredFiles() {
            let results;
            if (this.globalSearchMode && this.searchQuery.trim() !== '') {
                results = [...this.globalSearchResults];
            } else {
                results = [...this.files];
                if (this.searchQuery.trim() !== '') {
                    const query = this.searchQuery.toLowerCase();
                    results = results.filter(f => f.filename.toLowerCase().includes(query));
                }
            }

            return results.sort((a, b) => {
                // Folders always first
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
        get filteredTrashFiles() {
            if (!this.trashSearchQuery) return this.trashFiles;
            const q = this.trashSearchQuery.toLowerCase();
            return this.trashFiles.filter(f => f.filename.toLowerCase().includes(q));
        },
        get trashTotalPages() {
            return Math.ceil(this.filteredTrashFiles.length / this.trashItemsPerPage) || 1;
        },
        get displayedTrashFiles() {
            const start = (this.trashCurrentPage - 1) * this.trashItemsPerPage;
            return this.filteredTrashFiles.slice(start, start + this.trashItemsPerPage);
        },
        get filteredSharedLinks() {
            if (!this.sharedLinksSearchQuery) return this.sharedLinks;
            const q = this.sharedLinksSearchQuery.toLowerCase();
            return this.sharedLinks.filter(f => f.filename.toLowerCase().includes(q) || f.path.toLowerCase().includes(q));
        },
        get sharedLinksTotalPages() {
            return Math.ceil(this.filteredSharedLinks.length / this.sharedLinksItemsPerPage) || 1;
        },
        get displayedSharedLinks() {
            const start = (this.sharedLinksCurrentPage - 1) * this.sharedLinksItemsPerPage;
            return this.filteredSharedLinks.slice(start, start + this.sharedLinksItemsPerPage);
        },
        get displayedFiles() {
            const start = (this.currentPage - 1) * this.itemsPerPage;
            const end = start + this.itemsPerPage;
            return this.filteredFiles.slice(start, end);
        },
        currentPath: '/',
        openMenuId: null,
        selectedIds: [],
        clipboard: { action: null, ids: [] },
        folderPicker: {
            show: false,
            currentPath: '/',
            folders: [],
            isLoading: false,
            searchQuery: '',
        globalSearchMode: false,
        globalSearchResults: [],
        isGlobalSearching: false,
        _globalSearchTimer: null,
            newFolderName: '',
            showNewFolderInput: false,
            hasFilesOnly: false
        },
        dragOver: false,
        uploadModal: false,
        uploadDragOver: false,
        uploadQueue: [],
        isQueueMinimized: false,
        passkeys: [],
        get isAllUploadsDone() {
            if (this.uploadQueue.length === 0) return false;
            return this.uploadQueue.every(t => t.progress === 100 || t.isCancelled || t.hasError);
        },
        get isOnlyFoldersSelected() {
            if (this.selectedIds.length === 0) return false;
            return this.selectedIds.every(id => {
                const f = this.files.find(file => file.id === Number(id));
                return f && f.is_folder;
            });
        },
        cancelUpload(taskId) {
            let task = this.uploadQueue.find(t => t.id === taskId);
            if (!task) return;

            // If task is already cancelled, errored, or done, clicking "X" removes it from UI
            if (task.isCancelled || task.hasError || task.status === 'done') {
                this.uploadQueue = this.uploadQueue.filter(t => t.id !== taskId);
                return;
            }

            // Otherwise, mark as cancelled and notify backend
            task.isCancelled = true;
            task.statusText = this.t('cancelled');

            // Resumable-session upload: abort in-flight chunks and DELETE the session.
            const sessionUpload = sessionUploads.get(taskId);
            if (sessionUpload) {
                sessionUpload.cancel();
                return;
            }

            // Abort active HTTP requests if any
            if (task._xhrs && Array.isArray(task._xhrs)) {
                task._xhrs.forEach(xhr => {
                    try { xhr.abort(); } catch(e) {}
                });
                task._xhrs = [];
            }

            let fd = new FormData();
            fd.append('task_id', taskId);
            fd.append('filename', task.name);
            apiFetch('/api/cancel_upload', { method: 'POST', body: fd }).catch(e => console.error("Cancel failed:", e));
        },
        toastModal: { show: false, message: '', type: 'success', persistent: false },
        toastTimeout: null,
        playerInstance: null,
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
        modal: { show: false, type: 'alert', title: '', message: '', detail: null, input: '', resolve: null, isDanger: false, inputType: 'text', applyToAll: false },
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

                // Escape closes topmost active overlay in strict priority order
                if (key === 'Escape') {
                    if (this.contextMenu?.show) { this.closeContextMenu(); return; }
                    if (this.imageViewer?.show) { this.imageViewer.show = false; return; }
                    if (this.comicViewer?.show) { this.closeComicViewer(); return; }
                    if (this.epubViewer?.show) { this.closeEpubViewer(); return; }
                    if (this.pdfViewer?.show) { this.closePdfViewer(); return; }
                    if (this.modal?.show) { this.closeUIModal(null); return; }
                    if (this.childSuccessModal?.show) { this.childSuccessModal.show = false; return; }
                    if (this.fileInfoModal?.show) { this.closeFileInfoModal(); return; }
                    if (this.folderPicker?.show) {
                        this.folderPicker.show = false;
                        this.clipboard = { action: null, ids: [] };
                        return;
                    }
                    if (this.sharePasswordModal) { this.sharePasswordModal = false; return; }
                    if (this.remoteUploadModal) { this.remoteUploadModal = false; return; }
                    if (this.sharedLinksModal) { this.sharedLinksModal = false; return; }
                    if (this.uploadModal) { this.uploadModal = false; return; }
                }

                // '/' or Ctrl/Cmd+K focuses the search input when idle
                const hasModalOpen = this.imageViewer?.show || this.comicViewer?.show || this.epubViewer?.show ||
                    this.pdfViewer?.show || this.fileInfoModal?.show || this.modal?.show || this.uploadModal ||
                    this.folderPicker?.show || this.remoteUploadModal || this.sharedLinksModal ||
                    this.sharePasswordModal || this.childSuccessModal?.show ||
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

            // Always apply theme (will be 'system' for non-logged-in users)
            TeleCloud.initTheme(this.currentTheme);

            if (this.isLoggedIn) {
                const initialUrlState = this._readUrlState();
                this.currentPath = initialUrlState.path;
                this.currentTab = initialUrlState.tab;
                this._syncUrlState(true);

                const loadTabData = (tab) => {
                    if (tab === 'settings') {
                        if (!this._passkeysLoaded) {
                            this._passkeysLoaded = true;
                            this.fetchPasskeys();
                        }
                        if (this.isAdmin && !this._backupInfoLoaded) {
                            this._backupInfoLoaded = true;
                            this.fetchBackupInfo();
                        }
                        if (!this.isAdmin && !this._childAPIKeyLoaded) {
                            this._childAPIKeyLoaded = true;
                            this.fetchChildAPIKey();
                        }
                    } else if (tab === 'ytdlp' && !this._ytdlpCookiesLoaded) {
                        this._ytdlpCookiesLoaded = true;
                        this.checkYTDLPCookies();
                    } else if (tab === 'trash') {
                        this.fetchTrashFiles();
                    } else if (tab === 'users' && this.isAdmin) {
                        this.fetchUsers();
                    }
                };

                this.fetchFiles(false);
                if (this.currentTab !== 'files') {
                    loadTabData(this.currentTab);
                }
                if (this.isAdmin) this.checkUpdate();
                this.initWebSocket();
                this.fetchActiveTasks();
                this.fetchYTDLPStatus();
                this.fetchTorrentStatus();
                if (this.isAdmin) this.fetchSystemStatus();

                // Lazy-load secondary tab data and keep browser history synced
                this.$watch('currentTab', (tab) => {
                    loadTabData(tab);
                    this._syncUrlState(false);
                });

                window.addEventListener('popstate', () => {
                    const state = this._readUrlState();
                    this._suppressHistoryPush = true;
                    this.currentTab = state.tab;
                    if (this.currentPath !== state.path) {
                        this.currentPath = state.path;
                        this.fetchFiles(false);
                    }
                    this._suppressHistoryPush = false;
                });

                // Refresh system status every 30 seconds while tab is visible
                setInterval(() => {
                    if (document.hidden || !this.isLoggedIn) return;
                    if (this.isAdmin) {
                        this.fetchSystemStatus();
                        if (this.currentTab === 'settings') {
                            this.fetchBackupInfo();
                        }
                    }
                }, 30000);

                document.addEventListener('visibilitychange', () => {
                    if (!document.hidden && this.isLoggedIn) {
                        this.fetchSystemStatus();
                        if (!this.ws) {
                            this.initWebSocket();
                        }
                    }
                });

                // Add hasError to existing tasks if any
                this.uploadQueue.forEach(t => { if(t.hasError === undefined) t.hasError = false; });

                // Warn user before leaving page if uploads are active
                window.addEventListener('beforeunload', (e) => {
                    const hasActiveUploads = this.uploadQueue.some(t => !t.hasError && t.progress < 100);
                    if (hasActiveUploads) {
                        e.preventDefault();
                        e.returnValue = ''; // Standard way to trigger the browser's confirmation dialog
                    }
                });

                // Listen for global paste events to upload files/images from clipboard
                window.addEventListener('paste', (e) => {
                    const active = document.activeElement;
                    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable || active.getAttribute('contenteditable') === 'true')) {
                        return;
                    }

                    const items = (e.clipboardData || window.clipboardData)?.items;
                    if (!items) return;

                    const files = [];
                    for (const item of items) {
                        if (item.kind === 'file') {
                            const file = item.getAsFile();
                            if (file) {
                                files.push(file);
                            }
                        }
                    }

                    if (files.length > 0) {
                        e.preventDefault();
                        this.customConfirm(this.t('paste_confirm_title'), this.t('paste_confirm_msg')).then((confirmed) => {
                            if (confirmed) {
                                this.uploadFiles(files);
                            }
                        });
                    }
                });
            }

            // Fade out preloader once translations are ready and Alpine has rendered the initial view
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
        async checkUpdate() {
            const compareVersions = (v1, v2) => {
                const p1 = (v1 || 'v0.0.0').replace(/^v/, '').split('.').map(Number);
                const p2 = (v2 || 'v0.0.0').replace(/^v/, '').split('.').map(Number);
                for (let i = 0; i < Math.max(p1.length, p2.length); i++) {
                    const n1 = p1[i] || 0;
                    const n2 = p2[i] || 0;
                    if (n1 > n2) return 1;
                    if (n1 < n2) return -1;
                }
                return 0;
            };

            try {
                const res = await fetch('https://api.github.com/repos/dabeecao/telecloud-go/releases');
                if (res.ok) {
                    const releases = await res.json();
                    if (releases && releases.length > 0) {
                        const latest = releases[0];
                        const latestVersion = latest.tag_name;
                        const currentVersion = TeleCloud.version || 'v1.0.0';

                        if (latestVersion && compareVersions(latestVersion, currentVersion) === 1) {
                            this.updateAvailable = true;
                            this.latestReleaseUrl = latest.html_url;
                            this.changelog = releases.slice(0, 5).map(r => ({
                                tag: r.tag_name,
                                name: r.name,
                                body: r.body,
                                url: r.html_url,
                                date: r.published_at
                            }));

                            const dismissedDate = localStorage.getItem('tc_update_dismissed');
                            const today = new Date().toDateString();

                            if (dismissedDate !== today) {
                                const choice = await this.showUIModal('update', this.t('update_title'), this.t('update_msg') + ` (${latestVersion})`);
                                if (choice === 'confirm') {
                                    this.currentTab = 'changelog';
                                } else if (choice === 'dismiss_today') {
                                    localStorage.setItem('tc_update_dismissed', today);
                                }
                            }
                        }
                    }
                }
            } catch (e) { console.error('Failed to check for updates', e); }
        },
        initWebSocket() {
            if (this.ws || !this.isLoggedIn) return;
            if (this.wsReconnectTimer) {
                clearTimeout(this.wsReconnectTimer);
                this.wsReconnectTimer = null;
            }
            const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const wsUrl = `${protocol}//${window.location.host}/api/ws`;
            this.ws = new WebSocket(wsUrl);

            this.ws.onopen = () => {
                this.wsReconnectDelay = 2000;
                if (this.wsReconnectTimer) {
                    clearTimeout(this.wsReconnectTimer);
                    this.wsReconnectTimer = null;
                }
            };

            this.ws.onmessage = (event) => {
                try {
                    const data = JSON.parse(event.data);
                    let task = this.uploadQueue.find(t => t.id === data.task_id);
                    if (!task) {
                        // Dynamically create task if it's not in the visible queue (e.g., torrent subtasks)
                        if (data.status === 'done' || data.status === 'error' || data.status === 'cancelled') return;

                        const isSinglePhase = data.task_id.startsWith('torrent_') || data.task_id.startsWith('torrent_file_') || data.task_id.startsWith('remote_');
                        let progress = data.percent || 0;
                        if (!isSinglePhase) {
                            progress = Math.round(progress / 2);
                        }

                        task = {
                            id: data.task_id,
                            name: data.filename || 'File',
                            filename: data.filename,
                            size: data.size || 0,
                            uploadedBytes: data.uploaded_bytes || 0,
                            progress: progress,
                            status: data.status,
                            statusText: '',
                            hasError: false,
                            isCancelled: false,
                            countdown: 5,
                            countdownInterval: null,
                            isTorrent: data.task_id.startsWith('torrent_') || data.task_id.startsWith('torrent_file_'),
                            singlePhase: isSinglePhase
                        };

                        // Parse message immediately for new tasks
                        let msg = data.message;
                        if (msg && msg.includes('|')) {
                            const parts = msg.split('|');
                            const key = parts[0];
                            const params = {};
                            parts[1].split(',').forEach(p => {
                                const [k, v] = p.split('=');
                                params[k] = v;
                            });
                            msg = this.t(key, params);
                        } else if (msg) {
                            msg = this.t(msg);
                        }
                        task.statusText = msg || this.t(data.status);

                        this.uploadQueue.unshift(task);
                    }

                    if (task) {
                        if (task.isCancelled && data.status !== 'cancelled') return;
                        if (data.size && data.size > 0 && (!task.size || task.size === 0)) {
                            task.size = data.size;
                        }
                        if (data.status === 'downloading' || data.status === 'telegram' || data.status === 'uploading' || data.status === 'done' || data.status === 'error' || data.status === 'cancelled') {
                            task.status = data.status;
                            let msg = data.message;
                            if (msg && msg.startsWith('uploading_part_')) {
                                const matchOf = msg.match(/uploading_part_(\d+)_of_(\d+)/);
                                if (matchOf) {
                                    msg = this.t('uploading_part_x_of_y', {x: matchOf[1], y: matchOf[2]});
                                } else {
                                    const matchSingle = msg.match(/uploading_part_(\d+)/);
                                    if (matchSingle) {
                                        msg = this.t('uploading_part', {n: matchSingle[1]});
                                    }
                                }
                            } else if (msg && msg.startsWith('retrying_part_')) {
                                const match = msg.match(/retrying_part_(\d+)_attempt_(\d+)/);
                                if (match) {
                                    msg = this.t('retrying_part_attempt', {x: match[1], y: match[2]});
                                }
                            } else if (msg && msg.includes('|')) {
                                const parts = msg.split('|');
                                const key = parts[0];
                                const params = {};
                                parts[1].split(',').forEach(p => {
                                    const [k, v] = p.split('=');
                                    params[k] = v;
                                });
                                msg = this.t(key, params);
                            } else {
                                msg = this.t(msg);
                            }
                            task.statusText = msg || this.t(data.status);
                            task.hasError = false;
                        }

                        if (data.status === 'uploading_to_server' || data.status === 'downloading') {
                            task.status = data.status;
                            if (!task.hasError) {
                                task.statusText = this.t(data.message) || task.statusText;
                                // Phase 1: 0-50%
                                if (data.percent !== undefined) {
                                    task.progress = task.singlePhase ? data.percent : Math.round(data.percent / 2);
                                }
                                if (data.speed !== undefined && data.speed > 0) {
                                    task.speed = data.speed;
                                }
                                if (data.uploaded_bytes !== undefined && data.uploaded_bytes > 0) {
                                    task.uploadedBytes = data.uploaded_bytes;
                                }
                                if (data.size !== undefined && data.size > 0) {
                                    task.size = data.size;
                                }
                                if (data.filename) {
                                    task.filename = data.filename;
                                    if (task.name === 'Torrent' || task.name === 'File' || task.isTorrent || !task.name) {
                                        task.name = data.filename; // Only sync UI binding for generic tasks to avoid overwriting local file names
                                    }
                                }
                            }
                        } else if (data.message === 'waiting_slot') {
                            task.statusText = this.t('waiting_slot');
                            task.hasError = false;
                            // If waiting for Telegram upload, we're at 50%
                            // If waiting for yt-dlp download, we're at 0%
                            task.progress = (data.status === 'telegram') ? 50 : 0;
                        }

                        if (data.status === 'telegram' || data.status === 'done') {
                            // Phase 2: 50-100% for normal, 0-100% for singlePhase (Remote Upload)
                            if (task.singlePhase) {
                                task.progress = data.percent;
                            } else {
                                task.progress = 50 + Math.round(data.percent / 2);
                            }

                            if (data.uploaded_bytes && data.uploaded_bytes > 0) {
                                // Reset metrics when starting Telegram phase
                                if (data.status === 'telegram' && (!task._speedInit || task.statusText === this.t('pushing_to_tg'))) {
                                    task.startTime = Date.now();
                                    task.uploadedBytes = data.uploaded_bytes;
                                    task.lastSpeedBytes = data.uploaded_bytes;
                                    task.lastSpeedTime = Date.now();
                                    task.speed = 0;
                                    task._speedBuffer = [];
                                    task._speedInit = true;
                                }

                                task.uploadedBytes = data.uploaded_bytes;
                                const now = Date.now();
                                const lastTime = task.lastSpeedTime || task.startTime || now;
                                const elapsed = (now - lastTime) / 1000;

                                // Update speed every 1 second to ensure stability
                                if (elapsed >= 1.0) {
                                    const bytesSent = task.uploadedBytes - (task.lastSpeedBytes || 0);
                                    if (bytesSent >= 0) {
                                        const instantSpeed = bytesSent / elapsed;

                                        // Use a sliding window of the last 5 samples for professional-grade stability
                                        if (!task._speedBuffer) task._speedBuffer = [];
                                        task._speedBuffer.push(instantSpeed);
                                        if (task._speedBuffer.length > 5) task._speedBuffer.shift();

                                        // Average the buffer to get a stable "moving average" speed
                                        const sum = task._speedBuffer.reduce((a, b) => a + b, 0);
                                        task.speed = sum / task._speedBuffer.length;
                                    }
                                    task.lastSpeedTime = now;
                                    task.lastSpeedBytes = task.uploadedBytes;
                                }
                            }
                        }

                        if (data.status === 'done' && !task._countdownStarted) {
                            task.progress = 100;
                            task.statusText = this.t('done');
                            task.hasError = false;
                            this.fetchFiles(true);

                            // Visual countdown before removal
                            task._countdownStarted = true;
                            task.countdown = 5;
                            if (task.countdownInterval) clearInterval(task.countdownInterval);

                            task.countdownInterval = setInterval(() => {
                                task.countdown--;
                                if (task.countdown <= 0) {
                                    clearInterval(task.countdownInterval);
                                    this.uploadQueue = this.uploadQueue.filter(t => t.id !== task.id);
                                }
                            }, 1000);
                        } else if (data.status === 'error') {
                            const errorMsg = data.message || '';
                            // Error messages may be "key: detail" (e.g., "upload_part_failed: rpc error...")
                            // Try to translate the key part and append the detail for context.
                            let displayError;
                            const colonIdx = errorMsg.indexOf(': ');
                            if (colonIdx > 0) {
                                const keyPart = errorMsg.substring(0, colonIdx);       // e.g. "upload_part_failed"
                                const detailPart = errorMsg.substring(colonIdx + 2);   // e.g. "rpc error..."
                                const translatedKey = this.t(keyPart);
                                if (translatedKey !== keyPart) {
                                    // Key has a translation — show "TranslatedKey (detail)"
                                    displayError = translatedKey + ' (' + detailPart + ')';
                                } else {
                                    // No translation for compound key — try whole string
                                    const translatedFull = this.t(errorMsg);
                                    displayError = (translatedFull !== errorMsg) ? translatedFull : errorMsg;
                                }
                            } else {
                                const translated = this.t(errorMsg);
                                displayError = (translated !== errorMsg) ? translated : errorMsg;
                            }
                            task.statusText = this.t('status_error') + ': ' + displayError;
                            task.hasError = true;
                        } else if (data.status === 'cancelled') {
                            task.statusText = this.t('cancelled');
                            task.isCancelled = true;
                            task.hasError = false;
                        }
                    }
                } catch (e) {
                    console.error('WS message error:', e);
                }
            };

            this.ws.onclose = () => {
                this.ws = null;
                if (!this.isLoggedIn || document.hidden) return;
                const delay = this.wsReconnectDelay;
                this.wsReconnectDelay = Math.min(this.wsReconnectDelay * 2, 30000);
                this.wsReconnectTimer = setTimeout(() => this.initWebSocket(), delay);
            };

            this.ws.onerror = (err) => {
                console.error('WS error:', err);
                if (this.ws) this.ws.close();
            };
        },
        showUIModal(type, title, message = '', defaultValue = '', isDanger = false, inputType = 'text', detail = null) {
            return new Promise((resolve) => {
                this.modal = { show: true, type, title, message, detail, input: defaultValue, resolve, isDanger, inputType };
                if (type === 'prompt') {
                    setTimeout(() => { if (this.$refs.modalInput) this.$refs.modalInput.focus(); }, 100);
                }
            });
        },
        closeUIModal(result) {
            if (this.modal.resolve) this.modal.resolve(result);
            this.modal.show = false;
            this.modal.detail = null;
        },
        async customPrompt(title, defaultValue = '', inputType = 'text') { return await this.showUIModal('prompt', title, '', defaultValue, false, inputType); },
        async customConfirm(title, message, isDanger = false, detail = null) { return await this.showUIModal('confirm', title, message, '', isDanger, 'text', detail); },
        openContextMenu(e, file) {
            if (!file) return;
            this.contextMenu.file = file;
            let x = e.clientX; let y = e.clientY;
            if (window.innerWidth - x < 210) x = window.innerWidth - 210;
            if (window.innerHeight - y < 250) y = window.innerHeight - 250;
            this.contextMenu.x = x;
            this.contextMenu.y = y;
            this.contextMenu.show = true;
        },
        closeContextMenu() { this.contextMenu.show = false; },
        async logout() { await apiFetch('/logout', { method: 'POST' }); window.location.href = '/login'; },
        _suppressHistoryPush: false,
        _readUrlState() {
            const validTabs = ['files', 'trash', 'ytdlp', 'torrent', 'users', 'settings', 'changelog'];
            const params = new URLSearchParams(window.location.search);
            let p = params.get('path') || '/';
            if (!p.startsWith('/')) p = '/' + p;
            if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
            let tab = params.get('tab') || 'files';
            if (!validTabs.includes(tab) || (tab === 'users' && !this.isAdmin)) {
                tab = 'files';
            }
            return { path: p, tab };
        },
        _syncUrlState(replace = false) {
            if (this._suppressHistoryPush || !window.history || !window.history.pushState) return;
            const params = new URLSearchParams();
            if (this.currentTab && this.currentTab !== 'files') params.set('tab', this.currentTab);
            if (this.currentPath && this.currentPath !== '/') params.set('path', this.currentPath);
            const qs = params.toString();
            const target = window.location.pathname + (qs ? '?' + qs : '') + window.location.hash;
            const current = window.location.pathname + window.location.search + window.location.hash;
            if (target === current) return;
            if (replace) window.history.replaceState({}, '', target);
            else window.history.pushState({}, '', target);
        },
        getBreadcrumbs() { return this.currentPath === '/' ? [] : this.currentPath.split('/').filter(Boolean); },
        toggleGlobalSearch() {
            this.globalSearchMode = !this.globalSearchMode;
            this.currentPage = 1;
            if (this.globalSearchMode && this.searchQuery.trim() !== '') {
                this.runGlobalSearch();
            } else {
                this.globalSearchResults = [];
            }
        },
        handleSearchInput() {
            this.currentPage = 1;
            if (!this.globalSearchMode) return;
            if (this._globalSearchTimer) clearTimeout(this._globalSearchTimer);
            const q = this.searchQuery.trim();
            if (!q) {
                this.globalSearchResults = [];
                this.isGlobalSearching = false;
                return;
            }
            this._globalSearchTimer = setTimeout(() => this.runGlobalSearch(), 300);
        },
        async runGlobalSearch() {
            const q = this.searchQuery.trim();
            if (!q) {
                this.globalSearchResults = [];
                this.isGlobalSearching = false;
                return;
            }
            this.isGlobalSearching = true;
            try {
                const res = await apiFetch(`/api/files/search?q=${encodeURIComponent(q)}`);
                if (res.ok) {
                    const data = await res.json();
                    if (this.searchQuery.trim() === q && this.globalSearchMode) {
                        this.globalSearchResults = data.files || [];
                    }
                }
            } catch (e) {
                console.error('Global search error:', e);
            } finally {
                if (this.searchQuery.trim() === q) {
                    this.isGlobalSearching = false;
                }
            }
        },
        openSearchResultFolder(file) {
            const parent = file.path || '/';
            const target = file.is_folder
                ? (parent === '/' ? '/' + file.filename : parent + '/' + file.filename)
                : parent;
            this.globalSearchMode = false;
            this.globalSearchResults = [];
            this.searchQuery = '';
            this.navigateTo(target);
        },
        navigateToFolder(folderName) { if (this.isLoading || this.isRefreshing) return; this.currentPath = this.currentPath === '/' ? '/' + folderName : this.currentPath + '/' + folderName; this._syncUrlState(false); this.fetchFiles(); },
        navigateToIndex(index) { if (this.isLoading || this.isRefreshing) return; this.currentPath = '/' + this.getBreadcrumbs().slice(0, index + 1).join('/'); this._syncUrlState(false); this.fetchFiles(); },
        navigateTo(path) { if (this.isLoading || this.isRefreshing) return; this.currentPath = path; this._syncUrlState(false); this.fetchFiles(); },
        async fetchFiles(silentLoad = false) {
            // Debounce silent refreshes: many tasks completing simultaneously
            // would otherwise hammer /api/files. Coalesce into a single call
            // after 800ms of quiet. Non-silent calls (navigation) run immediately.
            if (silentLoad) {
                if (this._fetchDebounceTimer) clearTimeout(this._fetchDebounceTimer);
                this._fetchDebounceTimer = setTimeout(() => {
                    this._fetchDebounceTimer = null;
                    this._doFetchFiles(true);
                }, 800);
                return;
            }
            return this._doFetchFiles(false);
        },
        async _doFetchFiles(silentLoad = false) {
            if (this.isLoading || this.isRefreshing) return;
            const startTime = Date.now();
            if (!silentLoad && (!this.files || this.files.length === 0)) { this.isLoading = true; } else { this.isRefreshing = true; }
            try {
                const res = await apiFetch(`/api/files?path=${encodeURIComponent(this.currentPath)}`);
                if (res.status === 401) {
                    window.location.href = '/login';
                    return;
                }
                if (res.status === 403) {
                    const data = await res.json();
                    if (data.error === 'force_password_change') {
                        this.logout();
                        return;
                    }
                }
                const data = await res.json();
                this.files = data.files || [];
                if (data.storage_used !== undefined) this.storageUsed = data.storage_used;
                this.selectedIds = this.selectedIds.filter(id => this.files.some(f => f.id === id));
                if (!silentLoad) { this.searchQuery = ''; this.currentPage = 1; } else { if (this.currentPage > this.totalPages) this.currentPage = Math.max(1, this.totalPages); }
            } catch (e) { console.error('Fetch error', e); } finally {
                const elapsed = Date.now() - startTime;
                if (elapsed < 500 && this.isRefreshing) await new Promise(r => setTimeout(r, 500 - elapsed));
                this.isLoading = false; this.isRefreshing = false;
            }
        },
        async fetchTrashFiles() {
            if (this.isTrashLoading) return;
            const startTime = Date.now();
            this.isTrashLoading = true;
            try {
                const res = await apiFetch('/api/trash');
                if (res.ok) {
                    const data = await res.json();
                    this.trashFiles = data.files || [];
                }
            } catch (e) {
                console.error('Fetch trash error', e);
            } finally {
                const elapsed = Date.now() - startTime;
                if (elapsed < 500) await new Promise(r => setTimeout(r, 500 - elapsed));
                this.isTrashLoading = false;
            }
        },
        openSharedLinksModal() {
            this.sharedLinksModal = true;
            this.fetchSharedLinks();
        },
        async fetchSharedLinks() {
            if (this.isSharedLinksLoading) return;
            const startTime = Date.now();
            this.isSharedLinksLoading = true;
            try {
                const res = await apiFetch('/api/shares');
                if (res.ok) {
                    const data = await res.json();
                    this.sharedLinks = data.files || [];
                }
            } catch (e) {
                console.error('Fetch shares error', e);
            } finally {
                const elapsed = Date.now() - startTime;
                if (elapsed < 500) await new Promise(r => setTimeout(r, 500 - elapsed));
                this.isSharedLinksLoading = false;
            }
        },
        async revokeSharedLinkFromModal(file) {
            const confirmed = await this.customConfirm(
                this.t('revoke_confirm_title') || 'Revoke Link',
                this.t('revoke_confirm_msg') || 'Are you sure you want to revoke this share link? Others will no longer be able to access it.',
                true
            );
            if (!confirmed) return;
            try {
                const res = await apiFetch(`/api/files/${file.id}/share`, {
                    method: 'DELETE'
                });
                if (res.ok) {
                    this.showToast(this.t('toast_revoked'), 'success');
                    this.sharedLinks = this.sharedLinks.filter(f => f.id !== file.id);
                    this.fetchFiles(true);
                } else {
                    const d = await res.json();
                    this.showToast(this.handleCommonError(d.error, 'status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            }
        },
        async restoreFile(id) {
            try {
                const res = await apiFetch(`/api/files/${id}/restore`, {
                    method: 'POST'
                });
                if (res.ok) {
                    this.showToast(this.t('toast_restored'), 'success');
                    this.fetchTrashFiles();
                    this.fetchFiles(true);
                } else {
                    const d = await res.json();
                    this.showToast(this.handleCommonError(d.error, 'status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            }
        },
        async permanentDeleteFile(id) {
            const confirmed = await this.customConfirm(this.t('delete_permanent_title'), this.t('delete_permanent_msg'), true);
            if (!confirmed) return;
            try {
                const res = await apiFetch(`/api/files/${id}/permanent`, {
                    method: 'DELETE'
                });
                if (res.ok) {
                    this.showToast(this.t('toast_deleted_permanent'), 'success');
                    this.fetchTrashFiles();
                } else {
                    const d = await res.json();
                    this.showToast(this.handleCommonError(d.error, 'status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            }
        },
        async emptyTrash() {
            const confirmed = await this.customConfirm(this.t('empty_trash'), this.t('empty_trash_confirm_msg'), true);
            if (!confirmed) return;
            this.isTrashLoading = true;
            try {
                const res = await apiFetch('/api/trash', {
                    method: 'DELETE'
                });
                if (res.ok) {
                    this.showToast(this.t('toast_trash_emptied'), 'success');
                    this.trashFiles = [];
                    this.fetchFiles(true);
                } else {
                    const d = await res.json();
                    this.showToast(this.handleCommonError(d.error, 'status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            } finally {
                this.isTrashLoading = false;
            }
        },
        async createNewFolder() {
            const name = await this.customPrompt(this.t('new_folder_title'), "");
            if (!name || name.trim() === "") return;
            const tempId = 'temp_' + Date.now();
            this.files.unshift({ id: tempId, filename: name.trim(), is_folder: true, size: 0, created_at: new Date().toISOString() });
            const fd = new FormData(); fd.append('name', name.trim()); fd.append('path', this.currentPath);
            const response = await apiFetch('/api/folders', { method: 'POST', body: fd });
            if (response.ok) {
                this.fetchFiles(true);
                this.showToast(this.t('toast_created', {n: name.trim()}));
            } else {
                const data = await response.json();
                this.showToast(this.handleCommonError(data.error, 'status_error'), 'error');
            }
        },
        copyToClipboard(action, idsArray) { this.clipboard = { action: action, ids: [...idsArray] }; this.selectedIds = []; },
        openFolderPicker() {
            this.folderPicker.currentPath = this.currentPath;
            this.folderPicker.searchQuery = '';
            this.folderPicker.newFolderName = '';
            this.folderPicker.showNewFolderInput = false;
            this.folderPicker.hasFilesOnly = false;
            this.folderPicker.show = true;
            this.fetchFolderPickerFolders();
        },
        async fetchFolderPickerFolders() {
            this.folderPicker.isLoading = true;
            try {
                const res = await apiFetch(`/api/files?path=${encodeURIComponent(this.folderPicker.currentPath)}`);
                if (res.ok) {
                    const data = await res.json();
                    this.folderPicker.folders = (data.files || []).filter(f => f.is_folder && !f.deleted_at);
                    this.folderPicker.hasFilesOnly = (data.files || []).length > 0 && this.folderPicker.folders.length === 0;
                }
            } catch (e) {
                console.error('Error fetching folders for picker', e);
            } finally {
                this.folderPicker.isLoading = false;
            }
        },
        navigateFolderPicker(folderName) {
            const curr = this.folderPicker.currentPath;
            this.folderPicker.currentPath = curr === '/' ? '/' + folderName : curr + '/' + folderName;
            this.folderPicker.searchQuery = '';
            this.folderPicker.newFolderName = '';
            this.folderPicker.showNewFolderInput = false;
            this.folderPicker.hasFilesOnly = false;
            this.fetchFolderPickerFolders();
        },
        navigateFolderPickerIndex(index) {
            const crumbs = this.getFolderPickerBreadcrumbs();
            this.folderPicker.currentPath = '/' + crumbs.slice(0, index + 1).join('/');
            this.folderPicker.searchQuery = '';
            this.folderPicker.newFolderName = '';
            this.folderPicker.showNewFolderInput = false;
            this.folderPicker.hasFilesOnly = false;
            this.fetchFolderPickerFolders();
        },
        navigateFolderPickerToRoot() {
            this.folderPicker.currentPath = '/';
            this.folderPicker.searchQuery = '';
            this.folderPicker.newFolderName = '';
            this.folderPicker.showNewFolderInput = false;
            this.folderPicker.hasFilesOnly = false;
            this.fetchFolderPickerFolders();
        },
        getFolderPickerBreadcrumbs() {
            return this.folderPicker.currentPath === '/' ? [] : this.folderPicker.currentPath.split('/').filter(Boolean);
        },
        get filteredFolderPickerFolders() {
            if (!this.folderPicker.searchQuery) return this.folderPicker.folders;
            const q = this.folderPicker.searchQuery.toLowerCase();
            return this.folderPicker.folders.filter(f => f.filename.toLowerCase().includes(q));
        },
        async createFolderInPicker() {
            const name = this.folderPicker.newFolderName.trim();
            if (!name) return;
            try {
                const fd = new FormData();
                fd.append('name', name);
                fd.append('path', this.folderPicker.currentPath);
                const response = await apiFetch('/api/folders', {
                    method: 'POST',
                    body: fd
                });
                if (response.ok) {
                    this.showToast(this.t('toast_created', {n: name}));
                    this.folderPicker.newFolderName = '';
                    this.folderPicker.showNewFolderInput = false;
                    this.folderPicker.hasFilesOnly = false;
                    this.fetchFolderPickerFolders();
                } else {
                    const data = await response.json();
                    this.showToast(this.handleCommonError(data.error, 'status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            }
        },
        async executePasteToSelected() {
            if (this.clipboard.ids.length === 0) return;
            const dest = this.folderPicker.currentPath;

            if (this.clipboard.action === 'move') {
                const conflicts = this.clipboard.ids.some(id => {
                    const file = this.files.find(f => f.id === id) || this.folderPicker.folders.find(f => f.id === id);
                    if (file && file.is_folder) {
                        const prefix = file.path === '/' ? '/' + file.filename : file.path + '/' + file.filename;
                        return dest === prefix || dest.startsWith(prefix + '/');
                    }
                    return false;
                });
                if (conflicts) {
                    this.showToast(this.t('err_move_loop') || 'Cannot move folder inside itself or its children', 'error');
                    return;
                }
            }

            if (this.clipboard.action === 'move') {
                // Optimistically remove moved files from view if pasted away from current path
                if (dest !== this.currentPath) {
                    this.files = this.files.filter(f => !this.clipboard.ids.includes(f.id));
                }
            }

            const response = await apiFetch('/api/actions/paste', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    action: this.clipboard.action,
                    item_ids: this.clipboard.ids,
                    destination: dest
                })
            });
            if (response.ok) {
                this.clipboard = { action: null, ids: [] };
                this.folderPicker.show = false;
                this.fetchFiles(true);
                this.showToast(this.t('toast_pasted'));
            } else {
                const data = await response.json();
                this.showToast(this.handleCommonError(data.error, 'status_error'), 'error');
                this.fetchFiles(true);
            }
        },
        async deleteBatch() {
            const confirmed = await this.customConfirm(this.t('delete_confirm_title'), this.t('delete_batch_msg', {n: this.selectedIds.length}), true);
            if (!confirmed) return;
            const idsToDelete = [...this.selectedIds];
            this.files = this.files.filter(f => !idsToDelete.includes(f.id));
            this.selectedIds = [];
            let successCount = 0;
            let errorOccurred = false;
            for (let id of idsToDelete) {
                const response = await apiFetch(`/api/files/${id}`, { method: 'DELETE' });
                if (response.ok) successCount++;
                else errorOccurred = true;
            }
            this.fetchFiles(true);
            if (errorOccurred) {
                this.showToast(this.t('status_error'), 'error');
            } else {
                this.showToast(this.t('toast_deleted', {n: successCount}), 'success');
            }
        },
        remoteUploadModal: false,
        remoteUrl: '',
        remoteOverwrite: false,
        remoteIsBulk: false,
        remoteIsSubmitting: false,
        uploadQueue: [],
        async submitRemoteUpload() {
            if (!this.remoteUrl || this.remoteIsSubmitting) return;

            const urls = this.remoteUrl.split('\n').map(u => u.trim()).filter(u => u !== '');
            if (urls.length === 0) return;
            if (urls.length > 50) {
                this.showToast(this.t('err_max_urls').replace('{n}', 50), 'error');
                return;
            }

            this.remoteIsSubmitting = true;
            try {
                const isSocialMedia = (url) => {
                    try {
                        const u = new URL(url);
                        const host = u.hostname.toLowerCase().replace(/^www\./, '');
                        const socialDomains = [
                            'youtube.com', 'youtu.be', 'tiktok.com', 'facebook.com', 'fb.watch', 'fb.com',
                            'instagram.com', 'instagr.am', 'twitter.com', 'x.com', 'twitch.tv',
                            'vimeo.com', 'dailymotion.com', 'soundcloud.com', 'reddit.com', 'threads.net',
                            'bilibili.com', 'douyin.com', 'kuai.com', 'kuaishou.com'
                        ];
                        return socialDomains.some(d => host === d || host.endsWith('.' + d));
                    } catch (e) { return false; }
                };

                let tasksStarted = 0;
                for (const rawUrl of urls) {
                    let targetUrl = rawUrl;
                    try {
                        const u = new URL(targetUrl);
                        if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error();
                    } catch (e) {
                        this.showToast(this.t('err_invalid_url') + ': ' + targetUrl, 'error');
                        continue;
                    }

                    if (isSocialMedia(targetUrl)) {
                        if (!this.remoteIsBulk) {
                            // Jump to YT-DLP tab and fetch info
                            this.remoteUploadModal = false;
                            this.currentTab = 'ytdlp';
                            this.ytdlpUrl = targetUrl;
                            this.ytdlpInfo = null;
                            this.fetchYTDLPFormats();
                            return; // Exit early as we transitioned
                        }

                        // Batch mode or user continued: Route to YT-DLP background download
                        const taskId = 'ytdlp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7);
                        this.uploadQueue.push({
                            id: taskId,
                            name: 'Social: ' + targetUrl,
                            progress: 0,
                            statusText: this.t('preparing_upload'),
                            isCancelled: false,
                            hasError: false,
                            status: 'preparing',
                            size: 0,
                            singlePhase: false,
                            ytdlpUrl: targetUrl,
                            targetPath: this.currentPath
                        });
                        tasksStarted++;

                        let fd = new FormData();
                        fd.append('url', targetUrl);
                        fd.append('path', this.currentPath);
                        fd.append('download_type', 'video'); // Default to video for auto-social
                        fd.append('task_id', taskId);

                        try {
                            let res = await apiFetch('/api/ytdlp/download', {
                                method: 'POST',
                                body: fd
                            });
                            if (!res.ok) {
                                let d = await res.json();
                                let task = this.uploadQueue.find(t => t.id === taskId);
                                if (task) {
                                    task.statusText = this.handleCommonError(d.error, 'status_error');
                                    task.hasError = true;
                                }
                            }
                        } catch (e) {
                            let task = this.uploadQueue.find(t => t.id === taskId);
                            if (task) {
                                task.statusText = this.t('conn_error');
                                task.hasError = true;
                            }
                        }
                        continue;
                    }

                    // Regular Remote Upload - Check first
                    try {
                        let checkFd = new FormData();
                        checkFd.append('url', targetUrl);
                        let checkRes = await apiFetch('/api/remote-upload/check', {
                            method: 'POST',
                            body: checkFd
                        });

                        if (checkRes.ok) {
                            const meta = await checkRes.json();
                            let warningShown = false;
                            if (meta.content_type && meta.content_type.includes('text/html')) {
                                warningShown = true;
                                const confirmed = await this.customConfirm(
                                    this.t('remote_html_confirm_title'),
                                    this.t('remote_html_confirm_msg'),
                                    false,
                                    { label: 'URL:', value: targetUrl }
                                );
                                if (!confirmed) continue;
                            }

                            // Range Support Check - Only show if HTML warning wasn't already shown
                            if (!warningShown && meta.range_support === false && (meta.content_length > 200 * 1024 * 1024 || meta.content_length === 0)) {
                                const confirmed = await this.customConfirm(
                                    this.t('remote_poor_url_confirm_title'),
                                    this.t('remote_poor_url_confirm_msg'),
                                    false,
                                    { label: 'URL:', value: targetUrl }
                                );
                                if (!confirmed) continue;
                            }

                            const taskId = 'remote_' + Math.random().toString(36).substring(2, 11) + '_' + Date.now();
                            const displayName = meta.filename || (targetUrl.split('/').pop() || targetUrl);

                            this.uploadQueue.push({
                                id: taskId,
                                name: 'URL: ' + displayName,
                                progress: 0,
                                statusText: this.t('preparing_upload'),
                                isCancelled: false,
                                hasError: false,
                                status: 'preparing',
                                size: meta.content_length || 0,
                                singlePhase: true,
                                remoteUrl: targetUrl,
                                targetPath: this.currentPath,
                                overwrite: this.remoteOverwrite
                            });
                            tasksStarted++;

                            let fd = new FormData();
                            fd.append('url', targetUrl);
                            fd.append('path', this.currentPath);
                            fd.append('overwrite', this.remoteOverwrite);
                            fd.append('task_id', taskId);

                            let res = await apiFetch('/api/remote-upload', {
                                method: 'POST',
                                body: fd
                            });

                            if (!res.ok) {
                                let d = await res.json();
                                this.uploadQueue = this.uploadQueue.filter(t => t.id !== taskId);
                                this.showToast(this.handleCommonError(d.error, 'status_error') + ': ' + targetUrl, 'error');
                            }
                        } else {
                            let errorMsg = 'remote_failed';
                            try {
                                const d = await checkRes.json();
                                if (d.error) errorMsg = d.error;
                            } catch(e) {}
                            this.showToast(this.handleCommonError(errorMsg, 'err_remote_failed') + ': ' + targetUrl, 'error');
                        }
                    } catch (e) {
                        console.error('Check failed', e);
                        this.showToast(this.t('conn_error') + ': ' + targetUrl, 'error');
                    }
                }

                if (tasksStarted > 0) {
                    this.showToast(this.t('toast_dl_started'), 'success');
                    this.remoteUploadModal = false;
                    this.remoteUrl = '';
                }
            } finally {
                this.remoteIsSubmitting = false;
            }
        },

        async handleDrop(e) {
            this.dragOver = false;
            await this.handleDroppedData(e.dataTransfer);
        },
        handleUploadModalSelect(e) {
            this.uploadFiles(Array.from(e.target.files));
            e.target.value = '';
            this.uploadModal = false;
        },
        async handleUploadModalDrop(e) {
            this.uploadDragOver = false;
            this.uploadModal = false;
            await this.handleDroppedData(e.dataTransfer);
        },
        async handleDroppedData(dataTransfer) {
            // Synchronously extract all values from dataTransfer before any async call
            // as the browser clears dataTransfer after the event loop turn finishes.
            const urlData = dataTransfer.getData('URL');
            const uriListData = dataTransfer.getData('text/uri-list');
            const htmlData = dataTransfer.getData('text/html');
            const dtFiles = dataTransfer.files ? Array.from(dataTransfer.files) : [];

            const entries = [];
            const directFiles = [];
            if (dataTransfer.items) {
                for (const item of dataTransfer.items) {
                    if (item.webkitGetAsEntry) {
                        const entry = item.webkitGetAsEntry();
                        if (entry) {
                            entries.push(entry);
                        }
                    } else if (item.kind === 'file') {
                        const file = item.getAsFile();
                        if (file) {
                            directFiles.push(file);
                        }
                    }
                }
            }

            let files = [];
            if (entries.length > 0) {
                const scan = async (entry, path = '') => {
                    if (entry.isFile) {
                        // Error callback is mandatory: without it a locked/unreadable file
                        // leaves the Promise pending forever and silently kills the whole drop.
                        const file = await new Promise((resolve) => entry.file(resolve, (err) => {
                            console.warn('[Drop] Cannot read file entry:', entry.fullPath || entry.name, err);
                            resolve(null);
                        }));
                        if (!file) return;
                        if (path) file.relativeDir = path.endsWith('/') ? path.slice(0, -1) : path;
                        files.push(file);
                    } else if (entry.isDirectory) {
                        const reader = entry.createReader();
                        const entriesList = await new Promise((resolve) => {
                            let allEntries = [];
                            const read = () => {
                                reader.readEntries((results) => {
                                    if (results.length) {
                                        allEntries = allEntries.concat(results);
                                        read();
                                    } else {
                                        resolve(allEntries);
                                    }
                                }, (err) => {
                                    console.warn('[Drop] Cannot read directory:', entry.fullPath || entry.name, err);
                                    resolve(allEntries);
                                });
                            };
                            read();
                        });
                        for (const child of entriesList) {
                            await scan(child, path + entry.name + '/');
                        }
                    }
                };
                for (const entry of entries) {
                    await scan(entry);
                }
            } else if (directFiles.length > 0) {
                files = directFiles;
            } else if (dtFiles.length > 0) {
                files = dtFiles;
            }

            if (files.length === 0) {
                let imageUrl = '';

                // Parse text/html first to grab the actual <img> tag src (e.g. from Facebook CDN)
                if (htmlData) {
                    try {
                        const parser = new DOMParser();
                        const doc = parser.parseFromString(htmlData, 'text/html');
                        const img = doc.querySelector('img');
                        if (img && img.src) {
                            imageUrl = img.src;
                        }
                    } catch (e) {
                        console.error("Failed to parse dragged HTML data:", e);
                    }
                }

                // Fallback to URL data if no img tag found in HTML
                if (!imageUrl) {
                    imageUrl = urlData || uriListData;
                }

                if (imageUrl) {
                    if (imageUrl.startsWith('data:')) {
                        try {
                            const parts = imageUrl.split(',');
                            const mime = parts[0].match(/:(.*?);/)[1];
                            const bstr = atob(parts[1]);
                            let n = bstr.length;
                            const u8arr = new Uint8Array(n);
                            while (n--) {
                                u8arr[n] = bstr.charCodeAt(n);
                            }
                            const blob = new Blob([u8arr], { type: mime });
                            const ext = mime.split('/')[1] || 'png';
                            const filename = `dropped_image_${Date.now()}.${ext}`;
                            const file = new File([blob], filename, { type: mime });
                            files.push(file);
                            this.uploadFiles(files);
                        } catch (err) {
                            console.error("Failed to parse base64 dropped image:", err);
                        }
                    } else {
                        const isInternal = imageUrl.startsWith('/') || imageUrl.startsWith(window.location.origin);

                        if (isInternal) {
                            try {
                                const res = await apiFetch(imageUrl);
                                if (res.ok) {
                                    const blob = await res.blob();
                                    const urlParts = imageUrl.split('/');
                                    let namePart = urlParts[urlParts.length - 1].split('?')[0];
                                    if (!namePart || !namePart.includes('.')) {
                                        const ext = blob.type.split('/')[1] || 'jpg';
                                        namePart = `dropped_image_${Date.now()}.${ext}`;
                                    }
                                    const file = new File([blob], namePart, { type: blob.type });
                                    files.push(file);
                                    this.uploadFiles(files);
                                    return;
                                }
                            } catch (err) {
                                console.log("Client fetch of internal URL failed:", err);
                            }
                        }

                        // For external URLs, bypass client-side fetch to prevent violating Content Security Policy (connect-src)
                        // and CORS restrictions. Directly request server-side remote download.
                        this.showToast(this.t('remote_adding') || 'Đang yêu cầu máy chủ tải ảnh...', 'info');
                        try {
                            const taskId = 'remote_' + Math.random().toString(36).substring(2, 11) + '_' + Date.now();
                            const displayName = imageUrl.split('/').pop().split('?')[0] || 'dropped_image.jpg';

                            this.uploadQueue.push({
                                id: taskId,
                                name: 'URL: ' + displayName,
                                progress: 0,
                                statusText: this.t('preparing_upload') || 'Đang chuẩn bị...',
                                isCancelled: false,
                                hasError: false,
                                status: 'preparing',
                                size: 0,
                                singlePhase: true,
                                remoteUrl: imageUrl,
                                targetPath: this.currentPath,
                                overwrite: false
                            });

                            let fd = new FormData();
                            fd.append('url', imageUrl);
                            fd.append('path', this.currentPath);
                            fd.append('overwrite', 'false');
                            fd.append('task_id', taskId);

                            let res = await apiFetch('/api/remote-upload', {
                                method: 'POST',
                                body: fd
                            });

                            if (!res.ok) {
                                let d = await res.json();
                                this.uploadQueue = this.uploadQueue.filter(t => t.id !== taskId);
                                this.showToast(this.handleCommonError(d.error, 'status_error') + ': ' + imageUrl, 'error');
                            }
                        } catch (remoteErr) {
                            console.error("Server-side Remote Upload failed:", remoteErr);
                            this.showToast(this.t('remote_failed') || 'Tải ảnh qua máy chủ thất bại', 'error');
                        }
                    }
                }
            } else {
                this.uploadFiles(files);
            }
        },
        async uploadFiles(fileList) {
            if (!fileList || fileList.length === 0) return;
            if (fileList.length > 500) {
                this.showToast(this.t('err_max_files').replace('{n}', 500), 'error');
                return;
            }
            const newTasks = [];

            // Check for existing files
            const filenames = fileList.map(f => f.name).join('|');
            let existingFiles = [];
            try {
                const fd = new FormData();
                fd.append('path', this.currentPath);
                fd.append('filenames', filenames);
                const res = await apiFetch('/api/upload/check-exists', {
                    method: 'POST',
                    body: fd
                });
                if (res.ok) {
                    const data = await res.json();
                    existingFiles = data.existing || [];
                }
            } catch (e) { console.error("Collision check failed:", e); }

            let applyToAllAction = null;

            for (let i = 0; i < fileList.length; i++) {
                const file = fileList[i];
                let overwrite = false;

                if (existingFiles.includes(file.name)) {
                    let action = applyToAllAction;
                    if (!action) {
                        this.modal.applyToAll = false;
                        action = await this.showUIModal('collision', this.t('file_exists_title'), file.name);
                        if (!action) continue; // Cancelled
                        if (this.modal.applyToAll) applyToAllAction = action;
                    }

                    if (action === 'skip') continue;
                    if (action === 'overwrite') overwrite = true;
                    // rename is default (overwrite=false)
                }

                // Create a stable task ID based on file metadata to support resuming
                const generateHash = (str) => {
                    let hash = 0;
                    for (let j = 0; j < str.length; j++) {
                        hash = ((hash << 5) - hash) + str.charCodeAt(j);
                        hash |= 0;
                    }
                    return Math.abs(hash).toString(36);
                };
                const taskId = 'task_' + generateHash(file.name) + '_' + file.size + '_' + file.lastModified;

                // Check if a task with the same ID already exists in the queue
                const existingTaskIndex = this.uploadQueue.findIndex(t => t.id === taskId);
                if (existingTaskIndex !== -1) {
                    const existingTask = this.uploadQueue[existingTaskIndex];
                    // If it's already uploading and not cancelled/errored, don't add it again
                    if (existingTask.progress < 100 && !existingTask.isCancelled && !existingTask.hasError) {
                        continue;
                    }
                    // Otherwise, remove the old task (cancelled/errored/done) to avoid duplicate IDs in the UI
                    this.uploadQueue.splice(existingTaskIndex, 1);
                }

                const task = {
                    id: taskId,
                    name: file.name,
                    progress: 0,
                    statusText: this.t('waiting_slot'),
                    isCancelled: false,
                    file: file,
                    overwrite: overwrite,
                    hasError: false,
                    status: 'waiting_slot',
                    targetPath: (function(app, f) {
                        let rel = f.relativeDir;
                        if (!rel && f.webkitRelativePath) {
                            const parts = f.webkitRelativePath.split('/');
                            if (parts.length > 1) rel = parts.slice(0, -1).join('/');
                        }
                        if (rel) {
                            return app.currentPath === '/' ? '/' + rel : app.currentPath + '/' + rel;
                        }
                        return app.currentPath;
                    })(this, file),
                    size: file.size,
                    speed: 0,
                    uploadedBytes: 0,
                    startTime: null,
                    lastUpdateTime: null,
                    lastUploadedBytes: 0
                };

                newTasks.push(task);
            }

            // Add all to queue at once for better performance
            this.uploadQueue.unshift(...newTasks);

            const CONCURRENCY = 3;
            const activeQueue = newTasks.filter(t => !t.hasError);

            const processQueue = async () => {
                while (activeQueue.length > 0) {
                    const task = activeQueue.shift();
                    if (task.isCancelled) continue;

                    task.statusText = this.t('preparing_upload');
                    await this.uploadSingleFile(task.file, task.id, task.targetPath, task.overwrite);
                }
            };

            const workers = [];
            for (let i = 0; i < Math.min(CONCURRENCY, activeQueue.length); i++) {
                workers.push(processQueue());
            }
            await Promise.all(workers);
        },

        async retryUpload(taskId) {
            const task = this.uploadQueue.find(t => t.id === taskId);
            if (!task) return;

            task.progress = 0;
            task.statusText = this.t('preparing_upload');
            task.isCancelled = false;
            task.hasError = false;

            if (task.file) {
                // Retry local file upload
                await this.uploadSingleFile(task.file, taskId, task.targetPath, task.overwrite);
            } else if (task.remoteUrl) {
                // Retry remote URL upload
                let fd = new FormData();
                fd.append('url', task.remoteUrl);
                fd.append('path', task.targetPath);
                fd.append('overwrite', task.overwrite);
                fd.append('task_id', taskId);

                try {
                    let res = await apiFetch('/api/remote-upload', {
                        method: 'POST',
                        body: fd
                    });
                    if (!res.ok) {
                        let d = await res.json();
                        task.statusText = this.handleCommonError(d.error, 'status_error');
                        task.hasError = true;
                    }
                } catch (e) {
                    task.statusText = this.t('conn_error');
                    task.hasError = true;
                }
            } else if (task.ytdlpUrl) {
                // Retry YT-DLP upload
                let fd = new FormData();
                fd.append('url', task.ytdlpUrl);
                fd.append('path', task.targetPath);
                fd.append('download_type', 'video');
                fd.append('task_id', taskId);

                try {
                    let res = await apiFetch('/api/ytdlp/download', {
                        method: 'POST',
                        body: fd
                    });
                    if (!res.ok) {
                        let d = await res.json();
                        task.statusText = this.handleCommonError(d.error, 'status_error');
                        task.hasError = true;
                    }
                } catch (e) {
                    task.statusText = this.t('conn_error');
                    task.hasError = true;
                }
            }
        },

        // Uploads `file` through the resumable session API (/api/uploads) when the server
        // enables it and the file is above its threshold. Returns false when the caller
        // must use the legacy multipart path instead (also on non-HTTPS origins, where
        // crypto.subtle for the mandatory per-chunk SHA-256 is unavailable).
        async uploadViaSession(file, taskId, targetPath, overwrite) {
            if (!sessionCfgCache || Date.now() - sessionCfgCache.at > 60000) {
                sessionCfgCache = { at: Date.now(), promise: getSessionConfig(sessionTransport) };
            }
            const cfg = await sessionCfgCache.promise;
            if (!shouldUseSessions(cfg, file)) return false;

            const getTask = () => this.uploadQueue.find(t => t.id === taskId);
            let task = getTask();
            if (!task || task.isCancelled) return true;
            task.status = 'uploading';
            task.speed = 0;
            task.startTime = Date.now();
            task.lastUpdateTime = task.startTime;
            task.lastUploadedBytes = 0;
            const progressText = () => this.t('pushing', { uploaded: this.formatBytes(getTask().uploadedBytes || 0), total: this.formatBytes(file.size) });

            const upload = new SessionUpload({
                file, targetPath, overwrite, config: cfg, transport: sessionTransport,
                onProgress: (uploaded) => {
                    const t = getTask();
                    if (!t || t.isCancelled) return;
                    const now = Date.now();
                    t.uploadedBytes = uploaded;
                    const elapsed = (now - t.lastUpdateTime) / 1000;
                    if (elapsed > 0.1) {
                        const instant = Math.max(0, uploaded - t.lastUploadedBytes) / elapsed;
                        t.speed = t.speed === 0 ? instant : (t.speed * 0.8) + (instant * 0.2);
                        t.lastUpdateTime = now;
                        t.lastUploadedBytes = uploaded;
                    }
                    // The server stores parts as chunks arrive, so bytes sent map to 0-95%.
                    t.progress = Math.min(95, Math.round((uploaded / file.size) * 95));
                    t.statusText = progressText();
                },
                onStatus: (kind, info) => {
                    const t = getTask();
                    if (!t || t.isCancelled) return;
                    if (kind === 'waiting') t.statusText = this.t('upload_server_busy', { seconds: info.seconds });
                    else if (kind === 'retry') t.statusText = `${progressText()} (${this.t('retry')} ${info.attempt})`;
                    else if (kind === 'verifying' || kind === 'probing') t.statusText = this.t('upload_verifying');
                    else if (kind === 'finalizing') { t.progress = 95; t.statusText = this.t('pushing_to_tg'); }
                },
            });
            sessionUploads.set(taskId, upload);
            try {
                const result = await upload.run();
                task = getTask();
                if (task) this.finishTaskDone(task, { file_id: result.fileId });
            } catch (e) {
                task = getTask();
                if (task && !task.isCancelled && e.name !== 'AbortError') {
                    console.error('Session upload failed:', e);
                    task.hasError = true;
                    if (e.code === 'network') task.statusText = this.t('conn_error');
                    else if (e.code === 'session_failed' && e.reason) task.statusText = this.t('upload_session_failed', { reason: e.reason });
                    // err_file_too_large is an unrelated 2 MB message; do not reuse it here.
                    else if (e.code === 'file_too_large') task.statusText = `${this.t('status_error')} (${e.code})`;
                    else task.statusText = this.handleCommonError(e.code, 'status_error');
                }
            } finally {
                sessionUploads.delete(taskId);
            }
            return true;
        },

        async uploadSingleFile(file, taskId, targetPath, overwrite = false, restarts = 0) {
            if (await this.uploadViaSession(file, taskId, targetPath, overwrite)) return;

            let CHUNK_SIZE = 5 * 1024 * 1024;
            if (file.size > 1000 * 1024 * 1024) {
                CHUNK_SIZE = 16 * 1024 * 1024;
            } else if (file.size > 100 * 1024 * 1024) {
                CHUNK_SIZE = 10 * 1024 * 1024;
            }
            const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
            let hasError = false;
            let restartNeeded = false;
            let task = this.uploadQueue.find(t => t.id === taskId);
            if (task) {
                task._progressMap = new Array(totalChunks).fill(0);
            }

            // Check if server already has some chunks for this task
            let existingChunks = [];
            try {
                const checkRes = await apiFetch(`/api/upload/check/${taskId}`);
                if (checkRes.ok) {
                    const checkData = await checkRes.json();
                    existingChunks = checkData.chunks || [];
                    if (task && existingChunks.length > 0) {
                        existingChunks.forEach(chunkIndex => {
                            const actualSize = (chunkIndex === totalChunks - 1)
                                ? (file.size % CHUNK_SIZE || CHUNK_SIZE)
                                : CHUNK_SIZE;
                            task._progressMap[chunkIndex] = actualSize;
                        });
                        const totalUploaded = task._progressMap.reduce((a, b) => a + b, 0);
                        task.uploadedBytes = Math.min(totalUploaded, file.size);
                        task.progress = Math.round((task.uploadedBytes / file.size) * 50);
                    }
                }
            } catch (e) {
                console.error("Resume check failed:", e);
            }

            task = this.uploadQueue.find(t => t.id === taskId);
            if (task) {
                task.startTime = Date.now();
                task.lastUpdateTime = task.startTime;
            }

            // Worker pool for parallel chunks
            const CHUNK_CONCURRENCY = 3;
            const chunkQueue = Array.from({ length: totalChunks }, (_, i) => i)
                                    .filter(i => !existingChunks.includes(i));

            if (chunkQueue.length === 0) {
                // The server holds every chunk but never handed the file to Telegram
                // (e.g. it restarted right after the last write). Hand-off only happens
                // when a chunk arrives, so re-send the last one instead of waiting on a
                // task that does not exist — the poller would then mark it done falsely.
                chunkQueue.push(totalChunks - 1);
            }

            const uploadWorker = async () => {
                while (chunkQueue.length > 0 && !hasError) {
                    const chunkIndex = chunkQueue.shift();
                    let task = this.uploadQueue.find(t => t.id === taskId);
                    if (!task || task.isCancelled) break;

                    const start = chunkIndex * CHUNK_SIZE;
                    const end = Math.min(start + CHUNK_SIZE, file.size);
                    const chunk = file.slice(start, end);
                    const fd = new FormData();
                    fd.append('file', chunk);
                    fd.append('filename', file.name);
                    fd.append('path', targetPath);
                    fd.append('task_id', taskId);
                    fd.append('chunk_index', chunkIndex);
                    fd.append('total_chunks', totalChunks);
                    fd.append('total_size', file.size);
                    fd.append('chunk_size', CHUNK_SIZE);
                    fd.append('overwrite', overwrite);

                    let retries = 3;
                    let success = false;
                    while (retries > 0 && !success) {
                        task = this.uploadQueue.find(t => t.id === taskId);
                        if (task && task.isCancelled) return; // Exit if already cancelled

                        try {
                            if (task && !task.statusText.includes(this.t('status_error'))) {
                                const uploadedStr = this.formatBytes(task.uploadedBytes || 0);
                                const totalStr = this.formatBytes(file.size);
                                task.statusText = `${this.t('pushing', { uploaded: uploadedStr, total: totalStr })} ${retries < 3 ? '(' + this.t('retry') + ' ' + (3 - retries) + ')' : ''}`;
                            }


                            const result = await new Promise((resolve, reject) => {
                                const xhr = new XMLHttpRequest();
                                if (task) {
                                    if (!task._xhrs) task._xhrs = [];
                                    task._xhrs.push(xhr);
                                }

                                xhr.open('POST', '/api/upload');
                                xhr.setRequestHeader('X-CSRF-Token', TeleCloud.getCsrfToken());

                                xhr.upload.onprogress = (e) => {
                                    if (e.lengthComputable) {
                                        const now = Date.now();
                                        const task = this.uploadQueue.find(t => t.id === taskId);
                                        if (task && task._progressMap) {
                                            task._progressMap[chunkIndex] = e.loaded;

                                            const totalUploaded = task._progressMap.reduce((a, b) => a + b, 0);
                                            task.uploadedBytes = Math.min(totalUploaded, file.size);

                                            if (task.lastUpdateTime && task.lastUpdateTime < now) {
                                                const elapsed = (now - task.lastUpdateTime) / 1000;
                                                const bytesSentSinceLast = totalUploaded - (task.lastUploadedBytes || 0);
                                                if (elapsed > 0.1) {
                                                    const instantSpeed = bytesSentSinceLast / elapsed;
                                                    if (task.speed === 0) task.speed = instantSpeed;
                                                    else task.speed = (task.speed * 0.8) + (instantSpeed * 0.2);

                                                    task.lastUpdateTime = now;
                                                    task.lastUploadedBytes = totalUploaded;
                                                }
                                            } else {
                                                task.lastUpdateTime = now;
                                                task.lastUploadedBytes = totalUploaded;
                                            }

                                            const overallPercent = (task.uploadedBytes / file.size) * 50;
                                            task.progress = Math.min(50, Math.round(overallPercent));

                                            // Real-time byte progress in status text
                                            const uploadedStr = this.formatBytes(task.uploadedBytes);
                                            const totalStr = this.formatBytes(file.size);
                                            task.statusText = this.t('pushing', { uploaded: uploadedStr, total: totalStr });
                                        }
                                    }
                                };
                                xhr.onload = () => {
                                    const task = this.uploadQueue.find(t => t.id === taskId);
                                    if (task && task._xhrs) task._xhrs = task._xhrs.filter(x => x !== xhr);

                                    if (xhr.status >= 200 && xhr.status < 300) {
                                        // Mark chunk as fully completed in the map
                                        if (task && task._progressMap) {
                                            task._progressMap[chunkIndex] = chunk.size;
                                        }
                                        try { resolve(JSON.parse(xhr.responseText)); } catch(e) { reject(e); }
                                    } else {
                                        let code = '';
                                        try { code = JSON.parse(xhr.responseText).error || ''; } catch(e) {}
                                        const err = new Error(code || `Upload failed (${xhr.status})`);
                                        err.status = xhr.status;
                                        err.code = code;
                                        reject(err);
                                    }
                                };
                                xhr.onerror = () => {
                                    const task = this.uploadQueue.find(t => t.id === taskId);
                                    if (task) {
                                        if (task._xhrs) task._xhrs = task._xhrs.filter(x => x !== xhr);
                                    }
                                    reject(new Error(this.t('conn_error')));
                                };
                                xhr.onabort = () => {
                                    const task = this.uploadQueue.find(t => t.id === taskId);
                                    if (task) {
                                        if (task._xhrs) task._xhrs = task._xhrs.filter(x => x !== xhr);
                                    }
                                    const msg = (task && task.isCancelled) ? this.t('cancelled') : this.t('conn_error');
                                    reject(new Error(msg));
                                };
                                xhr.send(fd);
                            });

                            success = true;
                            if (task) {
                                const totalUploaded = task._progressMap.reduce((a, b) => a + b, 0);
                                task.uploadedBytes = Math.min(totalUploaded, file.size);
                                task.progress = Math.round((task.uploadedBytes / file.size) * 50);
                                if (result.status === "processing_telegram") {
                                    task.statusText = this.t('syncing_tg');
                                }
                            }
                        } catch (err) {
                            // 4xx answers are deterministic: re-sending the same chunk cannot succeed.
                            if (err.status >= 400 && err.status < 500) {
                                let task = this.uploadQueue.find(t => t.id === taskId);
                                hasError = true;
                                chunkQueue.length = 0;
                                if (task && task.isCancelled) return;
                                if (err.code === 'upload_cancelled') {
                                    // Cancelled elsewhere (another tab or device).
                                    if (task) {
                                        task.isCancelled = true;
                                        task.statusText = this.t('cancelled');
                                    }
                                    return;
                                }
                                // The server lost this task's temp file (cleanup sweep, cancel from
                                // another tab): start over once from a clean server state.
                                if (err.code === 'upload_state_lost' && restarts === 0) {
                                    restartNeeded = true;
                                    return;
                                }
                                if (task) {
                                    task.statusText = err.code
                                        ? this.handleCommonError(err.code, 'status_error')
                                        : `${this.t('status_error')} (${err.status})`;
                                    task.hasError = true;
                                }
                                return;
                            }
                            retries--;
                            console.error(`Upload chunk ${chunkIndex} error (retries left: ${retries}):`, err);
                            if (retries === 0) {
                                let task = this.uploadQueue.find(t => t.id === taskId);
                                if(task && !task.isCancelled) {
                                    task.statusText = this.t('conn_error');
                                    task.hasError = true;
                                }
                                hasError = true;
                            } else {
                                await new Promise(r => setTimeout(r, 2000)); // Wait before retry
                            }
                        }
                    }
                }
            };

            const workers = [];
            for (let i = 0; i < Math.min(CHUNK_CONCURRENCY, totalChunks); i++) {
                workers.push(uploadWorker());
            }
            await Promise.all(workers);

            if (restartNeeded) {
                task = this.uploadQueue.find(t => t.id === taskId);
                if (task && !task.isCancelled) {
                    task.progress = 0;
                    task.uploadedBytes = 0;
                    task.hasError = false;
                    await this.uploadSingleFile(file, taskId, targetPath, overwrite, restarts + 1);
                }
                return;
            }

            // Fallback polling: if WS missed the `done`/`error` message (common when uploading
            // many files simultaneously and WS reconnects or browser is overloaded), register
            // with the shared poller which resolves terminal states via the task status API.
            if (!hasError) {
                this.registerTaskPoll(taskId);
            }
        },

        // Marks a task done with the standard 5s removal countdown. Guarded by
        // _countdownStarted so WS handler and poller never double-start timers.
        finishTaskDone(task, serverTask) {
            task.progress = 100;
            task.status = 'done';
            task.statusText = this.t('done');
            task.hasError = false;
            if (serverTask && serverTask.file_id) task.fileId = serverTask.file_id;
            this.fetchFiles(true);
            if (task._countdownStarted) return;
            task._countdownStarted = true;
            task.countdown = 5;
            if (task.countdownInterval) clearInterval(task.countdownInterval);
            task.countdownInterval = setInterval(() => {
                task.countdown--;
                if (task.countdown <= 0) {
                    clearInterval(task.countdownInterval);
                    this.uploadQueue = this.uploadQueue.filter(q => q.id !== task.id);
                }
            }, 1000);
        },

        // Shared status poller: one loop and one `/api/tasks` request per tick for ALL
        // registered tasks, instead of a separate polling loop per uploaded file
        // (which multiplied identical requests when uploading many files at once).
        registerTaskPoll(taskId) {
            if (!this._pollTasks) this._pollTasks = new Map();
            if (this._pollTasks.has(taskId)) return;
            this._pollTasks.set(taskId, { start: Date.now(), missing: 0 });
            if (this._pollLoopRunning) return;
            this._pollLoopRunning = true;

            const POLL_INTERVAL = 3000;
            const POLL_TIMEOUT = 10 * 60 * 1000;

            const loop = async () => {
                while (this._pollTasks.size > 0) {
                    await new Promise(r => setTimeout(r, POLL_INTERVAL));

                    // Drop tasks resolved by WS, removed from queue, or timed out
                    for (const [id, st] of this._pollTasks) {
                        const t = this.uploadQueue.find(q => q.id === id);
                        if (!t || t.status === 'done' || t.isCancelled || t.hasError ||
                            Date.now() - st.start > POLL_TIMEOUT) {
                            this._pollTasks.delete(id);
                        }
                    }
                    if (this._pollTasks.size === 0) break;

                    let serverTasks;
                    try {
                        const res = await apiFetch('/api/tasks');
                        if (!res.ok) continue;
                        const data = await res.json();
                        serverTasks = data.tasks || {};
                    } catch (e) {
                        console.warn('[Poll] Task status check failed:', e);
                        continue;
                    }

                    for (const [id, st] of this._pollTasks) {
                        const task = this.uploadQueue.find(q => q.id === id);
                        if (!task) { this._pollTasks.delete(id); continue; }

                        const serverTask = serverTasks[id];
                        if (!serverTask) {
                            // Task no longer on server — may have been cleaned up after done.
                            // Give WS two more poll cycles before assuming completion.
                            if (++st.missing >= 2) {
                                this._pollTasks.delete(id);
                                if (task.status !== 'done' && !task.hasError) {
                                    this.finishTaskDone(task, null);
                                }
                            }
                            continue;
                        }
                        st.missing = 0;

                        if (serverTask.status === 'done') {
                            this._pollTasks.delete(id);
                            this.finishTaskDone(task, serverTask);
                        } else if (serverTask.status === 'error') {
                            this._pollTasks.delete(id);
                            const errorMsg = serverTask.message || '';
                            let displayError;
                            const colonIdx = errorMsg.indexOf(': ');
                            if (colonIdx > 0) {
                                const keyPart = errorMsg.substring(0, colonIdx);
                                const detailPart = errorMsg.substring(colonIdx + 2);
                                const translatedKey = this.t(keyPart);
                                displayError = (translatedKey !== keyPart) ? translatedKey + ' (' + detailPart + ')' : errorMsg;
                            } else {
                                const translated = this.t(errorMsg);
                                displayError = (translated !== errorMsg) ? translated : errorMsg;
                            }
                            task.statusText = this.t('status_error') + ': ' + displayError;
                            task.hasError = true;
                            task.status = 'error';
                        } else if (serverTask.status === 'cancelled') {
                            this._pollTasks.delete(id);
                            task.statusText = this.t('cancelled');
                            task.isCancelled = true;
                            task.status = 'cancelled';
                        } else if (serverTask.status === 'telegram' && serverTask.percent !== undefined) {
                            // Still in progress — update progress display from server data
                            task.progress = 50 + Math.round(serverTask.percent / 2);
                            task.statusText = this.t('telegram');
                        }
                    }
                }
                this._pollLoopRunning = false;
            };
            loop();
        },
        async toggleShare(file) {
            const targetFile = this.files.find(f => f.id === file.id);
            if (targetFile) {
                if (targetFile.share_token) {
                    const response = await apiFetch(`/api/files/${file.id}/share`, { method: 'DELETE' });
                    if (response.ok) {
                        targetFile.share_token = null;
                        targetFile.has_share_password = false;
                        this.showToast(this.t('toast_revoked'), 'success');
                    } else {
                        const data = await response.json();
                        this.showToast(this.handleCommonError(data.error, 'status_error'), 'error');
                    }
                } else {
                    this.sharePasswordFile = targetFile;
                    this.sharePasswordEnabled = false;
                    this.sharePasswordInput = '';
                    this.sharePasswordModal = true;
                }
            }
        },
        async confirmCreateShare() {
            if (!this.sharePasswordFile) return;
            const targetFile = this.sharePasswordFile;
            const password = this.sharePasswordEnabled ? this.sharePasswordInput.trim() : '';
            this.sharePasswordModal = false;

            targetFile.share_token = 'loading...';
            const fd = new FormData();
            if (password) fd.append('password', password);
            try {
                const response = await apiFetch(`/api/files/${targetFile.id}/share`, { method: 'POST', body: fd });
                if (response.ok) {
                    const data = await response.json();
                    targetFile.share_token = data.share_token;
                    targetFile.direct_token = data.direct_token;
                    targetFile.has_share_password = !!password;
                    this.copyShareLink(targetFile, 'regular');
                } else {
                    targetFile.share_token = null;
                    const data = await response.json();
                    this.showToast(this.handleCommonError(data.error, 'status_error'), 'error');
                }
            } catch (err) {
                targetFile.share_token = null;
                console.error(err);
                this.showToast(this.t('status_error'), 'error');
            }
        },
        async copyShareLink(file, type = 'regular') {
            const link = type === 'direct' ? `${window.location.origin}/dl/${file.direct_token}` : `${window.location.origin}/s/${file.share_token}`;
            try {
                await TeleCloud.copyToClipboard(link);
                const label = type === 'direct' ? this.t('link_direct') : this.t('link_share');
                this.showToast(this.t('toast_copied', {t: label}));
            } catch (err) {
                console.error('Failed to copy link:', err);
            }
        },
        showToast(msg, type = 'success', duration = 3500) {
            if (this.toastTimeout) clearTimeout(this.toastTimeout);
            this.toastModal = { show: true, message: msg, type: type, persistent: duration === 0 };
            if (duration > 0) {
                this.toastTimeout = setTimeout(() => { this.toastModal.show = false; }, duration);
            }
        },
        async deleteFile(id) {
            const confirmed = await this.customConfirm(this.t('delete_confirm_title'), this.t('delete_confirm_msg'), true);
            if (!confirmed) return;
            this.files = this.files.filter(f => f.id !== id);
            const response = await apiFetch(`/api/files/${id}`, { method: 'DELETE' });
            if (response.ok) {
                this.fetchFiles(true);
                this.showToast(this.t('toast_deleted', {n: 1}), 'success');
            } else {
                const data = await response.json();
                this.showToast(this.handleCommonError(data.error, 'status_error'), 'error');
                this.fetchFiles(true);
            }
        },
        async regenerateThumb(id) {
            this.showToast(this.t('toast_regenerating_cover'), 'info', 0);
            try {
                const response = await apiFetch(`/api/files/${id}/regenerate-thumb`, {
                    method: 'POST'
                });
                if (response.ok) {
                    this.showToast(this.t('toast_regenerate_cover_success'), 'success');
                    this.fetchFiles(true);
                } else {
                    const data = await response.json();
                    this.showToast(this.handleCommonError(data.error, 'toast_regenerate_cover_failed'), 'error');
                }
            } catch (err) {
                console.error(err);
                this.showToast(this.t('toast_regenerate_cover_failed'), 'error');
            }
        },
        supportsThumbnail(file) {
            if (!file || file.is_folder) return false;
            const mime = file.mime_type || '';
            if (mime.startsWith('image/') || mime.startsWith('video/') || mime.startsWith('audio/')) {
                return true;
            }
            const ext = (file.filename || '').split('.').pop().toLowerCase();
            return ['epub', 'cbz'].includes(ext);
        },
        async renameFile(file) {
            const newName = await this.customPrompt(this.t('rename_title'), file.filename);
            if (!newName || newName === file.filename) return;
            const targetFile = this.files.find(f => f.id === file.id);
            if(targetFile) targetFile.filename = newName;
            const fd = new FormData(); fd.append('new_name', newName);
            const response = await apiFetch(`/api/files/${file.id}/rename`, { method: 'PUT', body: fd });
            if (response.ok) {
                this.fetchFiles(true);
                this.showToast(this.t('toast_renamed'));
            } else {
                const data = await response.json();
                this.showToast(this.handleCommonError(data.error, 'status_error'), 'error');
                this.fetchFiles(true);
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
        ...createMediaPlayerMixin(),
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

            const langMap = {
                'js': 'javascript', 'json': 'json', 'py': 'python', 'go': 'go',
                'html': 'markup', 'css': 'css', 'yml': 'yaml', 'yaml': 'yaml',
                'sql': 'sql', 'sh': 'bash', 'md': 'markdown', 'c': 'clike', 'cpp': 'clike',
                'h': 'clike', 'hpp': 'clike', 'cs': 'clike', 'java': 'java', 'rb': 'ruby',
                'rs': 'rust', 'swift': 'swift'
            };

            const mimeTypes = {
                'mp4': 'video/mp4', 'webm': 'video/webm', 'ogg': 'video/ogg', 'ogv': 'video/ogg',
                'mov': 'video/mp4', 'mkv': 'video/webm', 'mp3': 'audio/mpeg', 'wav': 'audio/wav',
                'flac': 'audio/flac', 'm4a': 'audio/mp4', 'opus': 'audio/ogg', 'oga': 'audio/ogg',
                'aac': 'audio/aac', 'm4b': 'audio/mp4'
            };
            let isMedia = false; let mediaHtml = ''; let playerTarget = null;
            let isLarge = false;
            const streamUrl = `/api/files/${file.id}/stream`;
            const thumbUrl = `/api/files/${file.id}/thumb`;

            mediaHtml = TeleCloud.getMediaHtml(file);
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
            const streamUrl = `/api/files/${file.id}/stream`;
            const langMap = { 'js': 'javascript', 'json': 'json', 'py': 'python', 'go': 'go', 'html': 'markup', 'css': 'css', 'yml': 'yaml', 'yaml': 'yaml', 'sql': 'sql', 'sh': 'bash', 'md': 'markdown' };

            this.fileInfoModal.isPreviewLoading = true;
            this.fileInfoModal.isMedia = false;

            try {
                const response = await apiFetch(streamUrl, { headers: { 'Range': 'bytes=0-262144' } });
                if (!response.ok && response.status !== 206) throw new Error("Failed to fetch");
                const content = await response.text();

                let mediaHtml = '';
                if (ext === 'md') {
                    mediaHtml = `<div class="text-preview-container markdown-preview">${this.parseMarkdown(content)}</div>`;
                } else {
                    const lang = langMap[ext] || 'none';
                    mediaHtml = `<div class="text-preview-container"><pre><code class="language-${lang}">${content.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code></pre></div>`;
                }
                this.fileInfoModal.mediaHtml = mediaHtml;
                this.fileInfoModal.isMedia = true;

                if (ext !== 'md') {
                    ensurePrismLoaded().then(() => {
                        setTimeout(() => window.Prism.highlightAllUnder(document.querySelector('.text-preview-container')), 50);
                    });
                }
            } catch (e) {
                console.error("Preview failed", e);
                this.fileInfoModal.mediaHtml = `<div class="p-4 text-center text-red-500 text-sm">${this.t('preview_error')}</div>`;
                this.fileInfoModal.isMedia = true;
            } finally {
                this.fileInfoModal.isPreviewLoading = false;
            }
        },

        async fetchPasskeys() {
            try {
                const resp = await apiFetch('/api/passkeys');
                this.passkeys = (await resp.json()) || [];
            } catch (err) {
                console.error('Failed to fetch passkeys', err);
                this.passkeys = [];
            }
        },

        async registerPasskey() {
            if (!this.webauthnRPID) {
                this.showToast(this.t('err_passkey_not_configured'), 'error');
                if (this.isAdmin) {
                    this.currentTab = 'settings';
                    this.settingsTab = 'system';
                }
                return;
            }
            if (!window.PublicKeyCredential) {
                this.showToast(this.t('passkey_not_supported'), 'error');
                return;
            }

            const name = await this.customPrompt(this.t('passkey_name_prompt'), "My Passkey");
            if (!name) return;

            try {
                const beginResp = await apiFetch('/api/passkey/register/begin');
                const options = await beginResp.json();

                if (options.error) throw new Error(options.error);

                // Prepare options
                const bufferToBase64 = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
                const base64ToBuffer = (base64) => {
                    const binary = atob(base64.replace(/-/g, "+").replace(/_/g, "/"));
                    const buffer = new Uint8Array(binary.length);
                    for (let i = 0; i < binary.length; i++) buffer[i] = binary.charCodeAt(i);
                    return buffer.buffer;
                };

                options.publicKey.challenge = base64ToBuffer(options.publicKey.challenge);
                options.publicKey.user.id = base64ToBuffer(options.publicKey.user.id);
                if (options.publicKey.excludeCredentials) {
                    options.publicKey.excludeCredentials.forEach(c => c.id = base64ToBuffer(c.id));
                }

                const credential = await navigator.credentials.create(options);

                const finishResp = await apiFetch('/api/passkey/register/finish?name=' + encodeURIComponent(name), {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id: credential.id,
                        rawId: bufferToBase64(credential.rawId),
                        type: credential.type,
                        response: {
                            attestationObject: bufferToBase64(credential.response.attestationObject),
                            clientDataJSON: bufferToBase64(credential.response.clientDataJSON),
                            transports: credential.response.getTransports ? credential.response.getTransports() : []
                        }
                    })
                });

                const result = await finishResp.json();
                if (result.status === 'success') {
                    this.showToast(this.t('passkey_registered'), 'success');
                    this.fetchPasskeys();
                } else {
                    throw new Error(result.error || this.t('err_passkey_reg_failed'));
                }
            } catch (err) {
                if (err.name === 'AbortError' || err.name === 'NotAllowedError') return;
                console.error(err);
                this.showToast(this.t('passkey_error') + ': ' + err.message, 'error');
            }
        },

        async deletePasskey(id) {
            const ok = await this.customConfirm(this.t('delete_confirm_title'), this.t('delete_confirm_msg'), true);
            if (!ok) return;

            try {
                const resp = await apiFetch('/api/passkeys/' + id, {
                    method: 'DELETE'
                });
                const result = await resp.json();
                if (result.status === 'success') {
                    this.showToast(this.t('passkey_deleted'), 'success');
                    this.fetchPasskeys();
                } else {
                    throw new Error(result.error);
                }
            } catch (err) {
                this.showToast(this.t('passkey_error'), 'error');
            }
        },

        async renamePasskey(id, currentName) {
            const newName = await this.customPrompt(this.t('passkey_name_prompt'), currentName || "");
            if (!newName || newName === currentName) return;

            try {
                const fd = new FormData();
                fd.append('name', newName);
                const resp = await apiFetch(`/api/passkeys/${id}/rename`, {
                    method: 'POST',
                    body: fd
                });
                const result = await resp.json();
                if (result.status === 'success') {
                    this.showToast(this.t('passkey_renamed'), 'success');
                    this.fetchPasskeys();
                } else {
                    throw new Error(result.error);
                }
            } catch (err) {
                this.showToast(this.t('passkey_error'), 'error');
            }
        },
        async fetchYTDLPStatus() {
            try {
                const res = await apiFetch('/api/ytdlp/status');
                if (res.ok) {
                    const data = await res.json();
                    this.ytdlpEnabled = data.enabled;
                }
            } catch (e) { console.error('Failed to fetch ytdlp status', e); }
        },
        async fetchTorrentStatus() {
            try {
                const res = await apiFetch('/api/torrent/status');
                if (res.ok) {
                    const data = await res.json();
                    this.torrentEnabled = data.enabled;
                }
            } catch (e) { console.error('Failed to fetch torrent status', e); }
        },
        async submitTorrentAdd() {
            if (!this.torrentInput) return;
            this.torrentLoading = true;
            let fd = new FormData();
            fd.append('input', this.torrentInput);
            fd.append('path', this.currentPath);
            try {
                const res = await apiFetch('/api/torrent/add', {
                    method: 'POST',
                    body: fd
                });
                const d = await res.json();
                if (res.ok) {
                    this.showToast(this.t('torrent_started'), 'success');
                    this.torrentInput = '';
                    this.isQueueMinimized = false;
                    this.fetchActiveTasks();
                } else {
                    this.showToast(this.handleCommonError(d.error, 'status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            } finally {
                this.torrentLoading = false;
            }
        },
        async uploadTorrentFile(e) {
            const file = e.target.files[0];
            if (!file) return;

            this.torrentLoading = true;
            let fd = new FormData();
            fd.append('file', file);
            fd.append('path', this.currentPath);

            try {
                const res = await apiFetch('/api/torrent/upload', {
                    method: 'POST',
                    body: fd
                });
                const d = await res.json();
                if (res.ok) {
                    this.showToast(this.t('torrent_started'), 'success');
                    this.isQueueMinimized = false;
                    this.fetchActiveTasks();
                } else {
                    this.showToast(this.handleCommonError(d.error, 'status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            } finally {
                this.torrentLoading = false;
                e.target.value = '';
            }
        },
        async checkYTDLPCookies() {
            try {
                const res = await apiFetch('/api/ytdlp/cookies/status');
                const d = await res.json();
                this.ytdlpHasCookie = d.has_cookie;
            } catch (e) {
                console.error('Failed to check cookies:', e);
            }
        },
        async uploadYTDLPCookies(e) {
            const file = e.target.files[0];
            if (!file) return;

            let fd = new FormData();
            fd.append('cookie_file', file);
            try {
                const res = await apiFetch('/api/ytdlp/cookies', {
                    method: 'POST',
                    body: fd
                });
                if (res.ok) {
                    this.ytdlpHasCookie = true;
                    this.showToast(this.t('toast_success'), 'success');
                } else {
                    const d = await res.json();
                    this.showToast(this.handleCommonError(d.error, 'upload_failed'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            } finally {
                e.target.value = ''; // Reset input
            }
        },
        async removeYTDLPCookies() {
            try {
                const res = await apiFetch('/api/ytdlp/cookies', {
                    method: 'DELETE'
                });
                if (res.ok) {
                    this.ytdlpHasCookie = false;
                    this.showToast(this.t('toast_success'), 'success');
                } else {
                    this.showToast(this.t('status_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            }
        },
        async fetchYTDLPFormats() {
            if (!this.ytdlpUrl) return;

            // Basic URL validation
            try {
                new URL(this.ytdlpUrl);
            } catch (e) {
                this.showToast(this.t('invalid_url'), 'error');
                return;
            }

            this.ytdlpLoading = true;
            this.ytdlpInfo = null;
            let fd = new FormData();
            fd.append('url', this.ytdlpUrl);
            try {
                const res = await apiFetch('/api/ytdlp/formats', { method: 'POST', body: fd });
                const d = await res.json();
                if (res.ok) {
                    this.ytdlpInfo = d;
                    if (this.ytdlpInfo.formats && this.ytdlpInfo.formats.length > 0) {
                        this.ytdlpSelectedFormat = ''; // Default to best
                    }
                } else {
                    let errorMsg = d.error || 'ytdlp_error';
                    // Simplify complex yt-dlp error messages for the user
                    if (errorMsg.includes('Unsupported URL')) errorMsg = 'err_unsupported_url';
                    else if (errorMsg.includes('Unable to download webpage')) errorMsg = 'err_network_error';
                    else if (errorMsg.includes('Video unavailable')) errorMsg = 'err_video_unavailable';

                    this.showToast(this.handleCommonError(errorMsg, 'ytdlp_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            } finally {
                this.ytdlpLoading = false;
            }
        },
        async submitYTDLPDownload() {
            if (!this.ytdlpUrl) return;
            let fd = new FormData();
            fd.append('url', this.ytdlpUrl);
            fd.append('format_id', this.ytdlpSelectedFormat);
            fd.append('download_type', this.ytdlpDownloadType);
            fd.append('path', this.currentPath);
            try {
                const res = await apiFetch('/api/ytdlp/download', { method: 'POST', body: fd });
                if (res.ok) {
                    const data = await res.json();
                    if (!this.uploadQueue.some(t => t.id === data.task_id)) {
                        this.uploadQueue.push({
                            id: data.task_id,
                            name: this.ytdlpInfo ? this.ytdlpInfo.title : 'Media Download',
                        progress: 0,
                        statusText: this.t('initiating_ytdlp'),
                        hasError: false,
                        isCancelled: false,
                        status: 'preparing',
                        size: 0,
                        startTime: Date.now(),
                        uploadedBytes: 0,
                        speed: 0
                        });
                    } else {
                        // If task already created via WebSocket, just update its name
                        let t = this.uploadQueue.find(t => t.id === data.task_id);
                        if (t && this.ytdlpInfo) t.name = this.ytdlpInfo.title;
                    }
                    this.showToast(this.t('ytdlp_started'), 'success');
                    this.ytdlpUrl = '';
                    this.ytdlpInfo = null;
                } else {
                    const d = await res.json();
                    this.showToast(this.handleCommonError(d.error, 'ytdlp_error'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            }
        }
    }
}

window.cloudApp = cloudApp;

document.addEventListener('DOMContentLoaded', () => {
    Alpine.start();
});
