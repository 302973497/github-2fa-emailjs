// ==UserScript==
// @name         GitHub 2FA 邮箱验证码自动发送 (EmailJS)
// @namespace    https://github.com/
// @version      1.0.1
// @description  本地计算 GitHub TOTP 验证码并通过 EmailJS 发送到邮箱，内置可视化配置面板
// @downloadURL  https://raw.githubusercontent.com/302973497/github-2fa-emailjs/main/github-2fa-emailjs.user.js
// @updateURL    https://raw.githubusercontent.com/302973497/github-2fa-emailjs/main/github-2fa-emailjs.user.js
// @match        https://github.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addStyle
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      api.emailjs.com
// @run-at       document-end
// ==/UserScript==

(function () {
    'use strict';

    const STORAGE_KEY = 'gh_totp_emailjs_cfg_v1';
    const DEFAULT_CFG = {
        secret: '',
        serviceId: '',
        templateId: '',
        publicKey: '',
        autoSend: true,
    };

    let lastAutoSendTime = 0;
    let isSending = false;

    // ========== 配置读写 ==========
    function loadCfg() {
        const saved = GM_getValue(STORAGE_KEY, {});
        return Object.assign({}, DEFAULT_CFG, saved);
    }

    function saveCfg(cfg) {
        GM_setValue(STORAGE_KEY, cfg);
    }

    // ========== TOTP 核心计算 (RFC 6238 / HMAC-SHA1) ==========
    function base32ToBytes(base32) {
        const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
        const clean = String(base32 || '').toUpperCase().replace(/[\s=-]+/g, '');
        if (!clean) throw new Error('未填写 GitHub Setup Key');
        let bits = '';
        for (const ch of clean) {
            const idx = alphabet.indexOf(ch);
            if (idx === -1) throw new Error(`Setup Key 含非法字符: "${ch}"`);
            bits += idx.toString(2).padStart(5, '0');
        }
        const bytes = new Uint8Array(Math.floor(bits.length / 8));
        for (let i = 0; i < bytes.length; i++) {
            bytes[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
        }
        return bytes;
    }

    async function generateTOTP(secret, stepOffset = 0) {
        const keyBytes = base32ToBytes(secret);
        const step = Math.floor(Date.now() / 1000 / 30) + stepOffset;

        const buf = new ArrayBuffer(8);
        const view = new DataView(buf);
        view.setUint32(0, Math.floor(step / 0x100000000), false);
        view.setUint32(4, step >>> 0, false);

        const cryptoKey = await crypto.subtle.importKey(
            'raw',
            keyBytes,
            { name: 'HMAC', hash: 'SHA-1' },
            false,
            ['sign']
        );
        const sig = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, buf));
        const offset = sig[sig.length - 1] & 0x0f;
        const binCode =
            ((sig[offset] & 0x7f) << 24) |
            ((sig[offset + 1] & 0xff) << 16) |
            ((sig[offset + 2] & 0xff) << 8) |
            (sig[offset + 3] & 0xff);

        return String(binCode % 1000000).padStart(6, '0');
    }

    function formatTime(unixSec) {
        const d = new Date(unixSec * 1000);
        const pad = (n) => String(n).padStart(2, '0');
        return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    }

    // ========== 发信逻辑 ==========
    async function sendCodeEmail(cfgOverride) {
        if (isSending) throw new Error('正在发送中，请稍候...');
        const cfg = cfgOverride || loadCfg();

        if (!cfg.secret.trim()) throw new Error('请先填写 GitHub Setup Key');
        if (!cfg.serviceId.trim()) throw new Error('请先填写 EmailJS Service ID');
        if (!cfg.templateId.trim()) throw new Error('请先填写 EmailJS Template ID');
        if (!cfg.publicKey.trim()) throw new Error('请先填写 EmailJS Public Key');

        isSending = true;
        try {
            const nowSec = Math.floor(Date.now() / 1000);
            const step = Math.floor(nowSec / 30);
            const secondsLeft = 30 - (nowSec % 30);

            const codeNow = await generateTOTP(cfg.secret, 0);
            const codeNext = await generateTOTP(cfg.secret, 1);
            const expireNow = formatTime((step + 1) * 30);
            const expireNext = formatTime((step + 2) * 30);

            const payload = {
                service_id: cfg.serviceId.trim(),
                template_id: cfg.templateId.trim(),
                user_id: cfg.publicKey.trim(),
                template_params: {
                    code_now: codeNow,
                    code_next: codeNext,
                    seconds_left: String(secondsLeft),
                    expire_now: expireNow,
                    expire_next: expireNext,
                },
            };

            return await new Promise((resolve, reject) => {
                GM_xmlhttpRequest({
                    method: 'POST',
                    url: 'https://api.emailjs.com/api/v1.0/email/send',
                    headers: { 'Content-Type': 'application/json' },
                    data: JSON.stringify(payload),
                    timeout: 15000,
                    onload(res) {
                        if (res.status >= 200 && res.status < 300) {
                            resolve({ secondsLeft, expireNow });
                        } else {
                            reject(new Error(`HTTP ${res.status}: ${res.responseText || '请求被拒绝'}`));
                        }
                    },
                    onerror() {
                        reject(new Error('网络错误，无法连接 api.emailjs.com'));
                    },
                    ontimeout() {
                        reject(new Error('请求超时，请检查网络'));
                    },
                });
            });
        } finally {
            isSending = false;
        }
    }

    // ========== DOM 构建辅助（避免 Trusted Types 报错） ==========
    function el(tag, props = {}, ...children) {
        const node = document.createElement(tag);
        for (const [k, v] of Object.entries(props)) {
            if (k === 'className') node.className = v;
            else if (k === 'text') node.textContent = v;
            else if (k.startsWith('on') && typeof v === 'function') {
                node.addEventListener(k.slice(2).toLowerCase(), v);
            } else if (k === 'checked' || k === 'value' || k === 'disabled') {
                node[k] = v;
            } else {
                node.setAttribute(k, v);
            }
        }
        for (const child of children) {
            if (child == null) continue;
            node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
        }
        return node;
    }

    // ========== 样式注入 ==========
    GM_addStyle(`
        #gh-totp-overlay {
            position: fixed; inset: 0; z-index: 2147483647;
            background: rgba(0, 0, 0, 0.68);
            display: flex; align-items: center; justify-content: center;
            padding: 16px; box-sizing: border-box;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
        #gh-totp-card {
            width: 100%; max-width: 420px; max-height: 88vh; overflow-y: auto;
            background: #161b22; color: #c9d1d9;
            border: 1px solid #30363d; border-radius: 12px;
            box-shadow: 0 16px 48px rgba(0, 0, 0, 0.6);
            padding: 20px; box-sizing: border-box;
        }
        .gh-totp-header {
            display: flex; align-items: center; justify-content: space-between;
            margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid #21262d;
        }
        .gh-totp-title { font-size: 16px; font-weight: 600; color: #f0f6fc; margin: 0; }
        .gh-totp-close {
            background: none; border: none; color: #8b949e; font-size: 22px;
            line-height: 1; cursor: pointer; padding: 2px 6px; border-radius: 6px;
        }
        .gh-totp-close:hover { background: #21262d; color: #f0f6fc; }
        .gh-totp-field { margin-bottom: 14px; }
        .gh-totp-label {
            display: block; font-size: 13px; font-weight: 500;
            color: #c9d1d9; margin-bottom: 6px;
        }
        .gh-totp-input-row { display: flex; gap: 6px; }
        .gh-totp-input {
            width: 100%; box-sizing: border-box;
            background: #0d1117; color: #f0f6fc;
            border: 1px solid #30363d; border-radius: 6px;
            padding: 9px 11px; font-size: 14px; outline: none;
        }
        .gh-totp-input:focus { border-color: #58a6ff; box-shadow: 0 0 0 2px rgba(88,166,255,0.2); }
        .gh-totp-eye {
            flex-shrink: 0; background: #21262d; color: #c9d1d9;
            border: 1px solid #30363d; border-radius: 6px;
            padding: 0 12px; font-size: 13px; cursor: pointer;
        }
        .gh-totp-eye:hover { background: #30363d; }
        .gh-totp-hint { font-size: 12px; color: #8b949e; margin-top: 4px; line-height: 1.4; }
        .gh-totp-check-row {
            display: flex; align-items: center; gap: 8px;
            font-size: 13px; color: #c9d1d9; cursor: pointer; user-select: none;
        }
        .gh-totp-check-row input { width: 16px; height: 16px; cursor: pointer; }
        .gh-totp-status {
            margin: 12px 0; padding: 10px 12px; border-radius: 6px;
            font-size: 13px; line-height: 1.45; display: none; word-break: break-all;
        }
        .gh-totp-status.info { display: block; background: #1f2937; color: #93c5fd; border: 1px solid #1d4ed8; }
        .gh-totp-status.ok   { display: block; background: #0f291e; color: #56d364; border: 1px solid #238636; }
        .gh-totp-status.err  { display: block; background: #2d1418; color: #ff7b72; border: 1px solid #da3633; }
        .gh-totp-actions { display: flex; gap: 10px; margin-top: 16px; }
        .gh-totp-btn {
            flex: 1; padding: 10px 12px; border-radius: 6px; font-size: 14px;
            font-weight: 500; cursor: pointer; border: 1px solid transparent;
        }
        .gh-totp-btn:disabled { opacity: 0.6; cursor: not-allowed; }
        .gh-totp-btn-primary { background: #238636; color: #fff; }
        .gh-totp-btn-primary:hover:not(:disabled) { background: #2ea043; }
        .gh-totp-btn-secondary { background: #1f6feb; color: #fff; }
        .gh-totp-btn-secondary:hover:not(:disabled) { background: #388bfd; }

        #gh-totp-toast {
            position: fixed; top: 18px; left: 50%; transform: translateX(-50%);
            z-index: 2147483647; max-width: 90vw;
            padding: 10px 16px; border-radius: 8px; font-size: 13px; font-weight: 500;
            box-shadow: 0 8px 24px rgba(0,0,0,0.45);
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        }
        #gh-totp-fab {
            position: fixed; right: 16px; bottom: 20px; z-index: 2147483646;
            display: flex; gap: 6px;
        }
        #gh-totp-fab button {
            background: #1b2838; color: #66c0f4; border: 1px solid #2a475e;
            border-radius: 20px; padding: 8px 14px; font-size: 13px; font-weight: 500;
            cursor: pointer; box-shadow: 0 4px 14px rgba(0,0,0,0.4);
        }
        #gh-totp-fab button:hover { background: #2a475e; color: #fff; }
    `);

    // ========== 轻提示 ==========
    let toastTimer = null;
    function showToast(msg, type = 'info') {
        const old = document.getElementById('gh-totp-toast');
        if (old) old.remove();
        clearTimeout(toastTimer);

        const colors = {
            info: { bg: '#1b2838', fg: '#66c0f4', bd: '#2a475e' },
            ok:   { bg: '#0f291e', fg: '#56d364', bd: '#238636' },
            err:  { bg: '#2d1418', fg: '#ff7b72', bd: '#da3633' },
        }[type] || { bg: '#1b2838', fg: '#fff', bd: '#2a475e' };

        const toast = el('div', { id: 'gh-totp-toast', text: msg });
        toast.style.background = colors.bg;
        toast.style.color = colors.fg;
        toast.style.border = `1px solid ${colors.bd}`;
        document.body.appendChild(toast);

        toastTimer = setTimeout(() => toast.remove(), 4000);
    }

    // ========== 可视化配置界面 ==========
    function openSettingsModal() {
        const existing = document.getElementById('gh-totp-overlay');
        if (existing) existing.remove();

        const cfg = loadCfg();

        const secretInput = el('input', {
            className: 'gh-totp-input',
            type: 'password',
            value: cfg.secret,
            placeholder: '粘贴 GitHub 2FA Setup Key（Base32）',
            autocomplete: 'off',
        });
        const eyeBtn = el('button', {
            className: 'gh-totp-eye',
            type: 'button',
            text: '显示',
            onClick: () => {
                const isPwd = secretInput.type === 'password';
                secretInput.type = isPwd ? 'text' : 'password';
                eyeBtn.textContent = isPwd ? '隐藏' : '显示';
            },
        });

        const serviceInput = el('input', {
            className: 'gh-totp-input',
            type: 'text',
            value: cfg.serviceId,
            placeholder: 'EmailJS Service ID',
        });

        const templateInput = el('input', {
            className: 'gh-totp-input',
            type: 'text',
            value: cfg.templateId,
            placeholder: 'EmailJS Template ID',
        });

        const publicKeyInput = el('input', {
            className: 'gh-totp-input',
            type: 'text',
            value: cfg.publicKey,
            placeholder: 'Account → General 中的 Public Key',
        });

        const autoSendCheck = el('input', {
            type: 'checkbox',
            checked: !!cfg.autoSend,
        });

        const statusBox = el('div', { className: 'gh-totp-status' });
        function setStatus(text, type) {
            statusBox.className = `gh-totp-status ${type}`;
            statusBox.textContent = text;
        }

        function collectCfg() {
            return {
                secret: secretInput.value.trim(),
                serviceId: serviceInput.value.trim(),
                templateId: templateInput.value.trim(),
                publicKey: publicKeyInput.value.trim(),
                autoSend: autoSendCheck.checked,
            };
        }

        const saveBtn = el('button', {
            className: 'gh-totp-btn gh-totp-btn-primary',
            type: 'button',
            text: '保存配置',
            onClick: () => {
                saveCfg(collectCfg());
                setStatus('✅ 配置已保存到油猴本地存储。', 'ok');
            },
        });

        const testBtn = el('button', {
            className: 'gh-totp-btn gh-totp-btn-secondary',
            type: 'button',
            text: '保存并发送测试',
            onClick: async () => {
                const newCfg = collectCfg();
                saveCfg(newCfg);
                testBtn.disabled = true;
                saveBtn.disabled = true;
                setStatus('⏳ 正在计算验证码并调用 EmailJS 发信...', 'info');
                try {
                    const info = await sendCodeEmail(newCfg);
                    setStatus(`✅ 发送成功！请查收 QQ 邮箱/微信推送（当前码有效至 ${info.expireNow}）。`, 'ok');
                } catch (err) {
                    setStatus(`❌ 发送失败：${err.message}`, 'err');
                } finally {
                    testBtn.disabled = false;
                    saveBtn.disabled = false;
                }
            },
        });

        const closeModal = () => overlay.remove();

        const card = el(
            'div',
            { id: 'gh-totp-card', onClick: (e) => e.stopPropagation() },
            el(
                'div',
                { className: 'gh-totp-header' },
                el('h3', { className: 'gh-totp-title', text: 'GitHub 2FA 邮箱发信配置' }),
                el('button', { className: 'gh-totp-close', type: 'button', text: '×', onClick: closeModal })
            ),
            el(
                'div',
                { className: 'gh-totp-field' },
                el('label', { className: 'gh-totp-label', text: 'GitHub Setup Key（TOTP 密钥）' }),
                el('div', { className: 'gh-totp-input-row' }, secretInput, eyeBtn),
                el('div', { className: 'gh-totp-hint', text: '仅保存在本地浏览器，不会上传到任何服务器。' })
            ),
            el(
                'div',
                { className: 'gh-totp-field' },
                el('label', { className: 'gh-totp-label', text: 'EmailJS Service ID' }),
                serviceInput
            ),
            el(
                'div',
                { className: 'gh-totp-field' },
                el('label', { className: 'gh-totp-label', text: 'EmailJS Template ID' }),
                templateInput
            ),
            el(
                'div',
                { className: 'gh-totp-field' },
                el('label', { className: 'gh-totp-label', text: 'EmailJS Public Key' }),
                publicKeyInput
            ),
            el(
                'div',
                { className: 'gh-totp-field' },
                el('label', { className: 'gh-totp-check-row' }, autoSendCheck, '进入 GitHub 2FA 验证页时自动发送验证码')
            ),
            statusBox,
            el('div', { className: 'gh-totp-actions' }, saveBtn, testBtn)
        );

        const overlay = el('div', { id: 'gh-totp-overlay', onClick: closeModal }, card);
        document.body.appendChild(overlay);
    }

    // ========== 手动触发发信 ==========
    async function triggerManualSend() {
        const cfg = loadCfg();
        if (!cfg.secret || !cfg.serviceId || !cfg.templateId || !cfg.publicKey) {
            showToast('参数未配置完整，已打开配置面板', 'info');
            openSettingsModal();
            return;
        }
        showToast('正在发送验证码到邮箱...', 'info');
        try {
            const info = await sendCodeEmail(cfg);
            showToast(`✅ 验证码已发送（有效至 ${info.expireNow}）`, 'ok');
        } catch (err) {
            showToast(`❌ 发送失败：${err.message}`, 'err');
        }
    }

    // ========== GitHub 2FA 验证页自动检测与快捷按钮 ==========
    function is2FAVerifyPage() {
        // 排除 2FA 首次绑定设置页，避免反复自动发信
        if (location.pathname.includes('/settings/two_factor_authentication')) {
            return false;
        }
        return Boolean(
            document.querySelector('#app_totp, input[name="app_otp"]') ||
            location.pathname.startsWith('/sessions/two-factor/app')
        );
    }

    function ensureFloatingBar(show) {
        const existing = document.getElementById('gh-totp-fab');
        if (!show) {
            if (existing) existing.remove();
            return;
        }
        if (existing) return;

        const bar = el(
            'div',
            { id: 'gh-totp-fab' },
            el('button', { type: 'button', text: '📨 发送验证码', onClick: triggerManualSend }),
            el('button', { type: 'button', text: '⚙️', title: '打开配置面板', onClick: openSettingsModal })
        );
        document.body.appendChild(bar);
    }

    function checkAndAutoSend() {
        const on2FA = is2FAVerifyPage();
        ensureFloatingBar(on2FA);
        if (!on2FA) return;

        const cfg = loadCfg();
        if (!cfg.autoSend) return;
        if (!cfg.secret || !cfg.serviceId || !cfg.templateId || !cfg.publicKey) return;

        // 25 秒防抖，防止页面局部刷新重复发信
        const now = Date.now();
        if (now - lastAutoSendTime < 25000) return;
        lastAutoSendTime = now;

        triggerManualSend();
    }

    // ========== 注册菜单与页面监听 ==========
    GM_registerMenuCommand('⚙️ 配置面板（填写密钥与参数）', openSettingsModal);
    GM_registerMenuCommand('📨 立即发送一次验证码', triggerManualSend);

    checkAndAutoSend();
    document.addEventListener('turbo:load', checkAndAutoSend);
    window.addEventListener('popstate', checkAndAutoSend);

    let observerTimer = null;
    const observer = new MutationObserver(() => {
        clearTimeout(observerTimer);
        observerTimer = setTimeout(checkAndAutoSend, 400);
    });
    observer.observe(document.body, { childList: true, subtree: true });
})();
