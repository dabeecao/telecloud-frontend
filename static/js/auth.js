/**
 * Lean entry bundle for lightweight auth/setup/error pages:
 * login.html, reset-admin.html, setup.html, share_login.html, error.html
 */
import Alpine from 'alpinejs';
import collapse from '@alpinejs/collapse';
import { apiFetch } from './modules/api-client.js';

Alpine.plugin(collapse);
window.Alpine = Alpine;

function authApp() {
    return {
        lang: TeleCloud.lang,
        username: '',
        password: '',
        confirmPassword: '',
        isLoggingIn: false,
        isPasskeyLoading: false,
        toastModal: { show: false, message: '', type: 'success', persistent: false },
        toastTimeout: null,
        modal: { show: false, type: 'alert', title: '', message: '', detail: null, input: '', resolve: null, isDanger: false, inputType: 'text' },
        forceChangeModal: {
            show: false,
            isPasskey: false,
            loading: false,
            newPassword: '',
            confirmPassword: '',
            showNewPassword: false,
            showConfirmPassword: false,
            error: '',
            persistent: true,
            resolve: null,
        },

        init() {
            window.addEventListener('tc-translations-loaded', (e) => {
                this.lang = '';
                this.$nextTick(() => { this.lang = e.detail.lang; });
            });
            TeleCloud.initTheme('system');
        },

        t(key, params) { return TeleCloud.t(key, params, this.lang); },
        async toggleLang() { this.lang = await TeleCloud.toggleLang(); },
        async setLang(code) { this.lang = await TeleCloud.setLang(code); },

        handleCommonError(errorStr, defaultKey = 'status_error') {
            if (!errorStr) return this.t(defaultKey);
            const errorKey = 'err_' + errorStr.toLowerCase().replace(/ /g, '_');
            const translated = this.t(errorKey);
            return (translated !== errorKey) ? translated : (this.t(defaultKey) + ' (' + errorStr + ')');
        },

        showToast(msg, type = 'success', duration = 3500) {
            if (this.toastTimeout) clearTimeout(this.toastTimeout);
            this.toastModal = { show: true, message: msg, type, persistent: duration === 0 };
            if (duration > 0) {
                this.toastTimeout = setTimeout(() => { this.toastModal.show = false; }, duration);
            }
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

        async login() {
            if (this.isLoggingIn) return;
            this.isLoggingIn = true;
            try {
                const fd = new FormData();
                fd.append('username', this.username);
                fd.append('password', this.password);
                const res = await fetch('/login', { method: 'POST', body: fd });
                if (res.ok) {
                    const data = await res.json();
                    if (data.status === 'force_password_change') {
                        this.forceChangeModal = {
                            show: true,
                            isPasskey: false,
                            loading: false,
                            newPassword: '',
                            confirmPassword: '',
                            showNewPassword: false,
                            showConfirmPassword: false,
                            error: '',
                            persistent: true,
                            resolve: null,
                        };
                        const newPasswordChanged = await new Promise((resolve) => {
                            this.forceChangeModal.resolve = resolve;
                        });
                        if (!newPasswordChanged) {
                            this.isLoggingIn = false;
                            return;
                        }
                        this.isLoggingIn = false;
                        return await this.login();
                    } else {
                        window.location.href = '/';
                    }
                } else {
                    const data = await res.json();
                    this.showToast(this.handleCommonError(data.error, 'toast_login_fail'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('conn_error'), 'error');
            } finally {
                this.isLoggingIn = false;
            }
        },

        async loginWithPasskey() {
            if (!window.PublicKeyCredential) {
                this.showToast(this.t('passkey_not_supported'), 'error');
                return;
            }
            if (this.isPasskeyLoading) return;
            this.isPasskeyLoading = true;
            try {
                const beginResp = await fetch('/api/passkey/login/begin' + (this.username ? '?username=' + encodeURIComponent(this.username) : ''));
                const options = await beginResp.json();
                if (options.error) throw new Error(options.error);
                const bufferToBase64 = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
                const base64ToBuffer = (base64) => {
                    const binary = atob(base64.replace(/-/g, '+').replace(/_/g, '/'));
                    const buffer = new Uint8Array(binary.length);
                    for (let i = 0; i < binary.length; i++) buffer[i] = binary.charCodeAt(i);
                    return buffer.buffer;
                };
                options.publicKey.challenge = base64ToBuffer(options.publicKey.challenge);
                if (options.publicKey.allowCredentials) {
                    options.publicKey.allowCredentials.forEach(c => { c.id = base64ToBuffer(c.id); });
                }
                const credential = await navigator.credentials.get(options);
                const finishResp = await apiFetch('/api/passkey/login/finish', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        id: credential.id,
                        rawId: bufferToBase64(credential.rawId),
                        type: credential.type,
                        response: {
                            authenticatorData: bufferToBase64(credential.response.authenticatorData),
                            clientDataJSON: bufferToBase64(credential.response.clientDataJSON),
                            signature: bufferToBase64(credential.response.signature),
                            userHandle: credential.response.userHandle ? bufferToBase64(credential.response.userHandle) : null,
                        },
                    }),
                });
                const result = await finishResp.json();
                if (result.status === 'force_password_change') {
                    this.isPasskeyLoading = false;
                    this.forceChangeModal = {
                        show: true,
                        isPasskey: true,
                        loading: false,
                        newPassword: '',
                        confirmPassword: '',
                        showNewPassword: false,
                        showConfirmPassword: false,
                        error: '',
                        persistent: true,
                        resolve: null,
                    };
                    const newPasswordChanged = await new Promise((resolve) => {
                        this.forceChangeModal.resolve = resolve;
                    });
                    if (newPasswordChanged) window.location.href = '/';
                } else if (result.status === 'success') {
                    window.location.href = '/';
                } else {
                    throw new Error(result.error || 'Passkey verification failed');
                }
            } catch (err) {
                console.error(err);
                this.showToast(this.handleCommonError(err.message, 'toast_login_fail'), 'error');
            } finally {
                this.isPasskeyLoading = false;
            }
        },

        async submitFirstTimePasswordChange() {
            const newPass = this.forceChangeModal.newPassword;
            const confirmPass = this.forceChangeModal.confirmPassword;
            if (!newPass) {
                this.forceChangeModal.error = this.t('enter_new_password') || 'Enter new password';
                return;
            }
            if (newPass !== confirmPass) {
                this.forceChangeModal.error = this.t('toast_pass_mismatch') || 'Passwords do not match!';
                return;
            }
            this.forceChangeModal.loading = true;
            this.forceChangeModal.error = '';
            try {
                const cfd = new FormData();
                cfd.append('old_password', this.forceChangeModal.isPasskey ? '' : this.password);
                cfd.append('new_password', newPass);
                const headers = {};
                if (!this.forceChangeModal.isPasskey) {
                    headers['Authorization'] = 'Basic ' + btoa(this.username + ':' + this.password);
                }
                const cres = await apiFetch('/api/settings/password', {
                    method: 'POST',
                    body: cfd,
                    headers,
                });
                if (cres.ok) {
                    this.showToast(this.t('toast_pass_changed'), 'success');
                    this.password = newPass;
                    this.forceChangeModal.show = false;
                    if (this.forceChangeModal.resolve) this.forceChangeModal.resolve(true);
                } else {
                    const d = await cres.json();
                    this.forceChangeModal.error = this.handleCommonError(d.error, 'status_error');
                }
            } catch (e) {
                this.forceChangeModal.error = this.t('conn_error') || 'Connection error!';
            } finally {
                this.forceChangeModal.loading = false;
            }
        },

        async resetAdmin() {
            if (this.password !== this.confirmPassword) {
                this.showToast(this.t('toast_pass_mismatch'), 'error');
                return;
            }
            const urlParams = new URLSearchParams(window.location.search);
            const token = urlParams.get('token');
            if (!token) {
                this.showToast(this.t('invalid_token'), 'error');
                return;
            }
            const fd = new FormData();
            fd.append('token', token);
            fd.append('password', this.password);
            try {
                const res = await apiFetch('/reset-admin' + window.location.search, {
                    method: 'POST',
                    body: fd,
                });
                if (res.ok) {
                    window.location.href = '/login';
                } else {
                    const d = await res.json();
                    this.showToast(this.handleCommonError(d.error, 'reset_failed'), 'error');
                }
            } catch (e) {
                this.showToast(this.t('reset_error'), 'error');
            }
        },
    };
}

window.authApp = authApp;
window.cloudApp = authApp;

document.addEventListener('DOMContentLoaded', () => {
    Alpine.start();
});
