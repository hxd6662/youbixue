/**
 * 优必学 Bootstrap 版 - 应用逻辑
 * 结构：Utils / Auth / Router / Pages / App
 */
(function () {
    'use strict';

    if (!window.API) {
        console.error('[优必学] api.js 未加载，应用无法启动');
        return;
    }

    const { authAPI, learningAPI, questionsAPI, assistantAPI, animationAPI, aiTeachersAPI, ocrAPI, uploadsAPI, resourcesAPI, healthAPI } = window.API;
    const SESSION_KEY = 'assistantSessionId';
    let lastPhotoResult = null;
    const TOKEN_KEY = 'authToken';
    const USER_KEY = 'learnai_user';

    /* 图表颜色跟随主题 */
    function syncChartDefaults(mode) {
        if (!window.Chart) return;
        const dark = mode === 'dark';
        Chart.defaults.color = dark ? '#8e8e93' : '#6e6e73';
        Chart.defaults.borderColor = dark ? 'rgba(255, 255, 255, .08)' : 'rgba(0, 0, 0, .08)';
        Chart.defaults.font.family = "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    }

    syncChartDefaults(document.documentElement.getAttribute('data-bs-theme') || 'light');

    const THEME_CSS = '/bootstrap/css/theme-dark.css?v=20261215a';

    const Theme = {
        current() {
            return document.documentElement.getAttribute('data-bs-theme') === 'dark' ? 'dark' : 'light';
        },
        updateIcon(mode) {
            const icon = document.querySelector('#themeToggle i');
            if (!icon) return;
            icon.className = mode === 'dark' ? 'bi bi-sun' : 'bi bi-moon-stars';
            const button = document.getElementById('themeToggle');
            if (button) button.title = mode === 'dark' ? '切换到浅色' : '切换到深色';
        },
        apply(mode, options) {
            document.documentElement.setAttribute('data-bs-theme', mode);
            let link = document.getElementById('themeDark');
            if (mode === 'dark') {
                if (!link) {
                    link = document.createElement('link');
                    link.id = 'themeDark';
                    link.rel = 'stylesheet';
                    link.href = THEME_CSS;
                    document.head.appendChild(link);
                } else {
                    link.disabled = false;
                }
            } else if (link) {
                link.disabled = true;
            }
            try { localStorage.setItem('theme', mode); } catch (e) { /* 忽略 */ }
            this.updateIcon(mode);
            syncChartDefaults(mode);
            window.dispatchEvent(new CustomEvent('theme:change', { detail: { mode: mode } }));

            if (!options || options.rerender !== false) {
                const appEl = document.getElementById('appView');
                if (appEl && !appEl.classList.contains('d-none')) {
                    Router.handle();
                }
            }
        },
        toggle() {
            this.apply(this.current() === 'light' ? 'dark' : 'light');
        }
    };

    /* ================================================================
     * Utils
     * ================================================================ */
    const Utils = {
        escapeHtml(value) {
            if (value === null || value === undefined) return '';
            return String(value)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        },

        renderRich(text) {
            if (!text) return '';
            if (typeof marked === 'undefined') {
                return `<div class="pre-wrap">${Utils.escapeHtml(text)}</div>`;
            }
            const html = marked.parse(String(text), { breaks: true, gfm: true });
            return typeof DOMPurify !== 'undefined' ? DOMPurify.sanitize(html) : html;
        },

        renderMath(element) {
            if (!element || typeof renderMathInElement === 'undefined') return;
            try {
                renderMathInElement(element, {
                    delimiters: [
                        { left: '$$', right: '$$', display: true },
                        { left: '\\[', right: '\\]', display: true },
                        { left: '$', right: '$', display: false },
                        { left: '\\(', right: '\\)', display: false }
                    ],
                    throwOnError: false
                });
            } catch (e) {
                /* 公式渲染失败不影响正文 */
            }
        },

        number(value, fallback) {
            const n = Number(value);
            return Number.isFinite(n) ? n : (fallback === undefined ? 0 : fallback);
        },

        formatDateTime(value) {
            if (!value) return '—';
            // 后端时间统一按 UTC 朴素字符串返回，补 Z 才能正确转成本地时间
            let raw = String(value);
            if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(raw)) {
                raw = raw.replace(' ', 'T') + 'Z';
            }
            const date = new Date(raw);
            if (isNaN(date.getTime())) return String(value);
            const pad = n => String(n).padStart(2, '0');
            return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
                `${pad(date.getHours())}:${pad(date.getMinutes())}`;
        },

        extractQuestionText(data, { allowAnalysisPreview = true } = {}) {
            if (!data) return '';
            if (data.ocr_text && String(data.ocr_text).trim()) {
                return String(data.ocr_text).trim();
            }
            const analysis = data.ai_analysis || '';
            const match = analysis.match(/##\s*题目重述[\s\S]*?\n([\s\S]*?)(?=\n##|$)/);
            if (match && match[1].trim()) {
                return match[1].trim();
            }
            return allowAnalysisPreview ? analysis.slice(0, 300).trim() : '';
        },

        loading(text) {
            return `<div class="d-flex justify-content-center align-items-center py-5 text-secondary">
                <div class="spinner-border spinner-border-sm me-2" role="status"></div>
                ${Utils.escapeHtml(text || '加载中...')}
            </div>`;
        },

        empty(icon, text) {
            return `<div class="empty-state">
                <div class="empty-icon"><i class="bi bi-${icon}"></i></div>
                <p>${Utils.escapeHtml(text)}</p>
            </div>`;
        },

        errorBlock(message) {
            return `<div class="alert alert-danger d-flex align-items-start gap-2 mb-0" role="alert">
                <i class="bi bi-exclamation-triangle-fill mt-1"></i>
                <div>${Utils.escapeHtml(message || '操作失败，请稍后重试')}</div>
            </div>`;
        },

        toast(message, type) {
            const container = document.getElementById('toastContainer');
            if (!container) return;
            const map = {
                success: { icon: 'check-circle-fill', color: 'success' },
                danger: { icon: 'exclamation-octagon-fill', color: 'danger' },
                warning: { icon: 'exclamation-triangle-fill', color: 'warning' },
                info: { icon: 'info-circle-fill', color: 'info' },
                primary: { icon: 'info-circle-fill', color: 'primary' }
            };
            const conf = map[type] || map.primary;

            const el = document.createElement('div');
            el.className = 'toast border-0 shadow';
            el.setAttribute('role', 'alert');
            el.setAttribute('aria-live', 'assertive');
            el.setAttribute('aria-atomic', 'true');

            const flex = document.createElement('div');
            flex.className = 'd-flex align-items-center';
            const body = document.createElement('div');
            body.className = 'toast-body d-flex align-items-center gap-2';
            const icon = document.createElement('i');
            icon.className = `bi bi-${conf.icon} text-${conf.color} fs-5`;
            const text = document.createElement('span');
            text.textContent = message;
            body.append(icon, text);

            const close = document.createElement('button');
            close.type = 'button';
            close.className = 'btn-close me-2';
            close.setAttribute('data-bs-dismiss', 'toast');
            close.setAttribute('aria-label', '关闭');

            flex.append(body, close);
            el.append(flex);
            container.append(el);
            el.addEventListener('hidden.bs.toast', () => el.remove());
            new bootstrap.Toast(el, { delay: 3200 }).show();
        },

        showModal(options) {
            const opts = options || {};
            const modalEl = document.getElementById('appModal');
            const bodyEl = modalEl.querySelector('#appModalBody');
            const footerEl = modalEl.querySelector('#appModalFooter');
            const dialogEl = modalEl.querySelector('.modal-dialog');

            modalEl.querySelector('#appModalTitle').textContent = opts.title || '提示';
            bodyEl.innerHTML = opts.body || '';
            footerEl.innerHTML = opts.footer !== undefined
                ? opts.footer
                : '<button type="button" class="btn btn-secondary" data-bs-dismiss="modal">关闭</button>';
            dialogEl.className = 'modal-dialog modal-dialog-centered modal-dialog-scrollable ' + (opts.size || 'modal-lg');

            const modal = bootstrap.Modal.getOrCreateInstance(modalEl);
            modal.show();
            return modal;
        },

        hideModal() {
            const modalEl = document.getElementById('appModal');
            if (!modalEl) return;
            bootstrap.Modal.getOrCreateInstance(modalEl).hide();
        }
    };

    /* ================================================================
     * 通用小工具
     * ================================================================ */
    const ERROR_MESSAGES = {
        'Username already registered': '该用户名已被注册',
        'Email already registered': '该邮箱已被注册',
        'Incorrect username or password': '用户名或密码错误',
        'Could not validate credentials': '登录状态已失效，请重新登录'
    };

    function friendlyError(message) {
        if (!message) return '操作失败，请稍后重试';
        return ERROR_MESSAGES[message] || message;
    }

    function setButtonLoading(button, isLoading) {
        if (!button) return;
        button.disabled = isLoading;
        const spinner = button.querySelector('[data-loading]');
        if (spinner) spinner.classList.toggle('d-none', !isLoading);
    }

    function pick() {
        for (let i = 0; i < arguments.length; i++) {
            const value = arguments[i];
            if (value !== undefined && value !== null) return value;
        }
        return 0;
    }

    function readLearningStats(response) {
        const wrap = (response && response.data) || {};
        const root = response || {};
        return {
            totalStudyMinutes: pick(wrap.totalStudyMinutes, root.totalStudyMinutes, root.study_time),
            totalQuestions: pick(wrap.totalQuestions, root.totalQuestions, root.completed_questions),
            consecutiveDays: pick(wrap.consecutiveDays, root.consecutiveDays, root.streak_days),
            accuracy: pick(wrap.accuracy, root.accuracy)
        };
    }

    function pageHeader(title, subtitle, actionsHtml, eyebrow) {
        return `<div class="page-head d-flex flex-wrap align-items-center justify-content-between gap-2 mb-4">
            <div>
                ${eyebrow ? `<p class="page-eyebrow">${Utils.escapeHtml(eyebrow)}</p>` : ''}
                <h1 class="h3 fw-bold mb-1">${Utils.escapeHtml(title)}</h1>
                ${subtitle ? `<p class="mb-0">${Utils.escapeHtml(subtitle)}</p>` : ''}
            </div>
            ${actionsHtml ? `<div class="d-flex gap-2">${actionsHtml}</div>` : ''}
        </div>`;
    }

    function statCard(options) {
        const suffix = options.suffix
            ? `<span class="fs-6 fw-normal text-secondary ms-1">${Utils.escapeHtml(options.suffix)}</span>`
            : '';
        return `<div class="col-6 col-xl-3">
            <div class="card border-0 shadow-sm h-100 stat-card">
                <div class="card-body d-flex align-items-center gap-3">
                    <div class="stat-icon bg-${options.color}-subtle text-${options.color}">
                        <i class="bi bi-${options.icon}"></i>
                    </div>
                    <div class="min-w-0">
                        <div class="text-secondary small">${Utils.escapeHtml(options.label)}</div>
                        <div class="stat-value">${Utils.escapeHtml(String(options.value))}${suffix}</div>
                    </div>
                </div>
            </div>
        </div>`;
    }

    function learningStatCards(stats) {
        return [
            statCard({ icon: 'clock-history', label: '今日学习时长', value: Utils.number(stats.totalStudyMinutes), suffix: '分钟', color: 'primary' }),
            statCard({ icon: 'check2-square', label: '今日完成题目', value: Utils.number(stats.totalQuestions), suffix: '道', color: 'success' }),
            statCard({ icon: 'fire', label: '连续学习', value: Utils.number(stats.consecutiveDays), suffix: '天', color: 'warning' }),
            statCard({ icon: 'bullseye', label: '今日正确率', value: Utils.number(stats.accuracy), suffix: '%', color: 'info' })
        ].join('');
    }

    /* 首页数据条：大数字 + 细线分隔，不用卡片堆叠 */
    function homeStatGrid(stats) {
        const items = [
            { label: '今日学习时长', value: stats.totalStudyMinutes, unit: '分钟' },
            { label: '今日完成题目', value: stats.totalQuestions, unit: '道' },
            { label: '连续学习', value: stats.consecutiveDays, unit: '天' },
            { label: '今日正确率', value: stats.accuracy, unit: '%' }
        ];

        return `<div class="stats-grid">${items.map((item, index) => `<div class="stat-cell" style="--i:${index}">
            <div class="stat-figure">${Utils.escapeHtml(String(Utils.number(item.value)))}<span class="stat-unit">${item.unit}</span></div>
            <div class="stat-label">${item.label}</div>
        </div>`).join('')}</div>`;
    }

    const DIFFICULTY_MAP = {
        easy: { label: '简单', cls: 'success' },
        medium: { label: '中等', cls: 'warning' },
        hard: { label: '困难', cls: 'danger' }
    };

    function difficultyBadge(level) {
        const conf = DIFFICULTY_MAP[level] || { label: level || '未知', cls: 'secondary' };
        return `<span class="badge text-bg-${conf.cls}">${Utils.escapeHtml(conf.label)}</span>`;
    }

    function masteryBadge(level, label) {
        const colors = ['danger', 'warning', 'info', 'primary', 'success'];
        const idx = Utils.number(level);
        const cls = colors[idx] || 'secondary';
        return `<span class="badge text-bg-${cls}">${Utils.escapeHtml(label || `等级 ${idx}`)}</span>`;
    }

    /* ================================================================
     * Auth
     * ================================================================ */
    const Auth = {
        getToken() {
            return localStorage.getItem(TOKEN_KEY);
        },
        setToken(token) {
            if (token) localStorage.setItem(TOKEN_KEY, token);
            else localStorage.removeItem(TOKEN_KEY);
        },
        getUser() {
            try {
                const raw = localStorage.getItem(USER_KEY);
                return raw ? JSON.parse(raw) : null;
            } catch (e) {
                return null;
            }
        },
        setUser(user) {
            if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
        },
        clear() {
            lastPhotoResult = null;
            localStorage.removeItem(TOKEN_KEY);
            localStorage.removeItem(USER_KEY);
        },
        isLoggedIn() {
            return Boolean(this.getToken());
        },
        async login(username, password) {
            const result = await authAPI.login(username, password);
            this.setToken(result && result.access_token);
            const profile = await authAPI.getProfile();
            this.setUser(profile);
            return profile;
        },
        async register(data) {
            await authAPI.register(data);
            return this.login(data.username, data.password);
        },
        async validate() {
            const profile = await authAPI.getProfile();
            this.setUser(profile);
            return profile;
        },
        logout() {
            this.clear();
            Router.cleanup();
            localStorage.removeItem(SESSION_KEY);
            if (location.hash) {
                history.replaceState(null, '', location.pathname + location.search);
            }
            App.showAuth();
            Utils.toast('已退出登录', 'success');
        }
    };

    /* ================================================================
     * Router
     * ================================================================ */
    const ROUTES = {
        home: { title: '首页' },
        learning: { title: '学习统计' },
        'learning/daily': { title: '每日学习明细', alias: 'learning', anchor: 'dailyDetailCard' },
        'learning/goals': { title: '学习目标', alias: 'learning', anchor: 'learningGoalsCard' },
        'learning/report': { title: '学习周报' },
        health: { title: '坐姿检测' },
        'health/history': { title: '坐姿记录' },
        'photo-search': { title: '拍照搜题' },
        questions: { title: '错题本' },
        'questions/today': { title: '今日复习', alias: 'questionsToday' },
        'questions/new': { title: '手动录题' },
        assistant: { title: 'AI 助手' },
        teachers: { title: 'AI 教师' },
        animation: { title: '知识动画' },
        resources: { title: '学习资源' },
        profile: { title: '个人资料' },
        'profile/files': { title: '我的上传' }
    };

    const Router = {
        cleanupFns: [],
        renderToken: 0,

        addCleanup(fn) {
            if (typeof fn === 'function') this.cleanupFns.push(fn);
        },

        cleanup() {
            const fns = this.cleanupFns;
            this.cleanupFns = [];
            fns.forEach(fn => {
                try {
                    fn();
                } catch (e) {
                    console.error('[优必学] 页面清理失败', e);
                }
            });
        },

        current() {
            const raw = (location.hash || '').replace(/^#\/?/, '');
            if (Object.prototype.hasOwnProperty.call(ROUTES, raw)) return raw;
            if (/^(resource|questions\/detail)\/\d+$/.test(raw)) return raw;
            return 'home';
        },

        async handle() {
            if (!Auth.isLoggedIn()) {
                App.showAuth();
                return;
            }

            const route = this.current();
            let meta = ROUTES[route];
            let pageKey = meta ? (meta.alias || route) : '';
            let pageParam = null;

            if (route.startsWith('questions/detail/')) {
                meta = { title: '错题详情' };
                pageKey = 'questionDetail';
                pageParam = { id: Number(route.split('/')[2]) };
            } else if (!meta) {
                meta = { title: '资源详情' };
                pageKey = 'resource-detail';
                pageParam = Number(route.split('/')[1]);
            }

            if (pageKey === 'learning' && this.scrollLearning) {
                this.scrollLearning(route);
                return;
            }

            const token = ++this.renderToken;

            this.cleanup();
            App.showApp();
            App.setActiveNav(route);
            App.setPageTitle(meta.title);

            const container = document.getElementById('pageContainer');
            container.innerHTML = Utils.loading('页面加载中...');

            try {
                await Pages[pageKey].render(container, pageParam);
            } catch (err) {
                if (err && err.name === 'AbortError') return;
                if (token !== this.renderToken) return;
                container.innerHTML = `<div class="container-fluid px-0">${Utils.errorBlock(err.message)}</div>`;
            }

            if (token !== this.renderToken) return;
            if (pageKey === 'learning' && container.querySelector('#learningGoalsCard')) {
                this.trackLearning(container, this.current());
                return;
            }
            window.scrollTo({ top: 0, behavior: 'auto' });

        },

        trackLearning(container, initialRoute) {
            const daily = container.querySelector('#dailyDetailCard');
            const goals = container.querySelector('#learningGoalsCard');
            const navbar = document.getElementById('appNavbar');
            let current;
            function highlight(route) {
                if (route === current) return;
                current = route;
                App.setActiveNav(route);
                App.setPageTitle(ROUTES[route].title);
                if (location.hash !== '#' + route) history.replaceState(history.state, '', '#' + route);
            }

            // 在高屏幕上给明细和目标各留一个可到达的滚动位置。
            function positions() {
                const offset = navbar.offsetHeight + 16;
                const bottom = Math.max(0, document.documentElement.scrollHeight - innerHeight);
                const goalsTop = Math.min(bottom, scrollY + goals.getBoundingClientRect().top - offset);
                const dailyTop = Math.min(goalsTop * 0.85, scrollY + daily.getBoundingClientRect().top - offset);
                return { dailyTop, goalsTop };
            }

            function sync() {
                const { dailyTop, goalsTop } = positions();
                if (scrollY <= 1) highlight('learning');
                else if (scrollY >= goalsTop - 1) highlight('learning/goals');
                else if (scrollY >= dailyTop - 1) highlight('learning/daily');
                else highlight('learning');
            }

            this.scrollLearning = route => {
                const { dailyTop, goalsTop } = positions();
                const targets = { learning: 0, 'learning/daily': dailyTop, 'learning/goals': goalsTop };
                window.scrollTo({ top: targets[route], behavior: 'instant' });
                highlight(route);
            };
            this.scrollLearning(initialRoute);
            window.addEventListener('scroll', sync, { passive: true });
            window.addEventListener('resize', sync);
            this.addCleanup(() => {
                window.removeEventListener('scroll', sync);
                window.removeEventListener('resize', sync);
                this.scrollLearning = null;
            });
        },

        start() {
            window.addEventListener('hashchange', () => Router.handle());
        }
    };

    /* ================================================================
     * Pages
     * ================================================================ */
    // Shared image input for subject teachers and photo search.
    function bindQuestionImage(host, accept, blocked = () => false, cameraLabel = '拍照') {
        host.innerHTML = `
            <div class="d-flex gap-2 flex-wrap">
                <button type="button" class="btn btn-primary btn-sm" data-camera><i class="bi bi-camera me-1"></i>${cameraLabel}</button>
                <button type="button" class="btn btn-outline-primary btn-sm" data-upload><i class="bi bi-image me-1"></i>上传图片</button>
                <input type="file" accept="image/*" hidden>
                <input type="file" accept="image/*" capture="environment" hidden>
            </div>
            <div hidden class="chat-camera mt-2">
                <video muted autoplay playsinline class="w-100 rounded" style="max-height:30vh"></video>
                <button type="button" class="btn btn-sm btn-primary" data-shot>拍下并识别</button>
                <button type="button" class="btn btn-sm btn-outline-secondary" data-close>取消</button>
            </div>
            <div class="small text-secondary mt-1" role="status"></div>`;
        const [camera, upload, shot, cancel] = host.querySelectorAll('button');
        const [file, native] = host.querySelectorAll('input');
        const status = host.querySelector('[role=status]');
        const video = host.querySelector('video');
        let version = 0;
        let busy = false;
        function reset() {
            version++;
            video.srcObject?.getTracks().forEach(t => t.stop());
            video.srcObject = null;
            video.parentElement.hidden = true;
            status.textContent = '';
            busy = camera.disabled = upload.disabled = false;
        }
        Router.addCleanup(reset);
        async function search(image) {
            if (!image || busy || blocked()) return;
            reset();
            const token = version;
            busy = camera.disabled = upload.disabled = true;
            status.textContent = '正在识别题目并生成解析…';
            try {
                if (!/^image\/(jpeg|png|webp|gif)$/.test(image.type) || image.size > 8388608)
                    throw Error('请选择 8 MB 以内的 JPG、PNG、WebP 或 GIF 图片。');
                const res = await ocrAPI.photoSearch(image);
                if (version !== token) return;
                if (!res.success) throw Error(res.error || '识别失败，请重试');
                const text = Utils.extractQuestionText(res.data || {}, {allowAnalysisPreview:false});
                if (!text || res.data.ai_analysis?.includes('未识别到题目')) throw Error('未识别到题目，请重新拍摄或手动输入。');
                status.textContent = accept(res.data, text) || '';
            } catch (err) {
                if (version === token) status.textContent = err.message || '识别失败，请重试';
            } finally {
                if (version === token) busy = camera.disabled = upload.disabled = false;
            }
        }
        for (const picker of [file, native]) picker.onchange = () => {
            search(picker.files[0]);
            picker.value = '';
        };
        upload.onclick = () => { if (!blocked()) file.click(); };
        cancel.onclick = reset;
        camera.onclick = async () => {
            if (blocked()) return;
            if (!navigator.mediaDevices?.getUserMedia || /Android|iPhone|iPad/i.test(navigator.userAgent)) {
                native.click();
                return;
            }
            const token = ++version;
            camera.disabled = upload.disabled = shot.disabled = true;
            video.parentElement.hidden = false;
            status.textContent = '请允许使用相机';
            try {
                const stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment',width:{ideal:1920}}});
                if (version !== token) return stream.getTracks().forEach(t => t.stop());
                video.srcObject = stream;
                await video.play();
                if (version !== token) return;
                shot.disabled = false;
                status.textContent = '';
            } catch {
                if (version !== token) return;
                reset();
                status.textContent = '无法打开相机，请检查权限或上传图片。';
            }
        };
        shot.onclick = () => {
            const token = version;
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            canvas.getContext('2d').drawImage(video, 0, 0);
            canvas.toBlob(blob => {
                if (version !== token) return;
                reset();
                if (blob) search(new File([blob], 'question.jpg', {type:'image/jpeg'}));
                else status.textContent = '拍照失败，请重试';
            }, 'image/jpeg', 0.92);
        };
        return {search, reset, pending: () => busy || !video.parentElement.hidden};
    }

    const Pages = {
        /* ------------------------------ 首页 ------------------------------ */
        home: {
            async render(container) {
                const user = Auth.getUser() || {};
                const name = user.nickname || user.username || '同学';

                const entry = (href, icon, title, desc, index) => `<a href="${href}" class="entry-item" style="--i:${index}">
                    <span class="entry-icon"><i class="bi bi-${icon}"></i></span>
                    <span class="entry-text">
                        <span class="entry-title">${title}</span>
                        <span class="entry-desc">${desc}</span>
                    </span>
                    <i class="bi bi-chevron-right entry-chevron"></i>
                </a>`;

                container.innerHTML = `<div class="page-home">
                    <section class="hero hero-split">
                        <div class="hero-copy">
                            <p class="hero-eyebrow"><i class="bi bi-stars"></i>今日学习</p>
                            <h1 class="hero-title">你好，${Utils.escapeHtml(name)}</h1>
                            <p class="hero-sub">保持专注，每天进步一点点。今天想从哪一科开始？</p>
                            <div class="hero-actions">
                                <a href="#assistant" class="btn-apple-primary">开始提问<i class="bi bi-arrow-right"></i></a>
                                <a href="#learning" class="hero-link">查看学习统计<i class="bi bi-chevron-right"></i></a>
                            </div>
                        </div>
                        <aside class="hero-panel" aria-labelledby="homeStatsTitle">
                            <div class="hero-panel-head">
                                <span class="hero-panel-title" id="homeStatsTitle"><i class="bi bi-activity text-primary"></i>今日概览</span>
                                <a href="#learning" class="hero-link small">详情<i class="bi bi-chevron-right"></i></a>
                            </div>
                            <div id="homeStats">${Utils.loading('正在加载学习数据...')}</div>
                            <p class="hero-panel-note"><i class="bi bi-shield-check me-1"></i>数据来自你的真实学习记录</p>
                        </aside>
                    </section>

                    <section class="entry-grid" aria-label="快捷入口">
                        ${entry('#assistant', 'chat-dots', 'AI 助手', '答疑与学习陪伴', 0)}
                        ${entry('#photo-search', 'camera', '拍照搜题', '拍下题目获得解析', 1)}
                        ${entry('#questions', 'journal-x', '错题本', '复习巩固错题', 2)}
                        ${entry('#health', 'heart-pulse', '坐姿检测', '保护视力与脊柱', 3)}
                    </section>

                    <section class="home-section" aria-labelledby="homePathTitle">
                        <div class="section-head">
                            <div>
                                <p class="section-eyebrow">学习路径</p>
                                <h2 class="section-heading" id="homePathTitle">提问、精讲、复习，形成闭环</h2>
                                <p class="section-desc">把一道不会的题，变成真正掌握的知识。</p>
                            </div>
                            <a href="#resources" class="hero-link">浏览学习资源<i class="bi bi-chevron-right"></i></a>
                        </div>
                        <div class="path-grid">
                            <a href="#photo-search" class="path-step" data-step="01">
                                <span class="path-icon"><i class="bi bi-camera"></i></span>
                                <h3>拍照搜题</h3>
                                <p>拍下题目，视觉模型识别并给出分步解析。</p>
                                <span class="path-link">开始拍照<i class="bi bi-arrow-right"></i></span>
                            </a>
                            <a href="#teachers" class="path-step" data-step="02">
                                <span class="path-icon"><i class="bi bi-person-video3"></i></span>
                                <h3>AI 教师精讲</h3>
                                <p>选择九大学科教师，把不会的知识点讲透。</p>
                                <span class="path-link">选择教师<i class="bi bi-arrow-right"></i></span>
                            </a>
                            <a href="#questions" class="path-step" data-step="03">
                                <span class="path-icon"><i class="bi bi-arrow-repeat"></i></span>
                                <h3>错题复习</h3>
                                <p>自动生成复习计划，按遗忘曲线巩固记忆。</p>
                                <span class="path-link">去复习<i class="bi bi-arrow-right"></i></span>
                            </a>
                        </div>
                    </section>

                    <a href="#animation" class="feature-strip">
                        <span class="feature-strip-icon"><i class="bi bi-film"></i></span>
                        <span class="feature-strip-text">
                            <strong>知识动画</strong>
                            <span>输入一个知识点，AI 生成一段会动的讲解视频</span>
                        </span>
                        <span class="feature-strip-cta">去看看<i class="bi bi-arrow-right"></i></span>
                    </a>
                </div>`;

                const statsEl = container.querySelector('#homeStats');
                try {
                    const response = await learningAPI.getStats();
                    statsEl.innerHTML = homeStatGrid(readLearningStats(response));
                    const grid = statsEl.querySelector('.stats-grid');
                    if (grid) grid.classList.add('is-ready');
                } catch (err) {
                    statsEl.innerHTML = Utils.errorBlock(err.message);
                }
            }
        },

        /* ------------------------------ 学习统计 ------------------------------ */
        learning: {
            async render(container) {
                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('学习统计', '掌握学习节奏，设定并跟踪你的学习目标', '', '学习中心')}
                    <div class="row g-3 mb-4" id="learningStats">${Utils.loading('正在加载学习数据...')}</div>

                    <div class="row g-4 mb-4">
                        <div class="col-lg-8">
                            <div class="card border-0 shadow-sm h-100">
                                <div class="card-header bg-white fw-semibold py-3 d-flex justify-content-between align-items-center">
                                    <span><i class="bi bi-bar-chart-line me-1 text-primary"></i>近 7 天学习时长</span>
                                    <span class="small text-secondary">柱状为时长 · 折线为做题数</span>
                                </div>
                                <div class="card-body">
                                    <div id="studyChartEmpty" class="empty-state d-none">
                                        <div class="empty-icon"><i class="bi bi-bar-chart-line"></i></div>
                                        <p>最近 7 天还没有学习记录</p>
                                        <button type="button" class="btn btn-primary btn-sm" data-action="focus-stat">
                                            <i class="bi bi-plus-lg me-1"></i>记录今天的学习
                                        </button>
                                    </div>
                                    <canvas id="studyChart" height="110" aria-label="近 7 天学习时长柱状图"></canvas>
                                </div>
                            </div>
                        </div>

                        <div class="col-lg-4">
                            <div class="card border-0 shadow-sm h-100">
                                <div class="card-header bg-white fw-semibold py-3">
                                    <i class="bi bi-pie-chart me-1 text-primary"></i>本周概览
                                </div>
                                <div class="card-body d-flex flex-column">
                                    <div class="d-flex align-items-center gap-3 mb-2">
                                        <div class="chart-ring">
                                            <canvas id="accuracyChart" aria-label="平均正确率环形图"></canvas>
                                            <div class="chart-ring-center">
                                                <span id="accuracyValue">0%</span>
                                                <small>正确率</small>
                                            </div>
                                        </div>
                                        <div class="small text-secondary">
                                            <div class="mb-1">学习时长 <strong class="text-body" id="weekMinutes">0</strong> 分钟</div>
                                            <div class="mb-1">完成题目 <strong class="text-body" id="weekQuestions">0</strong> 道</div>
                                            <div>连续学习 <strong class="text-body" id="weekStreak">0</strong> 天</div>
                                        </div>
                                    </div>

                                    <hr class="my-2">

                                    <div class="fw-semibold small mb-2">记录今天的学习</div>
                                    <form id="statForm" class="row g-2">
                                        <div class="col-4">
                                            <input class="form-control form-control-sm" type="number" id="statMinutes"
                                                   min="0" max="600" placeholder="分钟" required>
                                        </div>
                                        <div class="col-4">
                                            <input class="form-control form-control-sm" type="number" id="statAttempted"
                                                   min="0" max="500" placeholder="做题">
                                        </div>
                                        <div class="col-4">
                                            <input class="form-control form-control-sm" type="number" id="statCorrect"
                                                   min="0" max="500" placeholder="答对">
                                        </div>
                                        <div class="col-12">
                                            <button class="btn btn-primary btn-sm w-100" type="submit" id="statSubmit">
                                                <span class="spinner-border spinner-border-sm me-1 d-none" data-loading></span>记录
                                            </button>
                                        </div>
                                    </form>
                                    <div id="statError" class="alert alert-danger py-1 small d-none mt-2 mb-0" role="alert"></div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="card border-0 shadow-sm mb-4" id="dailyDetailCard">
                        <div class="card-header bg-white fw-semibold py-3 d-flex justify-content-between align-items-center">
                            <span><i class="bi bi-calendar3 me-1 text-primary"></i>每日学习明细</span>
                            <span class="small text-secondary">近 7 天</span>
                        </div>
                        <div class="card-body p-0">
                            <div class="table-responsive">
                                <table class="table table-sm align-middle mb-0">
                                    <thead>
                                        <tr>
                                            <th class="ps-4">日期</th>
                                            <th>学习时长</th>
                                            <th class="pe-4">完成题目</th>
                                        </tr>
                                    </thead>
                                    <tbody id="dailyDetailBody">
                                        <tr><td colspan="3" class="text-secondary ps-4">正在加载…</td></tr>
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </div>

                    <div class="row g-4" id="learningGoalsCard">
                        <div class="col-lg-5">
                            <div class="card border-0 shadow-sm h-100">
                                <div class="card-header bg-white fw-semibold py-3">
                                    <i class="bi bi-plus-circle me-1 text-primary"></i>新建学习目标
                                </div>
                                <div class="card-body">
                                    <form id="goalForm" novalidate>
                                        <div class="mb-3">
                                            <label class="form-label" for="goalTitle">目标标题 <span class="text-danger">*</span></label>
                                            <input class="form-control" id="goalTitle" maxlength="200"
                                                   placeholder="例如：两周内掌握一元一次方程" required>
                                        </div>
                                        <div class="mb-3">
                                            <label class="form-label" for="goalDescription">目标描述</label>
                                            <textarea class="form-control" id="goalDescription" rows="3"
                                                      placeholder="补充目标细节（可选）"></textarea>
                                        </div>
                                        <div class="mb-3">
                                            <label class="form-label" for="goalDate">目标日期</label>
                                            <input class="form-control" id="goalDate" type="date">
                                        </div>
                                        <div id="goalError" class="alert alert-danger py-2 small d-none" role="alert"></div>
                                        <button class="btn btn-primary w-100" type="submit" id="goalSubmit">
                                            <span class="spinner-border spinner-border-sm me-2 d-none" data-loading></span>添加目标
                                        </button>
                                    </form>
                                </div>
                            </div>
                        </div>

                        <div class="col-lg-7">
                            <div class="card border-0 shadow-sm h-100">
                                <div class="card-header bg-white d-flex justify-content-between align-items-center py-3">
                                    <span class="fw-semibold"><i class="bi bi-bullseye me-1 text-primary"></i>我的学习目标</span>
                                    <span class="badge text-bg-light" id="goalCount">0 个</span>
                                </div>
                                <div class="card-body" id="goalList">${Utils.loading()}</div>
                            </div>
                        </div>
                    </div>

                    <div class="modal fade" id="goalEditModal" tabindex="-1" aria-labelledby="goalEditModalLabel" aria-hidden="true">
                        <div class="modal-dialog modal-dialog-centered">
                            <div class="modal-content">
                                <form id="goalEditForm" novalidate>
                                    <div class="modal-header">
                                        <h5 class="modal-title" id="goalEditModalLabel">编辑学习目标</h5>
                                        <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="关闭"></button>
                                    </div>
                                    <div class="modal-body">
                                        <input type="hidden" id="goalEditId">
                                        <div class="mb-3">
                                            <label class="form-label" for="goalEditTitle">目标标题 <span class="text-danger">*</span></label>
                                            <input class="form-control" id="goalEditTitle" maxlength="200" required>
                                        </div>
                                        <div class="mb-3">
                                            <label class="form-label" for="goalEditDescription">目标说明</label>
                                            <textarea class="form-control" id="goalEditDescription" rows="3" maxlength="2000"></textarea>
                                        </div>
                                        <div class="mb-3">
                                            <label class="form-label" for="goalEditDate">目标日期</label>
                                            <input class="form-control" type="date" id="goalEditDate">
                                        </div>
                                        <div class="mb-3">
                                            <div class="d-flex justify-content-between">
                                                <label class="form-label" for="goalEditProgress">完成进度</label>
                                                <span class="small text-secondary" id="goalEditProgressLabel">0%</span>
                                            </div>
                                            <input class="form-range" type="range" id="goalEditProgress" min="0" max="100" step="5" value="0">
                                        </div>
                                        <div class="form-check">
                                            <input class="form-check-input" type="checkbox" id="goalEditCompleted">
                                            <label class="form-check-label" for="goalEditCompleted">标记为已完成</label>
                                        </div>
                                        <div class="alert alert-danger py-2 small mt-3 d-none" id="goalEditError" role="alert"></div>
                                    </div>
                                    <div class="modal-footer">
                                        <button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">取消</button>
                                        <button type="submit" class="btn btn-primary" id="goalEditSubmit">
                                            <span class="spinner-border spinner-border-sm me-2 d-none" data-loading></span>保存
                                        </button>
                                    </div>
                                </form>
                            </div>
                        </div>
                    </div>
                </div>`;

                const statsEl = container.querySelector('#learningStats');
                const chartCanvas = container.querySelector('#studyChart');
                const accuracyCanvas = container.querySelector('#accuracyChart');
                const accuracyValueEl = container.querySelector('#accuracyValue');
                const weekMinutesEl = container.querySelector('#weekMinutes');
                const weekQuestionsEl = container.querySelector('#weekQuestions');
                const weekStreakEl = container.querySelector('#weekStreak');
                const statForm = container.querySelector('#statForm');
                const statError = container.querySelector('#statError');
                const listEl = container.querySelector('#goalList');
                const countEl = container.querySelector('#goalCount');
                const form = container.querySelector('#goalForm');
                const errorEl = container.querySelector('#goalError');
                const goalModalEl = container.querySelector('#goalEditModal');
                const goalModal = bootstrap.Modal.getOrCreateInstance(goalModalEl);
                const goalEditForm = container.querySelector('#goalEditForm');
                const goalEditId = container.querySelector('#goalEditId');
                const goalEditTitle = container.querySelector('#goalEditTitle');
                const goalEditDescription = container.querySelector('#goalEditDescription');
                const goalEditDate = container.querySelector('#goalEditDate');
                const goalEditProgress = container.querySelector('#goalEditProgress');
                const goalEditProgressLabel = container.querySelector('#goalEditProgressLabel');
                const goalEditCompleted = container.querySelector('#goalEditCompleted');
                const goalEditError = container.querySelector('#goalEditError');
                const goalEditSubmit = container.querySelector('#goalEditSubmit');
                let active = true;
                let studyChart = null;
                let accuracyChart = null;

                Router.addCleanup(() => {
                    active = false;
                    try {
                        goalModal.hide();
                        goalModal.dispose();
                    } catch (e) {
                        /* 页面切换时弹窗可能已销毁 */
                    }
                    if (studyChart) {
                        studyChart.destroy();
                        studyChart = null;
                    }
                    if (accuracyChart) {
                        accuracyChart.destroy();
                        accuracyChart = null;
                    }
                });

                function openGoalEditor(goal) {
                    goalEditId.value = goal.id;
                    goalEditTitle.value = goal.title || '';
                    goalEditDescription.value = goal.description || '';
                    goalEditDate.value = goal.target_date || '';
                    goalEditProgress.value = String(goal.progress || 0);
                    goalEditProgressLabel.textContent = `${goal.progress || 0}%`;
                    goalEditCompleted.checked = !!goal.is_completed;
                    goalEditError.classList.add('d-none');
                    goalModal.show();
                }

                goalEditProgress.addEventListener('input', () => {
                    goalEditProgressLabel.textContent = `${goalEditProgress.value}%`;
                    if (Number(goalEditProgress.value) >= 100) goalEditCompleted.checked = true;
                });

                goalEditCompleted.addEventListener('change', () => {
                    if (goalEditCompleted.checked) {
                        goalEditProgress.value = '100';
                        goalEditProgressLabel.textContent = '100%';
                    }
                });

                goalEditForm.addEventListener('submit', async event => {
                    event.preventDefault();
                    goalEditError.classList.add('d-none');
                    const title = goalEditTitle.value.trim();
                    if (!title) {
                        goalEditError.textContent = '目标标题不能为空';
                        goalEditError.classList.remove('d-none');
                        return;
                    }

                    const progress = Number(goalEditProgress.value);
                    const completed = goalEditCompleted.checked || progress >= 100;
                    setButtonLoading(goalEditSubmit, true);
                    try {
                        await learningAPI.updateGoal(goalEditId.value, {
                            title: title,
                            description: goalEditDescription.value.trim() || null,
                            target_date: goalEditDate.value || null,
                            progress: completed ? 100 : progress,
                            is_completed: completed
                        });
                        goalModal.hide();
                        Utils.toast('学习目标已更新', 'success');
                        await loadGoals();
                    } catch (err) {
                        goalEditError.textContent = friendlyError(err.message);
                        goalEditError.classList.remove('d-none');
                    } finally {
                        setButtonLoading(goalEditSubmit, false);
                    }
                });

                function loadStats() {
                    learningAPI.getStats().then(response => {
                        if (!active) return;
                        const stats = readLearningStats(response);
                        statsEl.innerHTML = learningStatCards(stats);

                        const accuracy = Math.max(0, Math.min(100, Utils.number(stats.accuracy)));
                        accuracyValueEl.textContent = `${accuracy}%`;
                        weekStreakEl.textContent = String(Utils.number(stats.consecutiveDays));

                        if (!accuracyCanvas || typeof Chart === 'undefined') return;
                        if (accuracyChart) accuracyChart.destroy();
                        accuracyChart = new Chart(accuracyCanvas, {
                            type: 'doughnut',
                            data: {
                                labels: ['正确率', '待提升'],
                                datasets: [{
                                    data: [accuracy, 100 - accuracy],
                                    backgroundColor: ['#0a84ff', 'rgba(255,255,255,.12)'],
                                    borderWidth: 0
                                }]
                            },
                            options: {
                                cutout: '74%',
                                responsive: true,
                                plugins: { legend: { display: false }, tooltip: { enabled: false } }
                            }
                        });
                    }).catch(err => {
                        if (!active) return;
                        statsEl.innerHTML = `<div class="col-12">${Utils.errorBlock(err.message)}</div>`;
                    });
                }

                function loadDaily() {
                    return learningAPI.getDailyStats(7).then(response => {
                        if (!active) return;
                        const days = (response && response.data && response.data.days) || [];
                        const labels = days.map(item => item.label);
                        const minutes = days.map(item => item.study_minutes);
                        const questions = days.map(item => item.questions);

                        const totalMinutes = minutes.reduce((sum, value) => sum + value, 0);
                        const totalQuestions = questions.reduce((sum, value) => sum + value, 0);
                        weekMinutesEl.textContent = String(totalMinutes);
                        weekQuestionsEl.textContent = String(totalQuestions);

                        // 近 7 天完全没有记录时展示空状态，避免出现全 0 图表
                        const hasData = totalMinutes > 0 || totalQuestions > 0;
                        const chartEmptyEl = container.querySelector('#studyChartEmpty');
                        if (chartEmptyEl) chartEmptyEl.classList.toggle('d-none', hasData);
                        if (chartCanvas) chartCanvas.classList.toggle('d-none', !hasData);

                        const detailBody = container.querySelector('#dailyDetailBody');
                        if (detailBody) {
                            if (!hasData) {
                                detailBody.innerHTML = `<tr>
                                    <td colspan="3" class="text-center text-secondary py-4">
                                        最近 7 天还没有学习记录，点击「记录今天的学习」开始积累数据
                                    </td>
                                </tr>`;
                            } else {
                                detailBody.innerHTML = days.map(item => `<tr>
                                    <td class="ps-4">${Utils.escapeHtml(item.date)}</td>
                                    <td>${Utils.number(item.study_minutes)} 分钟</td>
                                    <td class="pe-4">${Utils.number(item.questions)} 道</td>
                                </tr>`).join('');
                            }
                        }

                        if (!chartCanvas || typeof Chart === 'undefined') return;
                        if (studyChart) {
                            studyChart.destroy();
                            studyChart = null;
                        }
                        if (!hasData) return;
                        studyChart = new Chart(chartCanvas, {
                            type: 'bar',
                            data: {
                                labels: labels,
                                datasets: [
                                    {
                                        label: '学习时长（分钟）',
                                        data: minutes,
                                        backgroundColor: 'rgba(13,110,253,.75)',
                                        borderRadius: 6,
                                        maxBarThickness: 28
                                    },
                                    {
                                        label: '做题数',
                                        data: questions,
                                        type: 'line',
                                        borderColor: '#20c997',
                                        backgroundColor: '#20c997',
                                        tension: .35,
                                        pointRadius: 3,
                                        yAxisID: 'y1'
                                    }
                                ]
                            },
                            options: {
                                responsive: true,
                                interaction: { mode: 'index', intersect: false },
                                plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 11 } } } },
                                scales: {
                                    y: { beginAtZero: true, title: { display: true, text: '分钟' } },
                                    y1: {
                                        beginAtZero: true,
                                        position: 'right',
                                        grid: { drawOnChartArea: false },
                                        title: { display: true, text: '题数' }
                                    }
                                }
                            }
                        });
                    }).catch(() => {
                        /* 图表加载失败不影响页面其余部分 */
                    });
                }

                const focusStatBtn = container.querySelector('[data-action="focus-stat"]');
                if (focusStatBtn) {
                    focusStatBtn.addEventListener('click', () => {
                        const minutesInput = container.querySelector('#statMinutes');
                        if (!minutesInput) return;
                        minutesInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        minutesInput.focus({ preventScroll: true });
                    });
                }

                loadStats();
                const dailyReady = loadDaily();

                statForm.addEventListener('submit', async event => {
                    event.preventDefault();
                    if (!active) return;

                    const minutes = Number(statForm.querySelector('#statMinutes').value);
                    const attempted = Number(statForm.querySelector('#statAttempted').value || 0);
                    const correct = Number(statForm.querySelector('#statCorrect').value || 0);
                    statError.classList.add('d-none');

                    if (!Number.isFinite(minutes) || minutes <= 0) {
                        statError.textContent = '请输入大于 0 的学习分钟数';
                        statError.classList.remove('d-none');
                        return;
                    }
                    if (attempted < 0 || correct < 0) {
                        statError.textContent = '做题数与答对数不能为负数';
                        statError.classList.remove('d-none');
                        return;
                    }
                    if (correct > attempted) {
                        statError.textContent = '答对数不能大于做题数';
                        statError.classList.remove('d-none');
                        return;
                    }

                    const submitButton = statForm.querySelector('#statSubmit');
                    setButtonLoading(submitButton, true);
                    try {
                        await learningAPI.createStat({
                            study_minutes: minutes,
                            questions_attempted: attempted,
                            questions_correct: correct
                        });
                        statForm.reset();
                        Utils.toast('已记录今天的学习', 'success');
                        loadStats();
                        loadDaily();
                    } catch (err) {
                        statError.textContent = friendlyError(err.message);
                        statError.classList.remove('d-none');
                    } finally {
                        setButtonLoading(submitButton, false);
                    }
                });

                function renderGoal(goal) {
                    const progress = Math.max(0, Math.min(100, Utils.number(goal.progress)));
                    const desc = goal.description
                        ? `<p class="small text-secondary mb-2 pre-wrap">${Utils.escapeHtml(goal.description)}</p>`
                        : '';
                    const target = goal.target_date
                        ? `<span class="badge text-bg-light"><i class="bi bi-calendar3 me-1"></i>${Utils.escapeHtml(goal.target_date)}</span>`
                        : '';
                    const completed = goal.is_completed
                        ? '<span class="badge text-bg-success"><i class="bi bi-check2-circle me-1"></i>已完成</span>'
                        : '';
                    return `<div class="border rounded-3 p-3 goal-item">
                        <div class="d-flex flex-wrap justify-content-between align-items-start gap-2">
                            <div class="flex-grow-1 min-w-0">
                                <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
                                    <span class="fw-semibold text-break">${Utils.escapeHtml(goal.title)}</span>
                                    ${completed}${target}
                                </div>
                                ${desc}
                                <div class="progress" style="height:6px" role="progressbar"
                                     aria-label="目标进度" aria-valuenow="${progress}" aria-valuemin="0" aria-valuemax="100">
                                    <div class="progress-bar" style="width:${progress}%"></div>
                                </div>
                                <div class="small text-secondary mt-1">进度 ${progress}%</div>
                            </div>
                            <div class="d-flex gap-2 flex-shrink-0">
                                <button class="btn btn-sm btn-outline-secondary" type="button" data-action="edit" data-id="${goal.id}">
                                    <i class="bi bi-pencil-square me-1"></i>编辑
                                </button>
                                <button class="btn btn-sm btn-outline-primary" type="button" data-action="plan" data-id="${goal.id}">
                                    <i class="bi bi-magic me-1"></i>AI 规划
                                </button>
                                <button class="btn btn-sm btn-outline-danger" type="button" data-action="delete" data-id="${goal.id}">
                                    <i class="bi bi-trash"></i>
                                </button>
                            </div>
                        </div>
                    </div>`;
                }

                function bindGoalActions(goals) {
                    listEl.querySelectorAll('[data-action="edit"]').forEach(button => {
                        button.addEventListener('click', () => {
                            const goal = goals.find(item => String(item.id) === String(button.dataset.id));
                            if (goal) openGoalEditor(goal);
                        });
                    });

                    listEl.querySelectorAll('[data-action="delete"]').forEach(button => {
                        button.addEventListener('click', async () => {
                            if (!window.confirm('确定要删除这个学习目标吗？')) return;
                            button.disabled = true;
                            try {
                                await learningAPI.deleteGoal(button.dataset.id);
                                Utils.toast('学习目标已删除', 'success');
                                await loadGoals();
                            } catch (err) {
                                button.disabled = false;
                                Utils.toast(friendlyError(err.message), 'danger');
                            }
                        });
                    });

                    listEl.querySelectorAll('[data-action="plan"]').forEach(button => {
                        button.addEventListener('click', async () => {
                            const goal = goals.find(item => String(item.id) === String(button.dataset.id));
                            if (!goal) return;
                            const original = button.innerHTML;
                            button.disabled = true;
                            button.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>规划中';
                            try {
                                const response = await learningAPI.planGoal(goal.title, goal.description || '');
                                const plan = (response && response.data && response.data.plan) || '暂无规划建议';
                                Utils.showModal({
                                    title: 'AI 学习规划',
                                    body: `<div class="mb-2 text-secondary small">目标：${Utils.escapeHtml(goal.title)}</div>
                                        <pre class="pre-wrap bg-body-tertiary rounded-3 p-3 mb-0">${Utils.escapeHtml(plan)}</pre>`
                                });
                            } catch (err) {
                                Utils.toast(friendlyError(err.message), 'danger');
                            } finally {
                                button.disabled = false;
                                button.innerHTML = original;
                            }
                        });
                    });
                }

                async function loadGoals() {
                    listEl.innerHTML = Utils.loading();
                    try {
                        const response = await learningAPI.getGoals();
                        if (!active) return;
                        const goals = (response && response.data) || [];
                        countEl.textContent = `${goals.length} 个`;
                        if (!goals.length) {
                            listEl.innerHTML = Utils.empty('bullseye', '还没有学习目标，先添加一个吧');
                            return;
                        }
                        listEl.innerHTML = `<div class="d-flex flex-column gap-3">${goals.map(renderGoal).join('')}</div>`;
                        bindGoalActions(goals);
                    } catch (err) {
                        if (!active) return;
                        listEl.innerHTML = Utils.errorBlock(err.message);
                    }
                }

                form.addEventListener('submit', async event => {
                    event.preventDefault();
                    if (!active) return;

                    const titleInput = form.querySelector('#goalTitle');
                    const descInput = form.querySelector('#goalDescription');
                    const dateInput = form.querySelector('#goalDate');
                    const submitButton = form.querySelector('#goalSubmit');
                    const title = titleInput.value.trim();
                    const description = descInput.value.trim();
                    const targetDate = dateInput.value;

                    errorEl.classList.add('d-none');
                    if (!title) {
                        errorEl.textContent = '请输入目标标题';
                        errorEl.classList.remove('d-none');
                        titleInput.focus();
                        return;
                    }

                    const payload = { title: title };
                    if (description) payload.description = description;
                    if (targetDate) payload.target_date = targetDate;

                    setButtonLoading(submitButton, true);
                    try {
                        await learningAPI.createGoal(payload);
                        form.reset();
                        Utils.toast('学习目标已创建', 'success');
                        await loadGoals();
                    } catch (err) {
                        errorEl.textContent = friendlyError(err.message);
                        errorEl.classList.remove('d-none');
                    } finally {
                        setButtonLoading(submitButton, false);
                    }
                });

                await Promise.all([dailyReady, loadGoals()]);
            }
        },

        /* ------------------------------ 学习周报 ------------------------------ */
        'learning/report': {
            async render(container) {
                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('学习周报', '基于真实学习记录自动生成的近 7 天学习总结',
                        '<a class="btn btn-outline-secondary btn-sm" href="#learning"><i class="bi bi-bar-chart-line me-1"></i>学习统计</a>',
                        '学习中心')}
                    <div class="row g-3 mb-4" id="weeklyStats">${Utils.loading('正在生成本周学习周报...')}</div>

                    <div class="row g-4 mb-4">
                        <div class="col-lg-8">
                            <div class="card border-0 shadow-sm h-100">
                                <div class="card-header bg-white fw-semibold py-3 d-flex justify-content-between align-items-center">
                                    <span><i class="bi bi-calendar-week me-1 text-primary"></i>近 7 天学习趋势</span>
                                    <span class="small text-secondary" id="weeklyPeriod"></span>
                                </div>
                                <div class="card-body">
                                    <div id="weeklyChartEmpty" class="empty-state d-none">
                                        <div class="empty-icon"><i class="bi bi-calendar-week"></i></div>
                                        <p>最近 7 天还没有学习记录</p>
                                        <div class="d-flex flex-wrap gap-2 justify-content-center">
                                            <a class="btn btn-primary btn-sm" href="#learning">记录今天的学习</a>
                                            <a class="btn btn-outline-primary btn-sm" href="#questions/today">去完成今日复习</a>
                                        </div>
                                    </div>
                                    <canvas id="weeklyChart" height="110" aria-label="近 7 天学习趋势图"></canvas>
                                </div>
                            </div>
                        </div>

                        <div class="col-lg-4">
                            <div class="card border-0 shadow-sm h-100">
                                <div class="card-header bg-white fw-semibold py-3">
                                    <i class="bi bi-clipboard-data me-1 text-primary"></i>错题与目标概览
                                </div>
                                <div class="card-body" id="weeklyOverview">${Utils.loading()}</div>
                            </div>
                        </div>
                    </div>

                    <div class="row g-4 mb-4">
                        <div class="col-lg-6">
                            <div class="card border-0 shadow-sm h-100">
                                <div class="card-header bg-white fw-semibold py-3">
                                    <i class="bi bi-lightbulb me-1 text-primary"></i>学习建议
                                </div>
                                <div class="card-body" id="weeklySuggestions">${Utils.loading()}</div>
                            </div>
                        </div>
                        <div class="col-lg-6">
                            <div class="card border-0 shadow-sm h-100">
                                <div class="card-header bg-white fw-semibold py-3 d-flex justify-content-between align-items-center">
                                    <span><i class="bi bi-bullseye me-1 text-primary"></i>学习目标进度</span>
                                    <a class="small text-decoration-none" href="#learning/goals">管理目标</a>
                                </div>
                                <div class="card-body" id="weeklyGoals">${Utils.loading()}</div>
                            </div>
                        </div>
                    </div>

                    <div class="card border-0 shadow-sm" id="weeklyAiCard">
                        <div class="card-header bg-white fw-semibold py-3 d-flex justify-content-between align-items-center">
                            <span><i class="bi bi-file-earmark-text me-1 text-primary"></i>AI 学情报告</span>
                            <button class="btn btn-primary btn-sm" type="button" id="weeklyAiBtn">
                                <span class="spinner-border spinner-border-sm me-1 d-none" data-loading></span>
                                <i class="bi bi-magic me-1"></i>生成学情报告
                            </button>
                        </div>
                        <div class="card-body" id="weeklyAiBody">
                            <p class="small text-secondary mb-0">基于本周真实学习数据生成学情分析与学习计划建议，点击右上角按钮生成。</p>
                        </div>
                    </div>
                </div>`;

                const statsEl = container.querySelector('#weeklyStats');
                const periodEl = container.querySelector('#weeklyPeriod');
                const chartCanvas = container.querySelector('#weeklyChart');
                const chartEmptyEl = container.querySelector('#weeklyChartEmpty');
                const overviewEl = container.querySelector('#weeklyOverview');
                const suggestionsEl = container.querySelector('#weeklySuggestions');
                const goalsEl = container.querySelector('#weeklyGoals');
                const aiBtn = container.querySelector('#weeklyAiBtn');
                const aiBody = container.querySelector('#weeklyAiBody');
                let active = true;
                let weeklyChart = null;

                Router.addCleanup(() => {
                    active = false;
                    if (weeklyChart) {
                        weeklyChart.destroy();
                        weeklyChart = null;
                    }
                });

                function renderStats(summary) {
                    statsEl.innerHTML = [
                        statCard({ icon: 'clock-history', label: '本周学习时长', value: Utils.number(summary.total_minutes), suffix: '分钟', color: 'primary' }),
                        statCard({ icon: 'check2-square', label: '本周完成题目', value: Utils.number(summary.total_questions), suffix: '道', color: 'success' }),
                        statCard({ icon: 'bullseye', label: '本周正确率', value: Utils.number(summary.accuracy), suffix: '%', color: 'info' }),
                        statCard({ icon: 'fire', label: '连续学习', value: Utils.number(summary.consecutive_days), suffix: '天', color: 'warning' })
                    ].join('');
                }

                function renderChart(days) {
                    const labels = days.map(item => item.label);
                    const minutes = days.map(item => Utils.number(item.study_minutes));
                    const questions = days.map(item => Utils.number(item.questions));
                    const hasData = minutes.some(value => value > 0) || questions.some(value => value > 0);
                    chartEmptyEl.classList.toggle('d-none', hasData);
                    chartCanvas.classList.toggle('d-none', !hasData);
                    if (!hasData || !chartCanvas || typeof Chart === 'undefined') return;
                    if (weeklyChart) weeklyChart.destroy();
                    weeklyChart = new Chart(chartCanvas, {
                        type: 'bar',
                        data: {
                            labels: labels,
                            datasets: [
                                {
                                    label: '学习时长（分钟）',
                                    data: minutes,
                                    backgroundColor: 'rgba(13,110,253,.75)',
                                    borderRadius: 6,
                                    maxBarThickness: 28
                                },
                                {
                                    label: '做题数',
                                    data: questions,
                                    type: 'line',
                                    borderColor: '#20c997',
                                    backgroundColor: '#20c997',
                                    tension: .35,
                                    pointRadius: 3,
                                    yAxisID: 'y1'
                                }
                            ]
                        },
                        options: {
                            responsive: true,
                            interaction: { mode: 'index', intersect: false },
                            plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 11 } } } },
                            scales: {
                                y: { beginAtZero: true, title: { display: true, text: '分钟' } },
                                y1: {
                                    beginAtZero: true,
                                    position: 'right',
                                    grid: { drawOnChartArea: false },
                                    title: { display: true, text: '题数' }
                                }
                            }
                        }
                    });
                }

                function renderOverview(data) {
                    const wrong = data.wrong_questions || {};
                    const goals = data.goals || {};
                    const summary = data.summary || {};
                    const weak = data.weak_subjects || [];
                    const masteredRate = Math.min(100, Utils.number(wrong.mastered_rate));
                    const avgProgress = Math.min(100, Utils.number(goals.average_progress));
                    overviewEl.innerHTML = `<div class="d-flex flex-column gap-3">
                        <div>
                            <div class="d-flex justify-content-between small mb-1">
                                <span class="text-secondary">错题掌握率</span>
                                <span class="fw-semibold">${masteredRate}%</span>
                            </div>
                            <div class="progress" style="height:6px" role="progressbar" aria-label="错题掌握率" aria-valuenow="${masteredRate}" aria-valuemin="0" aria-valuemax="100">
                                <div class="progress-bar bg-success" style="width:${masteredRate}%"></div>
                            </div>
                            <div class="small text-secondary mt-1">共 ${Utils.number(wrong.total)} 道，已掌握 ${Utils.number(wrong.mastered)} 道；本周复习 ${Utils.number(summary.reviewed_questions)} 道</div>
                        </div>
                        <div>
                            <div class="d-flex justify-content-between small mb-1">
                                <span class="text-secondary">目标平均进度</span>
                                <span class="fw-semibold">${avgProgress}%</span>
                            </div>
                            <div class="progress" style="height:6px" role="progressbar" aria-label="目标平均进度" aria-valuenow="${avgProgress}" aria-valuemin="0" aria-valuemax="100">
                                <div class="progress-bar bg-primary" style="width:${avgProgress}%"></div>
                            </div>
                            <div class="small text-secondary mt-1">共 ${Utils.number(goals.total)} 个目标，已完成 ${Utils.number(goals.completed)} 个</div>
                        </div>
                        <div>
                            <div class="small text-secondary mb-1">薄弱学科（未掌握错题）</div>
                            ${weak.length
                                ? `<div class="d-flex flex-wrap gap-1">${weak.map(item => `<span class="badge text-bg-light">${Utils.escapeHtml(item.subject)} · ${Utils.number(item.count)} 道</span>`).join('')}</div>`
                                : '<span class="small text-secondary">暂无薄弱学科数据</span>'}
                        </div>
                    </div>`;
                }

                function renderSuggestions(data) {
                    const list = data.suggestions || [];
                    suggestionsEl.innerHTML = list.length
                        ? `<ul class="mb-0 ps-3 small">${list.map(item => `<li class="mb-2">${Utils.escapeHtml(item)}</li>`).join('')}</ul>`
                        : '<p class="small text-secondary mb-0">继续保持学习节奏，建议会随学习记录更新。</p>';
                }

                function renderGoals(data) {
                    const items = (data.goals && data.goals.items) || [];
                    if (!items.length) {
                        goalsEl.innerHTML = Utils.empty('bullseye', '还没有学习目标，去学习统计页添加一个吧');
                        return;
                    }
                    goalsEl.innerHTML = `<div class="d-flex flex-column gap-3">${items.slice(0, 6).map(goal => {
                        const progress = Math.max(0, Math.min(100, Utils.number(goal.progress)));
                        return `<div>
                            <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-1">
                                <span class="fw-semibold text-break">${Utils.escapeHtml(goal.title)}</span>
                                ${goal.is_completed
                                    ? '<span class="badge text-bg-success"><i class="bi bi-check2-circle me-1"></i>已完成</span>'
                                    : `<span class="small text-secondary">${progress}%</span>`}
                            </div>
                            <div class="progress" style="height:6px" role="progressbar" aria-label="目标进度" aria-valuenow="${progress}" aria-valuemin="0" aria-valuemax="100">
                                <div class="progress-bar" style="width:${progress}%"></div>
                            </div>
                        </div>`;
                    }).join('')}</div>`;
                }

                try {
                    const response = await learningAPI.getWeeklyReport(7);
                    if (!active) return;
                    const data = (response && response.data) || {};
                    const period = data.period || {};
                    const summary = data.summary || {};
                    periodEl.textContent = period.start_date && period.end_date ? `${period.start_date} ~ ${period.end_date}` : '';
                    renderStats(summary);
                    renderChart(data.days || []);
                    renderOverview(data);
                    renderSuggestions(data);
                    renderGoals(data);
                } catch (err) {
                    if (!active) return;
                    statsEl.innerHTML = `<div class="col-12">${Utils.errorBlock(err.message)}</div>`;
                    overviewEl.innerHTML = '';
                    suggestionsEl.innerHTML = '';
                    goalsEl.innerHTML = '';
                }

                aiBtn.addEventListener('click', async () => {
                    if (aiBtn.disabled) return;
                    setButtonLoading(aiBtn, true);
                    aiBody.innerHTML = Utils.loading('正在生成学情报告，请稍候...');
                    try {
                        const response = await learningAPI.generateReport();
                        if (!active) return;
                        const data = (response && response.data) || {};
                        const source = data.source === 'template'
                            ? '（AI 服务暂不可用，以下为基于真实学习数据的模板报告）'
                            : '（由 AI 基于真实学习数据生成）';
                        aiBody.innerHTML = `<div class="small text-secondary mb-2">${Utils.escapeHtml(source)}</div>
                            <div class="rich-content">${Utils.renderRich(data.report || '暂无内容')}</div>`;
                        Utils.renderMath(aiBody);
                    } catch (err) {
                        if (!active) return;
                        aiBody.innerHTML = Utils.errorBlock(err.message);
                    } finally {
                        setButtonLoading(aiBtn, false);
                    }
                });
            }
        },

        /* ------------------------------ 手动录题 ------------------------------ */
        'questions/new': {
            async render(container) {
                const SUBJECTS = ['语文', '数学', '英语', '物理', '化学', '生物', '政治', '历史', '地理'];
                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('手动录题', '把纸质作业或试卷上的错题录入错题本',
                        '<a class="btn btn-outline-secondary btn-sm" href="#questions"><i class="bi bi-arrow-left me-1"></i>返回错题本</a>',
                        '学习中心')}
                    <div class="row g-4">
                        <div class="col-lg-8">
                            <form class="card border-0 shadow-sm" id="newQuestionForm" novalidate>
                                <div class="card-body p-4">
                                    <div class="mb-3">
                                        <label class="form-label fw-semibold" for="newQuestionText">题目内容</label>
                                        <div id="newQuestionImage" class="mb-2"></div>
                                        <textarea class="form-control" id="newQuestionText" rows="6" maxlength="5000"
                                                  placeholder="拍照后，题目会填在这里。也可以直接输入或粘贴。" required></textarea>
                                        <div class="form-text">只拍题目，避开姓名和人脸。识别后请核对数字和符号。</div>
                                    </div>
                                    <div class="row g-3">
                                        <div class="col-md-6">
                                            <label class="form-label" for="newQuestionSubject">科目</label>
                                            <select class="form-select" id="newQuestionSubject">
                                                <option value="">选择科目（可选）</option>
                                                ${SUBJECTS.map(s => `<option value="${s}">${s}</option>`).join('')}
                                            </select>
                                        </div>
                                        <div class="col-md-6">
                                            <label class="form-label" for="newQuestionDifficulty">难度</label>
                                            <select class="form-select" id="newQuestionDifficulty">
                                                <option value="easy">简单</option>
                                                <option value="medium" selected>中等</option>
                                                <option value="hard">困难</option>
                                            </select>
                                        </div>
                                    </div>
                                    <div class="mt-3">
                                        <label class="form-label" for="newQuestionAnswer">正确答案（可选）</label>
                                        <textarea class="form-control" id="newQuestionAnswer" rows="2"
                                                  placeholder="填写答案，方便复习时自测"></textarea>
                                    </div>
                                    <div class="mt-3">
                                        <label class="form-label" for="newQuestionAnalysis">解析 / 思路（可选）</label>
                                        <textarea class="form-control" id="newQuestionAnalysis" rows="3"
                                                  placeholder="记录解题思路、易错点"></textarea>
                                    </div>
                                    <div class="alert alert-danger py-2 small mt-3 d-none" id="newQuestionError" role="alert"></div>
                                    <div class="d-flex gap-2 mt-4">
                                        <button class="btn btn-primary" type="submit">
                                            <span class="spinner-border spinner-border-sm me-2 d-none" data-loading></span>
                                            <i class="bi bi-check2 me-1"></i>保存到错题本
                                        </button>
                                        <a class="btn btn-outline-secondary" href="#questions">取消</a>
                                    </div>
                                </div>
                            </form>
                        </div>
                        <div class="col-lg-4">
                            <div class="card border-0 shadow-sm">
                                <div class="card-body p-4">
                                    <p class="fw-semibold mb-2"><i class="bi bi-lightbulb me-1 text-primary"></i>录入建议</p>
                                    <ul class="small text-secondary ps-3 mb-0">
                                        <li>题目尽量完整，包含已知条件和问题。</li>
                                        <li>科目和难度会影响后续复习排序。</li>
                                        <li>保存后会进入错题本，可按标签筛选复习。</li>
                                    </ul>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>`;

                const form = container.querySelector('#newQuestionForm');
                const errorEl = container.querySelector('#newQuestionError');
                const submitBtn = form.querySelector('button[type="submit"]');
                const editor = form.querySelector('#newQuestionText');
                const images = bindQuestionImage(form.querySelector('#newQuestionImage'), (_, text) => {
                    const draft = editor.value.trim() ? editor.value + '\n' + text : text;
                    if (draft.length > editor.maxLength) return '合并后超过 5000 字，请分题拍摄。原内容已保留。';
                    editor.value = draft;
                    editor.focus();
                    editor.setSelectionRange(draft.length, draft.length);
                    errorEl.classList.add('d-none');
                    return '已填入题目，核对后再保存。';
                }, () => submitBtn.disabled, '拍照识别题目');

                form.addEventListener('submit', async event => {
                    event.preventDefault();
                    if (images.pending()) {
                        Utils.toast('请先完成拍照或等待识别结束。', 'warning');
                        return;
                    }
                    errorEl.classList.add('d-none');

                    const questionText = container.querySelector('#newQuestionText').value.trim();
                    if (!questionText) {
                        errorEl.textContent = '请输入题目内容';
                        errorEl.classList.remove('d-none');
                        container.querySelector('#newQuestionText').focus();
                        return;
                    }

                    const payload = {
                        question_text: questionText,
                        subject: container.querySelector('#newQuestionSubject').value || null,
                        difficulty: container.querySelector('#newQuestionDifficulty').value,
                        correct_answer: container.querySelector('#newQuestionAnswer').value.trim() || null,
                        analysis: container.querySelector('#newQuestionAnalysis').value.trim() || null
                    };

                    submitBtn.disabled = true;
                    setButtonLoading(submitBtn, true);
                    try {
                        const saved = await questionsAPI.createWrong(payload);
                        if (!form.isConnected) return;
                        Utils.toast(saved.message || '已保存到错题本', 'success');
                        location.hash = '#questions/detail/' + encodeURIComponent(saved.data.id);
                    } catch (err) {
                        errorEl.textContent = friendlyError(err.message);
                        errorEl.classList.remove('d-none');
                    } finally {
                        submitBtn.disabled = false;
                        setButtonLoading(submitBtn, false);
                    }
                });
            }
        },

        /* ------------------------------ 错题本 ------------------------------ */
        questions: {
            async render(container) {
                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('错题本', '回顾错题、按掌握度复习，逐个攻克薄弱知识点',
                        '<a class="btn btn-outline-primary btn-sm" href="#questions/new"><i class="bi bi-plus-lg me-1"></i>手动录题</a>',
                        '学习中心')}
                    <div class="row g-3 mb-4" id="reviewStats">${Utils.loading('正在加载复习数据...')}</div>

                    <div class="card border-0 shadow-sm mb-4 d-none" id="reviewTodayCard">
                        <div class="card-body d-flex flex-wrap align-items-center justify-content-between gap-3">
                            <div class="min-w-0">
                                <div class="fw-semibold">
                                    <i class="bi bi-calendar-check me-1 text-primary"></i>今日待复习
                                    <span class="badge text-bg-primary ms-1" id="reviewTodayCount">0</span>
                                </div>
                                <div class="small text-secondary mt-1 text-truncate" id="reviewTodayPreview">—</div>
                            </div>
                            <button class="btn btn-primary btn-sm flex-shrink-0" type="button" id="startReviewBtn">
                                <i class="bi bi-play-fill me-1"></i>开始复习
                            </button>
                        </div>
                    </div>

                    <div class="card border-0 shadow-sm">
                        <div class="card-header bg-white py-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
                            <span class="fw-semibold"><i class="bi bi-journal-x me-1 text-primary"></i>错题列表</span>
                            <div class="d-flex align-items-center gap-2">
                                <select class="form-select form-select-sm" id="questionSort" style="width:auto" aria-label="排序方式">
                                    <option value="created_at:desc">最新添加</option>
                                    <option value="created_at:asc">最早添加</option>
                                    <option value="next_review_date:asc">最近待复习</option>
                                    <option value="mastery_level:asc">掌握度从低到高</option>
                                    <option value="review_count:desc">复习次数最多</option>
                                </select>
                                <button class="btn btn-sm btn-outline-secondary" type="button" id="exportWrong">
                                    <i class="bi bi-download me-1"></i>导出
                                </button>
                                <span class="small text-secondary" id="questionTotal"></span>
                            </div>
                        </div>
                        <div class="px-3 py-2 border-top d-flex flex-wrap gap-2 align-items-center">
                            <select class="form-select form-select-sm" id="filterSubject" style="width:auto" aria-label="按学科筛选">
                                <option value="">全部学科</option>
                                <option value="语文">语文</option>
                                <option value="数学">数学</option>
                                <option value="英语">英语</option>
                                <option value="物理">物理</option>
                                <option value="化学">化学</option>
                                <option value="生物">生物</option>
                                <option value="历史">历史</option>
                                <option value="地理">地理</option>
                                <option value="政治">政治</option>
                            </select>
                            <select class="form-select form-select-sm" id="filterStatus" style="width:auto" aria-label="按掌握状态筛选">
                                <option value="">全部状态</option>
                                <option value="0">未掌握</option>
                                <option value="1">已掌握</option>
                            </select>
                            <span class="small text-secondary ms-auto d-none d-md-inline">按学科与掌握状态筛选</span>
                        </div>
                        <div class="card-body p-0" id="questionList">${Utils.loading()}</div>
                        <div class="card-footer bg-white d-flex justify-content-between align-items-center" id="questionPager"></div>
                    </div>
                </div>`;

                const limit = 10;
                let page = 1;
                let active = true;

                const statsEl = container.querySelector('#reviewStats');
                const listEl = container.querySelector('#questionList');
                const pagerEl = container.querySelector('#questionPager');
                const totalEl = container.querySelector('#questionTotal');
                const sortEl = container.querySelector('#questionSort');
                const subjectFilterEl = container.querySelector('#filterSubject');
                const statusFilterEl = container.querySelector('#filterStatus');
                const reviewCardEl = container.querySelector('#reviewTodayCard');
                const reviewCountEl = container.querySelector('#reviewTodayCount');
                const reviewPreviewEl = container.querySelector('#reviewTodayPreview');
                const startReviewBtn = container.querySelector('#startReviewBtn');
                let todayReviews = [];

                Router.addCleanup(() => { active = false; });

                async function loadReviewStats() {
                    try {
                        const response = await questionsAPI.getReviewStats();
                        if (!active) return;
                        const data = (response && response.data) || {};
                        statsEl.innerHTML = [
                            statCard({ icon: 'stack', label: '错题总数', value: Utils.number(data.total_wrong), color: 'primary' }),
                            statCard({ icon: 'check2-circle', label: '已掌握', value: Utils.number(data.mastered), suffix: `(${Utils.number(data.mastered_rate)}%)`, color: 'success' }),
                            statCard({ icon: 'calendar-check', label: '今日待复习', value: Utils.number(data.due_today), color: 'warning' }),
                            statCard({ icon: 'clock-history', label: '今日已复习', value: Utils.number(data.today_reviewed), color: 'info' })
                        ].join('');
                    } catch (err) {
                        if (!active) return;
                        statsEl.innerHTML = `<div class="col-12">${Utils.errorBlock(err.message)}</div>`;
                    }
                }

                function renderQuestionRow(question) {
                    const text = String(question.question_text || '');
                    const preview = text.length > 60 ? `${text.slice(0, 60)}…` : text;
                    return `<tr>
                        <td class="ps-3"><div class="fw-medium text-break">${Utils.escapeHtml(preview)}</div></td>
                        <td>${question.subject
                            ? `<span class="badge text-bg-light">${Utils.escapeHtml(question.subject)}</span>`
                            : '<span class="text-secondary">—</span>'}</td>
                        <td>${difficultyBadge(question.difficulty)}</td>
                        <td>${masteryBadge(question.mastery_level, question.mastery_label)}</td>
                        <td class="d-none d-md-table-cell small text-secondary">${Utils.escapeHtml(Utils.formatDateTime(question.created_at))}</td>
                        <td class="text-end pe-3">
                            <div class="btn-group btn-group-sm">
                                <button class="btn btn-outline-primary" type="button" data-action="detail" data-id="${question.id}" aria-label="查看详情">
                                    <i class="bi bi-eye"></i>
                                </button>
                                <button class="btn btn-outline-danger" type="button" data-action="delete" data-id="${question.id}" aria-label="删除">
                                    <i class="bi bi-trash"></i>
                                </button>
                            </div>
                        </td>
                    </tr>`;
                }

                function renderPager(data) {
                    const total = Utils.number(data.total);
                    const totalPages = Math.max(1, Math.ceil(total / limit));
                    pagerEl.innerHTML = `<span class="small text-secondary">第 ${page} / ${totalPages} 页</span>
                        <div class="btn-group btn-group-sm">
                            <button class="btn btn-outline-secondary" type="button" data-page="prev" ${page <= 1 ? 'disabled' : ''}>
                                <i class="bi bi-chevron-left"></i> 上一页
                            </button>
                            <button class="btn btn-outline-secondary" type="button" data-page="next" ${page >= totalPages ? 'disabled' : ''}>
                                下一页 <i class="bi bi-chevron-right"></i>
                            </button>
                        </div>`;
                    pagerEl.querySelector('[data-page="prev"]').addEventListener('click', () => {
                        if (page > 1) loadQuestions(page - 1);
                    });
                    pagerEl.querySelector('[data-page="next"]').addEventListener('click', () => {
                        if (page < totalPages) loadQuestions(page + 1);
                    });
                }

                function showQuestionDetail(question) {
                    location.hash = '#questions/detail/' + encodeURIComponent(question.id);
                }

                function bindRowActions(questions) {
                    listEl.querySelectorAll('[data-action="detail"]').forEach(button => {
                        button.addEventListener('click', () => {
                            const question = questions.find(item => String(item.id) === String(button.dataset.id));
                            if (question) showQuestionDetail(question);
                        });
                    });

                    listEl.querySelectorAll('[data-action="delete"]').forEach(button => {
                        button.addEventListener('click', async () => {
                            if (!window.confirm('确定要删除这道错题吗？')) return;
                            button.disabled = true;
                            try {
                                await questionsAPI.delete(button.dataset.id);
                                Utils.toast('错题已删除', 'success');
                                await loadQuestions();
                                loadReviewStats();
                                loadReviewToday();
                            } catch (err) {
                                button.disabled = false;
                                Utils.toast(friendlyError(err.message), 'danger');
                            }
                        });
                    });
                }

                async function loadQuestions(targetPage) {
                    if (targetPage) page = targetPage;
                    listEl.innerHTML = Utils.loading();
                    pagerEl.innerHTML = '';
                    totalEl.textContent = '';
                    try {
                        const sortParts = (sortEl && sortEl.value ? sortEl.value : 'created_at:desc').split(':');
                        const options = { sortBy: sortParts[0], order: sortParts[1] };
                        if (subjectFilterEl && subjectFilterEl.value) {
                            options.subject = subjectFilterEl.value;
                        }
                        if (statusFilterEl && statusFilterEl.value !== '') {
                            options.isMastered = Number(statusFilterEl.value);
                        }
                        const response = await questionsAPI.getWrong(page, limit, options);
                        if (!active) return;
                        const data = (response && response.data) || {};
                        const questions = data.questions || [];
                        totalEl.textContent = `共 ${Utils.number(data.total)} 道`;

                        if (!questions.length) {
                            if (page > 1) {
                                return loadQuestions(page - 1);
                            }
                            const hasFilter = (subjectFilterEl && subjectFilterEl.value) ||
                                (statusFilterEl && statusFilterEl.value !== '');
                            listEl.innerHTML = `<div class="empty-state">
                                <div class="empty-icon"><i class="bi bi-journal-check"></i></div>
                                <p>${hasFilter ? '当前筛选条件下没有错题' : '错题本还是空的，继续保持'}</p>
                                <a class="btn btn-sm btn-primary mt-1" href="#photo-search">
                                    <i class="bi bi-camera me-1"></i>去拍照搜题
                                </a>
                            </div>`;
                            return;
                        }

                        listEl.innerHTML = `<div class="table-responsive">
                            <table class="table table-hover align-middle mb-0">
                                <thead class="table-light">
                                    <tr>
                                        <th class="ps-3">题目</th>
                                        <th>科目</th>
                                        <th>难度</th>
                                        <th>掌握度</th>
                                        <th class="d-none d-md-table-cell">创建时间</th>
                                        <th class="text-end pe-3">操作</th>
                                    </tr>
                                </thead>
                                <tbody>${questions.map(renderQuestionRow).join('')}</tbody>
                            </table>
                        </div>`;
                        renderPager(data);
                        bindRowActions(questions);
                    } catch (err) {
                        if (!active) return;
                        listEl.innerHTML = `<div class="p-3">${Utils.errorBlock(err.message)}</div>`;
                    }
                }

                if (sortEl) {
                    sortEl.addEventListener('change', () => loadQuestions(1));
                }

                const exportBtn = container.querySelector('#exportWrong');
                if (exportBtn) {
                    exportBtn.addEventListener('click', async () => {
                        exportBtn.disabled = true;
                        try {
                            const response = await questionsAPI.getWrong(1, 100, { sortBy: 'created_at', order: 'desc' });
                            const list = (response && response.data && response.data.questions) || [];
                            if (!list.length) {
                                Utils.toast('错题本还是空的，暂无可导出内容', 'warning');
                                return;
                            }
                            const md = list.map((q, index) => [
                                `## ${index + 1}. ${q.question_text || ''}`,
                                '',
                                `- 科目：${q.subject || '—'}`,
                                `- 难度：${q.difficulty || '—'}`,
                                `- 掌握度：${q.mastery_label || '—'}`,
                                `- 加入时间：${Utils.formatDateTime(q.created_at)}`,
                                q.correct_answer ? `\n**正确答案**：${q.correct_answer}` : '',
                                q.analysis ? `\n**解析**：\n\n${q.analysis}` : ''
                            ].join('\n')).join('\n\n---\n\n');
                            const header = `# 优必学 · 错题本\n\n导出时间：${Utils.formatDateTime(new Date().toISOString())}\n\n`;
                            const blob = new Blob([header + md], { type: 'text/markdown;charset=utf-8' });
                            const url = URL.createObjectURL(blob);
                            const link = document.createElement('a');
                            link.href = url;
                            link.download = `错题本-${new Date().toISOString().slice(0, 10)}.md`;
                            document.body.appendChild(link);
                            link.click();
                            link.remove();
                            URL.revokeObjectURL(url);
                            Utils.toast(`已导出 ${list.length} 道错题`, 'success');
                        } catch (err) {
                            Utils.toast(friendlyError(err.message), 'danger');
                        } finally {
                            exportBtn.disabled = false;
                        }
                    });
                }

                async function loadReviewToday() {
                    try {
                        const response = await questionsAPI.getTodayReviews();
                        if (!active) return;
                        const data = (response && response.data) || {};
                        todayReviews = data.questions || [];
                        const count = Utils.number(data.count !== undefined ? data.count : todayReviews.length);
                        if (!count) {
                            reviewCardEl.classList.add('d-none');
                            return;
                        }
                        reviewCardEl.classList.remove('d-none');
                        reviewCountEl.textContent = String(count);
                        const preview = todayReviews.slice(0, 3).map(item => {
                            const text = String(item.question_text || '');
                            return text.length > 18 ? `${text.slice(0, 18)}…` : text;
                        }).filter(Boolean).join('、');
                        reviewPreviewEl.textContent = preview || '点击开始复习';
                    } catch (err) {
                        reviewCardEl.classList.add('d-none');
                    }
                }

                [subjectFilterEl, statusFilterEl].forEach(element => {
                    if (element) {
                        element.addEventListener('change', () => loadQuestions(1));
                    }
                });

                if (startReviewBtn) {
                    startReviewBtn.addEventListener('click', () => {
                        if (!todayReviews.length) {
                            Utils.toast('今天的复习已经完成', 'success');
                            return;
                        }
                        showQuestionDetail(todayReviews[0]);
                    });
                }

                loadReviewStats();
                loadReviewToday();
                loadQuestions(1);
            }
        },

        questionDetail: {
            async render(container, { id }) {
                const token = Router.renderToken;
                const response = await questionsAPI.getWrongDetail(id);
                if (token !== Router.renderToken) return;

                function paint(question) {
                    const body = `<div class="d-flex flex-wrap gap-2 mb-3">
                            ${question.subject ? `<span class="badge text-bg-light">${Utils.escapeHtml(question.subject)}</span>` : ''}
                            ${difficultyBadge(question.difficulty)}
                            ${masteryBadge(question.mastery_level, question.mastery_label)}
                            <span class="badge text-bg-light"><i class="bi bi-calendar3 me-1"></i>${Utils.escapeHtml(Utils.formatDateTime(question.created_at))}</span>
                        </div>
                        <h6 class="fw-bold">题目</h6>
                        <pre class="pre-wrap bg-body-tertiary rounded-3 p-3">${Utils.escapeHtml(question.question_text || '')}</pre>
                        ${question.correct_answer
                            ? `<h6 class="fw-bold">正确答案</h6>
                               <pre class="pre-wrap bg-success-subtle rounded-3 p-3">${Utils.escapeHtml(question.correct_answer)}</pre>`
                            : ''}
                        ${question.analysis
                            ? `<h6 class="fw-bold">解析</h6>
                               <div class="rich-content bg-body-tertiary rounded-3 p-3">${Utils.renderRich(question.analysis)}</div>`
                            : ''}
                        <div class="border-top pt-3 mt-3">
                            <h6 class="fw-bold">复习评分</h6>
                            <p class="small text-secondary">先试着独立解答，再选择掌握程度。评分后会自动安排下次复习。</p>
                            <div class="d-flex flex-wrap gap-2" data-quality-group>
                                <button type="button" class="btn btn-sm btn-outline-danger" data-quality="0">完全不会</button>
                                <button type="button" class="btn btn-sm btn-outline-warning" data-quality="1">勉强理解</button>
                                <button type="button" class="btn btn-sm btn-outline-info" data-quality="2">基本掌握</button>
                                <button type="button" class="btn btn-sm btn-outline-primary" data-quality="3">熟练掌握</button>
                                <button type="button" class="btn btn-sm btn-outline-success" data-quality="4">已精通</button>
                            </div>
                        </div>`;

                    const reviewHistory = Array.isArray(question.review_history) ? [...question.review_history].reverse() : [];
                    const historyContent = reviewHistory.length ? `
                        <div class="table-responsive">
                            <table class="table table-sm align-middle small mb-0" aria-labelledby="reviewHistoryHeading">
                                <thead class="table-light">
                                    <tr>
                                        <th scope="col" class="text-nowrap">复习时间</th>
                                        <th scope="col" class="text-center text-nowrap">评分</th>
                                        <th scope="col" class="text-center text-nowrap">掌握等级变化</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${reviewHistory.map(record => `<tr>
                                        <td class="text-nowrap">${Utils.escapeHtml(Utils.formatDateTime(record.date))}</td>
                                        <td class="text-center text-nowrap">${Utils.number(record.quality)} / 4</td>
                                        <td class="text-center text-nowrap">${Utils.number(record.old_level)} → ${Utils.number(record.new_level)}</td>
                                    </tr>`).join('')}
                                </tbody>
                            </table>
                        </div>` : '<p class="small text-secondary mb-0">还没有复习记录</p>';

                    container.innerHTML = `<div class="container-fluid px-0">
                        ${pageHeader('错题详情', '', '<a class="btn btn-outline-secondary" href="#questions">返回错题列表</a>')}
                        <div class="card border-0 shadow-sm"><div class="card-body">
                            ${body}
                            <section class="mt-4" aria-labelledby="reviewHistoryHeading">
                                <h2 class="h6 fw-bold mb-2" id="reviewHistoryHeading">复习记录</h2>
                                ${historyContent}
                            </section>
                            <p class="small text-secondary mt-3 mb-0">已复习 ${Utils.number(question.review_count)} 次 · 下次复习：${Utils.escapeHtml(question.next_review_date
                                ? Utils.formatDateTime(question.next_review_date)
                                : question.is_mastered ? '已掌握' : '未安排')}</p>
                        </div></div>
                    </div>`;
                    Utils.renderMath(container);
                    const qualityButtons = container.querySelectorAll('[data-quality]');
                    qualityButtons.forEach(button => {
                        button.addEventListener('click', async () => {
                            qualityButtons.forEach(item => { item.disabled = true; });
                            try {
                                const saved = await questionsAPI.review(id, button.dataset.quality);
                                if (token !== Router.renderToken) return;
                                paint(saved.data);
                                Utils.toast('复习记录已保存', 'success');
                            } catch (err) {
                                if (token !== Router.renderToken) return;
                                qualityButtons.forEach(item => { item.disabled = false; });
                                Utils.toast(friendlyError(err.message), 'danger');
                            }
                        });
                    });
                }

                paint(response.data);
            }
        },

        questionsToday: {
            async render(container) {
                const token = Router.renderToken;
                const response = await questionsAPI.getTodayReviews();
                if (token !== Router.renderToken) return;
                const { questions = [], upcoming = [] } = response.data;
                const reviewLinks = (items, renderDetail) => `<div class="list-group list-group-flush rounded-3">
                    ${items.map(question => `<a class="list-group-item list-group-item-action py-3 d-flex flex-wrap align-items-center justify-content-between gap-2"
                        href="#questions/detail/${encodeURIComponent(question.id)}">
                        <span class="text-break">${Utils.escapeHtml(question.question_text || '查看错题')}</span>
                        ${renderDetail(question)}
                    </a>`).join('')}
                </div>`;

                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('今日复习', '查看今日待复习与之后的复习安排',
                        '<a class="btn btn-outline-secondary" href="#questions">全部错题</a>')}
                    <section class="card border-0 shadow-sm" aria-labelledby="reviewDueTitle">
                        <h2 class="card-header bg-white h6 mb-0 py-3" id="reviewDueTitle">今日待复习</h2>
                        ${questions.length ? reviewLinks(questions, question => masteryBadge(question.mastery_level, question.mastery_label))
                            : '<p class="card-body small text-secondary mb-0">今天没有待复习的错题</p>'}
                    </section>
                    ${upcoming.length ? `<section class="card border-0 shadow-sm mt-4" aria-labelledby="reviewUpcomingTitle">
                        <h2 class="card-header bg-white h6 mb-0 py-3" id="reviewUpcomingTitle">即将复习</h2>
                        ${reviewLinks(upcoming, question => `<span class="small text-secondary text-nowrap">
                            ${Utils.escapeHtml(Utils.formatDateTime(question.next_review_date))}</span>`)}
                    </section>` : ''}
                </div>`;
            }
        },

        /* ------------------------------ AI 助手 ------------------------------ */
        assistant: {
            async render(container) {
                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('AI 助手', '随时提问，获得循序渐进的学习引导',
                        '<button class="btn btn-outline-secondary btn-sm" id="clearChat" type="button"><i class="bi bi-arrow-counterclockwise me-1"></i>新对话</button>')}

                    <div class="card border-0 shadow-sm">
                        <div class="card-body d-flex flex-column p-0">
                            <div class="chat-messages p-3" id="chatMessages" aria-live="polite"></div>
                            <div class="border-top p-3">
                                <form id="chatForm" class="d-grid gap-2">
                                    <div id="chatCameraPreview" class="chat-camera rounded-3 border p-2 mb-1" hidden>
                                        <video class="d-block w-100 rounded-2 bg-dark" autoplay muted playsinline aria-label="题目拍照预览"></video>
                                        <div class="d-flex justify-content-end mt-2">
                                            <button class="btn btn-primary btn-sm" id="chatCapture" type="button" disabled>
                                                <i class="bi bi-camera me-1" aria-hidden="true"></i>拍下并识别
                                            </button>
                                        </div>
                                    </div>
                                    <div class="d-flex align-items-center flex-wrap gap-2" role="group" aria-label="提问方式">
                                        <button class="btn btn-outline-secondary btn-sm" id="chatVoice" type="button">
                                            <i class="bi bi-mic me-1" aria-hidden="true"></i><span>语音输入</span>
                                        </button>
                                        <button class="btn btn-outline-secondary btn-sm" id="chatCamera" type="button"
                                                aria-expanded="false" aria-controls="chatCameraPreview">
                                            <i class="bi bi-camera me-1" aria-hidden="true"></i><span>拍照</span>
                                        </button>
                                        <button class="btn btn-outline-secondary btn-sm" id="chatPickImage" type="button">
                                            <i class="bi bi-image me-1" aria-hidden="true"></i>选图
                                        </button>
                                        <input id="chatImage" type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden>
                                    </div>
                                    <div id="chatInputStatus" class="small d-none" role="status"></div>
                                    <div class="d-flex align-items-end gap-2">
                                        <textarea id="chatInput" class="form-control chat-input flex-grow-1" rows="2" maxlength="2000"
                                                  aria-label="输入你的问题"
                                                  placeholder="输入你的问题，Enter 发送，Shift + Enter 换行"></textarea>
                                        <button class="btn btn-primary flex-shrink-0" id="chatSend" type="submit">
                                            <i class="bi bi-send me-1"></i>发送
                                        </button>
                                    </div>
                                </form>
                            </div>
                        </div>
                    </div>
                </div>`;

                const messagesEl = container.querySelector('#chatMessages');
                const form = container.querySelector('#chatForm');
                const input = container.querySelector('#chatInput');
                const sendButton = container.querySelector('#chatSend');
                const clearButton = container.querySelector('#clearChat');
                const voiceButton = container.querySelector('#chatVoice');
                const cameraButton = container.querySelector('#chatCamera');
                const cameraPreview = container.querySelector('#chatCameraPreview');
                const cameraVideo = cameraPreview.querySelector('video');
                const captureButton = container.querySelector('#chatCapture');
                const pickImageButton = container.querySelector('#chatPickImage');
                const imageInput = container.querySelector('#chatImage');
                const inputStatus = container.querySelector('#chatInputStatus');

                let sessionId = localStorage.getItem(SESSION_KEY) || null;
                let streaming = false;
                let loadingHistory = false;
                let imageBusy = false;
                let recognition = null;
                let camera = null;
                let active = true;
                const controller = new AbortController();

                Router.addCleanup(() => {
                    active = false;
                    controller.abort();
                    recognition?.abort();
                    closeCamera();
                });

                function setInputStatus(message = '', isError = false) {
                    inputStatus.textContent = message;
                    inputStatus.classList.toggle('d-none', !message);
                    inputStatus.classList.toggle('text-danger', isError);
                    inputStatus.classList.toggle('text-body-secondary', !isError);
                }

                function updateComposerControls() {
                    const busy = streaming || loadingHistory || imageBusy;
                    sendButton.disabled = clearButton.disabled = busy || Boolean(recognition || camera);
                    voiceButton.disabled = busy || Boolean(camera);
                    cameraButton.disabled = busy || Boolean(recognition);
                    pickImageButton.disabled = busy || Boolean(recognition || camera);
                }

                function insertDraft(text, status) {
                    const separator = input.value.trim() && !input.value.endsWith('\n') ? '\n' : '';
                    const available = input.maxLength - input.value.length - separator.length;
                    if (available <= 0) {
                        setInputStatus('输入框已满，请删减草稿后重新识别。', true);
                        return;
                    }

                    input.value += separator + text.slice(0, available);
                    setInputStatus(text.length > available ? '已填入部分内容，输入框已达到字数上限。' : status);
                    input.focus();
                    input.setSelectionRange(input.value.length, input.value.length);
                }

                voiceButton.addEventListener('click', () => {
                    if (recognition) {
                        voiceButton.disabled = true;
                        setInputStatus('正在转写语音…');
                        recognition.stop();
                        return;
                    }

                    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
                    if (!SpeechRecognition) {
                        setInputStatus('当前浏览器不支持语音输入，可以改用键盘或选图。', true);
                        return;
                    }

                    const speech = new SpeechRecognition();
                    speech.lang = 'zh-CN';
                    speech.interimResults = false;
                    recognition = speech;
                    voiceButton.querySelector('span').textContent = '停止语音';
                    voiceButton.classList.add('active');
                    updateComposerControls();
                    setInputStatus('正在启动麦克风…');

                    const speechErrors = {
                        'not-allowed': '请允许浏览器使用麦克风后重试。',
                        'service-not-allowed': '当前浏览器无法使用语音识别服务。',
                        'audio-capture': '没有可用的麦克风，请检查设备。',
                        'no-speech': '没有听清，请再说一遍。',
                        network: '无法连接语音识别服务，请稍后重试。'
                    };
                    let finishedWithStatus = false;
                    const finish = () => {
                        if (!active) return;
                        recognition = null;
                        voiceButton.querySelector('span').textContent = '语音输入';
                        voiceButton.classList.remove('active');
                        updateComposerControls();
                        if (!finishedWithStatus) setInputStatus('没有听清，请再说一遍。', true);
                    };
                    speech.onstart = () => {
                        if (active && !voiceButton.disabled) setInputStatus('正在听，请说出你的问题。');
                    };
                    speech.onresult = event => {
                        if (!active) return;
                        const transcript = Array.from(event.results)
                            .map(result => result[0].transcript)
                            .join(' ').trim();
                        if (transcript) {
                            finishedWithStatus = true;
                            insertDraft(transcript, '已填入语音文字，可以修改后发送。');
                        }
                    };
                    speech.onerror = event => {
                        if (!active) return;
                        finishedWithStatus = true;
                        setInputStatus(speechErrors[event.error] || '语音识别失败，请重试。', true);
                    };
                    speech.onend = finish;

                    try {
                        speech.start();
                    } catch {
                        finishedWithStatus = true;
                        finish();
                        setInputStatus('无法启动语音输入，请检查麦克风权限后重试。', true);
                    }
                });

                function closeCamera() {
                    if (!camera) return;
                    camera.stream?.getTracks().forEach(track => track.stop());
                    camera = null;
                    cameraVideo.srcObject = null;
                    cameraPreview.hidden = true;
                    captureButton.disabled = true;
                    cameraButton.querySelector('span').textContent = '拍照';
                    cameraButton.setAttribute('aria-expanded', 'false');
                    updateComposerControls();
                }

                cameraButton.addEventListener('click', async () => {
                    if (camera) {
                        closeCamera();
                        setInputStatus();
                        return;
                    }
                    if (!navigator.mediaDevices?.getUserMedia) {
                        setInputStatus('当前页面无法访问摄像头，可以用「选图」上传题目。', true);
                        return;
                    }

                    const capture = { stream: null };
                    camera = capture;
                    cameraPreview.hidden = false;
                    cameraButton.querySelector('span').textContent = '关闭相机';
                    cameraButton.setAttribute('aria-expanded', 'true');
                    updateComposerControls();
                    setInputStatus('正在打开摄像头…');

                    try {
                        const stream = await navigator.mediaDevices.getUserMedia({
                            video: { facingMode: { ideal: 'environment' } },
                            audio: false
                        });
                        if (camera !== capture) {
                            stream.getTracks().forEach(track => track.stop());
                            return;
                        }
                        capture.stream = stream;
                        cameraVideo.srcObject = stream;
                        await cameraVideo.play();
                        if (camera !== capture) return;
                        captureButton.disabled = false;
                        setInputStatus('把题目对准镜头，再拍下并识别。');
                        cameraPreview.scrollIntoView({ block: 'nearest' });
                    } catch (error) {
                        if (camera !== capture) return;
                        closeCamera();
                        const message = error.name === 'NotAllowedError'
                            ? '请允许浏览器使用摄像头，或用「选图」上传题目。'
                            : '摄像头无法打开，可以用「选图」上传题目。';
                        setInputStatus(message, true);
                    }
                });

                captureButton.addEventListener('click', () => {
                    const capture = camera;
                    const { videoWidth, videoHeight } = cameraVideo;
                    if (!capture || !videoWidth || !videoHeight) return;

                    captureButton.disabled = true;
                    const canvas = document.createElement('canvas');
                    const scale = Math.min(1, 1600 / Math.max(videoWidth, videoHeight));
                    canvas.width = Math.round(videoWidth * scale);
                    canvas.height = Math.round(videoHeight * scale);
                    canvas.getContext('2d').drawImage(cameraVideo, 0, 0, canvas.width, canvas.height);
                    canvas.toBlob(blob => {
                        if (camera !== capture) return;
                        closeCamera();
                        cameraButton.focus();
                        if (blob) {
                            recognizeImage(new File([blob], 'question.jpg', { type: 'image/jpeg' }));
                        } else {
                            setInputStatus('拍照失败，请重拍或用「选图」上传。', true);
                        }
                    }, 'image/jpeg', 0.9);
                });

                async function recognizeImage(file) {
                    if (file.size > 8 * 1024 * 1024) {
                        setInputStatus('图片不能超过 8 MB，请压缩或换一张图。', true);
                        return;
                    }
                    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
                        setInputStatus('请选择 JPG、PNG、WebP 或 GIF 图片。', true);
                        return;
                    }
                    imageBusy = true;
                    updateComposerControls();
                    setInputStatus('正在识别题目…');
                    try {
                        const result = await ocrAPI.photoSearch(file);
                        if (!active) return;
                        if (!result.success) throw new Error(result.error || '图片识别失败');
                        const data = result.data;
                        const text = Utils.extractQuestionText(data, { allowAnalysisPreview: false });
                        if (!text || data.ai_analysis?.includes('未识别到题目')) {
                            setInputStatus('没有识别到题目，请换一张清晰的图片或手动输入。', true);
                            return;
                        }
                        insertDraft(text, '已填入识别的题目，请核对后发送。');
                    } catch (error) {
                        if (active) setInputStatus(`${friendlyError(error.message)}。你可以重试或手动输入。`, true);
                    } finally {
                        imageBusy = false;
                        if (active) updateComposerControls();
                    }
                }

                pickImageButton.addEventListener('click', () => imageInput.click());
                imageInput.addEventListener('change', () => {
                    const file = imageInput.files[0];
                    imageInput.value = '';
                    if (file) recognizeImage(file);
                });

                function scrollToBottom() {
                    messagesEl.scrollTop = messagesEl.scrollHeight;
                }

                function appendMessage(role, text, rich) {
                    const row = document.createElement('div');
                    row.className = `chat-row ${role === 'user' ? 'chat-row-user' : 'chat-row-assistant'}`;

                    const meta = document.createElement('div');
                    meta.className = 'chat-meta';
                    meta.innerHTML = role === 'user'
                        ? '<i class="bi bi-person"></i> 我'
                        : '<i class="bi bi-robot"></i> 优必学 AI';

                    const bubble = document.createElement('div');
                    bubble.className = `chat-bubble ${role === 'user' ? 'chat-bubble-user' : 'chat-bubble-assistant'}`;

                    const content = document.createElement('div');
                    content.className = 'chat-text';
                    if (rich && role !== 'user') {
                        content.classList.add('rich-content');
                        content.innerHTML = Utils.renderRich(text);
                        Utils.renderMath(content);
                    } else {
                        content.textContent = text || '';
                    }

                    bubble.appendChild(content);
                    row.append(meta, bubble);
                    messagesEl.appendChild(row);
                    scrollToBottom();
                    return content;
                }

                function showWelcome() {
                    appendMessage('assistant', '你好，我是优必学 AI 助手。可以问我各学科的问题，也可以让我帮你规划学习目标。');
                }

                function setBusy(busy) {
                    streaming = busy;
                    updateComposerControls();
                    sendButton.innerHTML = busy
                        ? '<span class="spinner-border spinner-border-sm me-1"></span>回复中'
                        : '<i class="bi bi-send me-1"></i>发送';
                }

                async function sendMessage() {
                    const text = input.value.trim();
                    if (!text || sendButton.disabled) return;

                    input.value = '';
                    setInputStatus();
                    appendMessage('user', text);
                    const contentEl = appendMessage('assistant', '正在思考…');
                    contentEl.classList.add('text-secondary');

                    setBusy(true);
                    let firstChunk = true;

                    try {
                        await assistantAPI.chatStream(text, sessionId, {
                            signal: controller.signal,
                            onChunk(chunk) {
                                if (!active) return;
                                if (firstChunk) {
                                    contentEl.textContent = '';
                                    contentEl.classList.remove('text-secondary');
                                    firstChunk = false;
                                }
                                contentEl.textContent += chunk;
                                scrollToBottom();
                            },
                            onDone(payload) {
                                if (!active) return;
                                if (payload && payload.session_id) {
                                    sessionId = payload.session_id;
                                    localStorage.setItem(SESSION_KEY, sessionId);
                                }
                                const plain = contentEl.textContent;
                                if (plain && plain.indexOf('正在思考') !== 0) {
                                    contentEl.classList.add('rich-content');
                                    contentEl.innerHTML = Utils.renderRich(plain);
                                    Utils.renderMath(contentEl);
                                    scrollToBottom();
                                }
                            }
                        });

                        if (active && firstChunk) {
                            contentEl.textContent = '（暂时没有收到回复，请稍后再试）';
                        }
                    } catch (err) {
                        if (err && err.name === 'AbortError') return;
                        if (!active) return;
                        contentEl.classList.remove('text-secondary');
                        contentEl.classList.add('text-danger');
                        contentEl.textContent = `回复失败：${err.message || '请稍后再试'}`;
                        Utils.toast(friendlyError(err.message), 'danger');
                    } finally {
                        if (active) setBusy(false);
                    }
                }

                form.addEventListener('submit', event => {
                    event.preventDefault();
                    sendMessage();
                });

                input.addEventListener('keydown', event => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
                        event.preventDefault();
                        form.requestSubmit();
                    }
                });

                clearButton.addEventListener('click', () => {
                    sessionId = null;
                    localStorage.removeItem(SESSION_KEY);
                    messagesEl.innerHTML = '';
                    setInputStatus();
                    showWelcome();
                    Utils.toast('已开始新对话', 'success');
                });

                async function loadHistory() {
                    if (sendButton.disabled) return;
                    loadingHistory = true;
                    updateComposerControls();
                    messagesEl.innerHTML = Utils.loading('正在加载历史对话…');

                    try {
                        const response = await assistantAPI.getHistory(sessionId);
                        if (!active) return;
                        const history = (response && response.data) || [];
                        messagesEl.replaceChildren();
                        if (!history.length) {
                            showWelcome();
                            return;
                        }
                        history.forEach(item => {
                            if (item.message) appendMessage('user', item.message);
                            if (item.response) appendMessage('assistant', item.response, true);
                        });
                    } catch (err) {
                        if (!active) return;
                        messagesEl.innerHTML = `<div class="alert alert-warning d-flex flex-wrap align-items-center justify-content-between gap-2" role="alert">
                            <span>暂时无法加载历史对话。</span>
                            <button class="btn btn-sm btn-outline-secondary" id="retryChatHistory" type="button">重试</button>
                        </div>`;
                        messagesEl.querySelector('#retryChatHistory').addEventListener('click', loadHistory);
                    } finally {
                        loadingHistory = false;
                        if (active) updateComposerControls();
                    }
                }

                if (sessionId) {
                    await loadHistory();
                } else {
                    showWelcome();
                }
            }
        },

        /* ------------------------------ 九大学科 AI 教师 ------------------------------ */
        teachers: {
            async render(container) {
                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('AI 教师', '九大学科老师，各有专长，选择一位开始提问',
                        '<button class="btn btn-outline-secondary btn-sm" id="teacherNewChat" type="button"><i class="bi bi-arrow-counterclockwise me-1"></i>新对话</button>',
                        'AI 陪伴')}

                    <div class="row g-4">
                        <div class="col-lg-4 col-xl-3">
                            <div class="card border-0 shadow-sm">
                                <div class="card-body p-2" id="teacherList">${Utils.loading()}</div>
                            </div>
                        </div>

                        <div class="col-lg-8 col-xl-9">
                            <div class="card border-0 shadow-sm teacher-chat-card">
                                <div class="card-header bg-white py-3 d-flex align-items-center gap-2">
                                    <span class="teacher-avatar" id="teacherAvatar"><i class="bi bi-person-badge"></i></span>
                                    <div class="min-w-0">
                                        <div class="fw-semibold" id="teacherName">选择一位老师</div>
                                        <div class="small text-secondary text-truncate" id="teacherDesc">九大学科，各有专长</div>
                                    </div>
                                    <span class="badge text-bg-success-subtle text-success-emphasis ms-auto">在线</span>
                                </div>
                                <div class="card-body d-flex flex-column p-0">
                                    <div class="chat-messages p-3" id="teacherMessages" aria-live="polite"></div>
                                    <div class="border-top p-3">
                                        <div id="teacherImage" class="mb-2"></div>
                                        <form id="teacherForm" class="d-flex align-items-end gap-2">
                                            <div class="flex-grow-1">
                                                <textarea id="teacherInput" class="form-control chat-input" rows="2" maxlength="2000"
                                                          placeholder="Enter 发送，Shift + Enter 换行" disabled></textarea>
                                            </div>
                                            <button class="btn btn-primary" id="teacherSend" type="submit" disabled>
                                                <i class="bi bi-send me-1"></i>发送
                                            </button>
                                        </form>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>`;

                const TEACHER_META = {
                    chinese: { desc: '诗词、阅读与写作', tint: '#c0392b' },
                    math: { desc: '逻辑、题型与解题', tint: '#0071e3' },
                    english: { desc: '词汇、语法与听说', tint: '#0a84ff' },
                    physics: { desc: '概念、实验与建模', tint: '#5e5ce6' },
                    chemistry: { desc: '方程式与实验', tint: '#248a3d' },
                    biology: { desc: '生命观念与图表', tint: '#30b06b' },
                    geography: { desc: '地图、区域与时事', tint: '#b26a00' },
                    history: { desc: '时间线、因果与史料', tint: '#8e5a3a' },
                    politics: { desc: '概念、时政与答题', tint: '#6f42c1' }
                };

                const listEl = container.querySelector('#teacherList');
                const messagesEl = container.querySelector('#teacherMessages');
                const form = container.querySelector('#teacherForm');
                const input = container.querySelector('#teacherInput');
                const sendButton = container.querySelector('#teacherSend');
                const clearButton = container.querySelector('#teacherNewChat');
                const avatarEl = container.querySelector('#teacherAvatar');
                const nameEl = container.querySelector('#teacherName');
                const descEl = container.querySelector('#teacherDesc');

                let teachers = [];
                let currentTeacher = null;
                let streaming = false;
                let active = true;
                let controller = null;

                Router.addCleanup(() => {
                    active = false;
                    if (controller) controller.abort();
                });

                function sessionKey(subject) {
                    return 'teacherSession:' + subject;
                }

                function scrollToBottom() {
                    messagesEl.scrollTop = messagesEl.scrollHeight;
                }

                function appendMessage(role, text, rich) {
                    const row = document.createElement('div');
                    row.className = `chat-row ${role === 'user' ? 'chat-row-user' : 'chat-row-assistant'}`;

                    const meta = document.createElement('div');
                    meta.className = 'chat-meta';
                    meta.innerHTML = role === 'user'
                        ? '<i class="bi bi-person"></i> 我'
                        : `<i class="bi bi-person-badge"></i> ${Utils.escapeHtml(currentTeacher ? currentTeacher.name : 'AI 教师')}`;

                    const bubble = document.createElement('div');
                    bubble.className = `chat-bubble ${role === 'user' ? 'chat-bubble-user' : 'chat-bubble-assistant'}`;

                    const content = document.createElement('div');
                    content.className = 'chat-text';
                    if (rich && role !== 'user') {
                        content.classList.add('rich-content');
                        content.innerHTML = Utils.renderRich(text);
                        Utils.renderMath(content);
                    } else {
                        content.textContent = text || '';
                    }

                    bubble.appendChild(content);
                    row.append(meta, bubble);
                    messagesEl.appendChild(row);
                    scrollToBottom();
                    return content;
                }

                function showWelcome(teacher) {
                    const desc = (TEACHER_META[teacher.id] || {}).desc || '';
                    const intro = desc ? `我擅长${desc}。` : '';
                    appendMessage('assistant', `你好，我是${teacher.name}。${intro}有什么问题尽管问我，我们一起把它弄懂。`);
                }

                function setStreaming(state) {
                    streaming = state;
                    sendButton.disabled = state;
                    sendButton.innerHTML = state
                        ? '<span class="spinner-border spinner-border-sm me-1"></span>回复中'
                        : '<i class="bi bi-send me-1"></i>发送';
                }

                const drafts = new Map();
                const images = bindQuestionImage(container.querySelector('#teacherImage'), (_, text) => {
                    const draft = [input.value, text].filter(Boolean).join('\n');
                    if (draft.length > input.maxLength) return '题目过长，请分段拍摄。';
                    input.value = draft;
                    input.focus();
                    return '已填入题目，请核对后发送。';
                }, () => !currentTeacher || streaming);

                async function selectTeacher(teacher) {
                    images.reset();
                    if (currentTeacher) drafts.set(currentTeacher.id, input.value);
                    input.value = drafts.get(teacher.id) || '';
                    if (controller) {
                        controller.abort();
                        controller = null;
                        setStreaming(false);
                    }
                    currentTeacher = teacher;
                    localStorage.setItem('teacherLastSubject', teacher.id);

                    avatarEl.textContent = teacher.avatar || '👨‍🏫';
                    avatarEl.style.color = (TEACHER_META[teacher.id] || {}).tint || '#0071e3';
                    nameEl.textContent = teacher.name;
                    descEl.textContent = (TEACHER_META[teacher.id] || {}).desc || '学科辅导';
                    input.disabled = false;
                    sendButton.disabled = false;

                    listEl.querySelectorAll('[data-teacher]').forEach(item => {
                        item.classList.toggle('active', item.dataset.teacher === teacher.id);
                    });

                    messagesEl.innerHTML = '';
                    const sessionId = localStorage.getItem(sessionKey(teacher.id));
                    if (!sessionId) {
                        showWelcome(teacher);
                        return;
                    }

                    messagesEl.innerHTML = Utils.loading('正在加载对话...');
                    try {
                        const response = await aiTeachersAPI.getHistory(teacher.id, sessionId);
                        if (!active || currentTeacher.id !== teacher.id) return;
                        const items = (response && response.data) || [];
                        messagesEl.innerHTML = '';
                        if (!items.length) {
                            showWelcome(teacher);
                            return;
                        }
                        items.forEach(item => {
                            if (item.message) appendMessage('user', item.message);
                            if (item.response) appendMessage('assistant', item.response, true);
                        });
                    } catch (err) {
                        if (!active || currentTeacher.id !== teacher.id) return;
                        messagesEl.innerHTML = '';
                        showWelcome(teacher);
                    }
                }

                async function sendMessage() {
                    const text = input.value.trim();
                    if (!text || !currentTeacher || streaming || images.pending()) return;

                    const subject = currentTeacher.id;
                    input.value = '';
                    appendMessage('user', text);
                    const contentEl = appendMessage('assistant', '正在思考…');
                    contentEl.classList.add('text-secondary');

                    setStreaming(true);
                    let firstChunk = true;
                    const sessionId = localStorage.getItem(sessionKey(subject));
                    controller = new AbortController();

                    try {
                        await aiTeachersAPI.chatStream(subject, text, sessionId, {
                            signal: controller.signal,
                            onChunk(chunk) {
                                if (!active || currentTeacher.id !== subject) return;
                                if (firstChunk) {
                                    contentEl.textContent = '';
                                    contentEl.classList.remove('text-secondary');
                                    firstChunk = false;
                                }
                                contentEl.textContent += chunk;
                                scrollToBottom();
                            },
                            onDone(payload) {
                                if (!active || currentTeacher.id !== subject) return;
                                if (payload && payload.session_id) {
                                    localStorage.setItem(sessionKey(subject), payload.session_id);
                                }
                                const plain = contentEl.textContent;
                                if (plain && plain.indexOf('正在思考') !== 0) {
                                    contentEl.classList.add('rich-content');
                                    contentEl.innerHTML = Utils.renderRich(plain);
                                    Utils.renderMath(contentEl);
                                    scrollToBottom();
                                }
                            }
                        });

                        if (active && firstChunk) {
                            contentEl.textContent = '（暂时没有收到回复，请稍后再试）';
                        }
                    } catch (err) {
                        if (err && err.name === 'AbortError') return;
                        if (!active) return;
                        contentEl.classList.remove('text-secondary');
                        contentEl.classList.add('text-danger');
                        contentEl.textContent = `回复失败：${err.message || '请稍后再试'}`;
                        Utils.toast(friendlyError(err.message), 'danger');
                    } finally {
                        controller = null;
                        if (active) setStreaming(false);
                    }
                }

                function renderTeachers() {
                    if (!teachers.length) {
                        listEl.innerHTML = Utils.empty('people', '暂无教师数据');
                        return;
                    }
                    listEl.innerHTML = teachers.map(teacher => {
                        const meta = TEACHER_META[teacher.id] || {};
                        return `<button class="teacher-item" type="button" data-teacher="${teacher.id}">
                            <span class="teacher-avatar" style="color:${meta.tint || '#0071e3'}">${Utils.escapeHtml(teacher.avatar || '👨‍🏫')}</span>
                            <span class="teacher-info">
                                <span class="teacher-name">${Utils.escapeHtml(teacher.name)}</span>
                                <span class="teacher-desc">${Utils.escapeHtml(meta.desc || '学科辅导')}</span>
                            </span>
                            <i class="bi bi-chevron-right teacher-chevron"></i>
                        </button>`;
                    }).join('');

                    listEl.querySelectorAll('[data-teacher]').forEach(button => {
                        button.addEventListener('click', () => {
                            const teacher = teachers.find(item => item.id === button.dataset.teacher);
                            if (teacher) selectTeacher(teacher);
                        });
                    });

                    const lastSubject = localStorage.getItem('teacherLastSubject');
                    const initial = teachers.find(item => item.id === lastSubject) || teachers[0];
                    selectTeacher(initial);
                }

                form.addEventListener('submit', event => {
                    event.preventDefault();
                    sendMessage();
                });

                input.addEventListener('keydown', event => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
                        event.preventDefault();
                        form.requestSubmit();
                    }
                });

                clearButton.addEventListener('click', () => {
                    images.reset();
                    if (!currentTeacher) return;
                    localStorage.removeItem(sessionKey(currentTeacher.id));
                    if (controller) {
                        controller.abort();
                        controller = null;
                    }
                    setStreaming(false);
                    messagesEl.innerHTML = '';
                    showWelcome(currentTeacher);
                    Utils.toast('已开始新对话', 'success');
                });

                try {
                    const response = await aiTeachersAPI.getTeachers();
                    if (!active) return;
                    teachers = (response && response.data) || [];
                    renderTeachers();
                } catch (err) {
                    listEl.innerHTML = Utils.errorBlock(err.message);
                }
            }
        },

        /* ------------------------------ 拍照搜题 ------------------------------ */
        'photo-search': {
            render(container) {
                const endpoint = '/api/v1/questions/photos';
                let pending = Promise.resolve();
                let revision = 0;
                container.innerHTML = `
                    ${pageHeader('拍照搜题', '拍下题目，查看解析，把难题留给下次复习。', '<button class="btn btn-outline-primary" id="photoHistory" aria-expanded="false" aria-controls="historyList"><i class="bi bi-clock-history me-1"></i>历史</button>')}
                    <div id="historyList" class="card mb-3 p-3" hidden></div>
                    <div class="card border-0 shadow-sm mb-3 p-4" id="dropZone">
                        <div class="scan-symbol"><i class="bi bi-camera"></i></div>
                        <h2 class="h5 fw-bold">拍照或拖入一道题</h2>
                        <p class="small text-secondary">让题干和图表完整入镜，识别后自动展示解析</p>
                        <div id="photoTools"></div>
                        <small class="text-secondary">支持 JPG、PNG、WebP、GIF，最大 8 MB</small>
                        <a class="small mt-2" href="#questions/new">手动录题</a>
                    </div>
                    <div id="photoOutput"></div>`;
                const list = container.querySelector('#historyList');
                const toggle = container.querySelector('#photoHistory');
                const output = container.querySelector('#photoOutput');
                const zone = container.querySelector('#dropZone');
                function show(item) {
                    list.hidden = true;
                    toggle.setAttribute('aria-expanded','false');
                    lastPhotoResult = item;
                    Pages.photoResult.render(output);
                    output.scrollIntoView({block:'nearest'});
                }
                const tools = bindQuestionImage(zone.querySelector('#photoTools'), (data, text) => {
                    const item = {data, text};
                    pending = window.API.api.post(endpoint, {text, analysis: data.ai_analysis || ''})
                        .then(record => { item.id = record.id; })
                        .catch(() => Utils.toast('本次解析未存入历史，请保留当前页面。', 'warning'));
                    show(item);
                });
                output.addEventListener('saved', event => {
                    const item = event.detail;
                    pending = pending.then(() => {
                        if (item.id) return window.API.api.put(endpoint + '/' + item.id + '/wrong/' + item.questionId);
                    }).catch(() => Utils.toast('错题已保存，历史关联未更新。', 'warning'));
                });
                zone.ondragover = e => e.preventDefault();
                zone.ondrop = e => {
                    e.preventDefault();
                    tools.search(e.dataTransfer.files[0]);
                };
                toggle.onclick = async () => {
                    const current = ++revision;
                    list.hidden = !list.hidden;
                    toggle.setAttribute('aria-expanded', String(!list.hidden));
                    if (list.hidden) return;
                    list.textContent = '正在读取历史…';
                    try {
                        await pending;
                        const {data} = await window.API.api.get(endpoint);
                        if (current !== revision || !list.isConnected) return;
                        list.innerHTML = '<h2 class="h6 fw-bold">最近搜过的题</h2>';
                        if (!data.length) {
                            list.append('还没有记录。首次识别后，题干和解析将保存在这里。');
                            return;
                        }
                        const filter = document.createElement('input');
                        filter.type = 'search';
                        filter.className = 'form-control mb-2';
                        filter.placeholder = '在最近 30 道题中搜索';
                        filter.setAttribute('aria-label', '搜索题干');
                        list.append(filter);
                        const rows = data.map(item => {
                            const row = document.createElement('button');
                            row.className = 'photo-row';
                            const name = document.createElement('span');
                            name.className = 'text-truncate';
                            name.textContent = item.text;
                            const meta = document.createElement('small');
                            meta.textContent = (item.questionId ? '已入错题本 · ' : '') +
                                new Date(item.time).toLocaleString('zh-CN', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
                            row.append(name, meta);
                            row.onclick = () => { tools.reset(); show(item); };
                            list.append(row);
                            return row;
                        });
                        const empty = document.createElement('small');
                        empty.textContent = '没有匹配的题目，试试其他关键词。';
                        empty.hidden = true;
                        list.append(empty);
                        filter.oninput = () => {
                            rows.forEach(row => row.hidden = !row.firstChild.textContent.toLowerCase().includes(filter.value.trim().toLowerCase()));
                            empty.hidden = rows.some(row => !row.hidden);
                        };
                    } catch {
                        if (current === revision) list.textContent = '读取失败，请关闭历史后重新打开。';
                    }
                };
            }
        },

        photoResult: {
            render(container) {
                const result = lastPhotoResult;
                const data = result ? result.data : null;
                const analysis = data ? data.ai_analysis || '' : '';
                const questionText = result?.text || (data ? Utils.extractQuestionText(data) : '');
                const canSave = questionText && !analysis.includes('未识别到题目');
                const isVision = data && data.source === 'qwen-vl';
                container.innerHTML = `<div class="container-fluid px-0">
                    <h2 class="h5">搜题结果</h2>
                    <div class="card border-0 shadow-sm"><div class="card-body">
                        ${data ? `
                            ${canSave || result.questionId ? `<div class="mb-4">
                                <label class="form-label fw-bold" for="photoQuestionText">${result.questionId ? '已保存的题干' : '核对题干'}</label>
                                <textarea class="form-control" id="photoQuestionText" rows="4" ${result.questionId ? 'readonly' : ''}>${Utils.escapeHtml(result.questionText ?? questionText)}</textarea>
                            </div>` : !isVision ? `<h2 class="h6 fw-bold">识别文字</h2>
                                <pre class="pre-wrap bg-body-tertiary rounded-3 p-3">${Utils.escapeHtml(data.ocr_text || '未识别到文字')}</pre>` : ''}
                            <h2 class="h6 fw-bold">AI 解析
                                ${isVision ? `<span class="badge text-bg-primary ms-2">${Utils.escapeHtml(data.model || '视觉模型')}</span>` : ''}
                            </h2>
                            <div class="rich-content bg-body-tertiary rounded-3 p-3">${Utils.renderRich(analysis || '暂无解析')}</div>
                            <div class="alert alert-danger mt-3 d-none" id="photoSaveError" role="alert"></div>
                            <div class="d-flex flex-wrap gap-2 mt-3">
                                ${result.questionId ? `<a class="btn btn-outline-primary" href="#questions/detail/${encodeURIComponent(result.questionId)}">查看已保存的错题</a>`
                                    : canSave ? '<button class="btn btn-primary" id="photoAddWrong" type="button">加入错题本</button>' : ''}
                                <a class="btn btn-outline-secondary" href="#questions/new">手动录题</a>
                            </div>` : Utils.empty('image', '还没有搜题结果，请先上传题图')}
                    </div></div>
                </div>`;
                Utils.renderMath(container);

                const button = container.querySelector('#photoAddWrong');
                if (!button) return;
                const editor = container.querySelector('#photoQuestionText');
                const error = container.querySelector('#photoSaveError');

                const showSaveResult = async pendingSave => {
                    editor.readOnly = true;
                    setButtonLoading(button, true);
                    try {
                        const saved = await pendingSave;
                        if (!editor.isConnected) return;
                        Utils.toast(saved.message || '已加入错题本', 'success');
                        this.render(container);
                    } catch (err) {
                        if (!editor.isConnected) return;
                        error.textContent = friendlyError(err.message);
                        error.classList.remove('d-none');
                    } finally {
                        editor.readOnly = Boolean(result.questionId);
                        setButtonLoading(button, false);
                    }
                };

                editor.addEventListener('input', () => {
                    result.questionText = editor.value;
                    error.classList.add('d-none');
                });
                button.addEventListener('click', () => {
                    if (result.pendingSave) return;
                    error.classList.add('d-none');
                    const confirmedText = editor.value.trim();
                    if (!confirmedText) {
                        error.textContent = '请输入题目内容。';
                        error.classList.remove('d-none');
                        editor.focus();
                        return;
                    }

                    result.pendingSave = questionsAPI.createWrong({ question_text: confirmedText, analysis }).then(saved => {
                        result.questionText = saved.data.question_text;
                        result.questionId = saved.data.id;
                        container.dispatchEvent(new CustomEvent('saved', {detail: result}));
                        return saved;
                    }).finally(() => {
                        result.pendingSave = null;
                    });
                    showSaveResult(result.pendingSave);
                });
                if (result.pendingSave) showSaveResult(result.pendingSave);
            }
        },

        /* ------------------------------ 知识动画 ------------------------------ */
        animation: {
            async render(container) {
                const SUGGESTIONS = ['光合作用的过程', '勾股定理的证明', '水循环', '牛顿第二定律', '细胞分裂', '静夜思'];

                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('知识动画', '输入一个知识点，AI 为你生成一段可播放的教学动画', '', 'AI 创作')}
                    <div class="row g-4">
                        <div class="col-lg-4">
                            <div class="card border-0 shadow-sm">
                                <div class="card-body p-4">
                                    <div class="d-flex justify-content-between align-items-center">
                                        <label class="form-label fw-semibold" for="animTopic">想看懂哪个知识点？</label>
                                        <span class="small text-secondary" id="animCounter">0/120</span>
                                    </div>
                                    <textarea class="form-control" id="animTopic" rows="3" maxlength="120"
                                              placeholder="例如：光合作用的过程"></textarea>
                                    <div class="d-flex flex-wrap gap-2 mt-3" id="animChips">
                                        ${SUGGESTIONS.map(t => `<button type="button" class="anim-chip" data-topic="${Utils.escapeHtml(t)}">${Utils.escapeHtml(t)}</button>`).join('')}
                                    </div>
                                    <div class="d-flex gap-2 mt-4">
                                        <button class="btn-apple-primary flex-grow-1 justify-content-center" type="button" id="animGenerate">
                                            <span class="spinner-border spinner-border-sm me-2 d-none" data-loading></span>
                                            <i class="bi bi-stars"></i>生成动画
                                        </button>
                                        <button class="btn btn-outline-danger anim-cancel d-none" type="button" id="animCancel"
                                                title="停止生成" aria-label="停止生成">
                                            <i class="bi bi-stop-fill"></i>
                                        </button>
                                    </div>
                                    <div class="anim-status d-none mt-3" id="animStatus">
                                        <div class="d-flex justify-content-between align-items-center mb-1">
                                            <span class="small text-secondary" id="animStatusText">正在生成…</span>
                                            <span class="small fw-semibold" id="animPercent">0%</span>
                                        </div>
                                        <div class="progress" style="height:6px" role="progressbar" id="animProgress"
                                             aria-label="生成进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
                                            <div class="progress-bar progress-bar-striped progress-bar-animated"
                                                 id="animProgressBar" style="width:0%"></div>
                                        </div>
                                        <div class="d-flex justify-content-between mt-2">
                                            <span class="small text-secondary" id="animElapsed">已用 0 秒</span>
                                            <span class="small text-secondary" id="animChars">0 字符</span>
                                        </div>
                                    </div>
                                    <div class="anim-history mt-4">
                                        <div class="d-flex justify-content-between align-items-center mb-2">
                                            <span class="small fw-semibold text-secondary">最近生成</span>
                                            <span class="small text-secondary">点击可回看</span>
                                        </div>
                                        <div class="anim-history-list" id="animHistory"></div>
                                    </div>
                                    <p class="small text-secondary mt-3 mb-0">
                                        <i class="bi bi-info-circle me-1"></i>生成通常需要 20–60 秒，请保持页面打开。
                                    </p>
                                </div>
                            </div>
                        </div>
                        <div class="col-lg-8">
                            <div class="card border-0 shadow-sm overflow-hidden">
                                <div class="card-header bg-white py-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
                                    <div class="d-flex align-items-center gap-2 min-w-0">
                                        <span class="fw-semibold text-nowrap"><i class="bi bi-play-btn me-1 text-primary"></i>动画预览</span>
                                        <span class="anim-preview-topic d-none" id="animPreviewTopic"></span>
                                        <span class="badge text-bg-light d-none" id="animCachedBadge">
                                            <i class="bi bi-database-check me-1"></i>已缓存
                                        </span>
                                    </div>
                                    <div class="d-flex gap-2">
                                        <button class="btn btn-sm btn-outline-secondary" type="button" id="animDownload" disabled>
                                            <i class="bi bi-download me-1"></i>下载
                                        </button>
                                        <button class="btn btn-sm btn-outline-secondary" type="button" id="animRestart" disabled>
                                            <i class="bi bi-arrow-counterclockwise me-1"></i>重播
                                        </button>
                                        <button class="btn btn-sm btn-outline-secondary" type="button" id="animFullscreen" disabled>
                                            <i class="bi bi-arrows-fullscreen me-1"></i>全屏
                                        </button>
                                    </div>
                                </div>
                                <div class="anim-stage" id="animStage">
                                    ${Utils.empty('film', '输入知识点并点击生成，动画会在这里播放')}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>`;

                const topicEl = container.querySelector('#animTopic');
                const counterEl = container.querySelector('#animCounter');
                const chipsEl = container.querySelector('#animChips');
                const generateBtn = container.querySelector('#animGenerate');
                const cancelBtn = container.querySelector('#animCancel');
                const statusEl = container.querySelector('#animStatus');
                const statusTextEl = container.querySelector('#animStatusText');
                const progressEl = container.querySelector('#animProgress');
                const progressBarEl = container.querySelector('#animProgressBar');
                const percentEl = container.querySelector('#animPercent');
                const elapsedEl = container.querySelector('#animElapsed');
                const charsEl = container.querySelector('#animChars');
                const stageEl = container.querySelector('#animStage');
                const fullscreenBtn = container.querySelector('#animFullscreen');
                const restartBtn = container.querySelector('#animRestart');
                const downloadBtn = container.querySelector('#animDownload');
                const previewTopicEl = container.querySelector('#animPreviewTopic');
                const cachedBadgeEl = container.querySelector('#animCachedBadge');
                const historyEl = container.querySelector('#animHistory');

                const EXPECTED_CHARS = 14000;
                let active = true;
                let controller = null;
                let frameEl = null;
                let records = [];          // 服务端缓存的历史记录 {id, topic, created_at}
                let pendingTopic = '';     // 当前正在生成的主题（乐观占位）
                let viewingRecordId = null; // 当前正在回看的历史记录 ID
                let currentHtml = '';      // 当前预览的 HTML，用于重播
                let currentTopic = '';
                let currentCached = false;
                let generating = false;
                let cancelled = false;
                let progressTimer = null;
                let startedAt = 0;
                const htmlCache = new Map();

                // 模型可能返回 Markdown 围栏或解释文字，这里只截取完整 HTML
                function extractHtml(raw) {
                    let text = String(raw || '').trim();
                    const fence = text.match(/```(?:html)?\s*([\s\S]*?)```/i);
                    if (fence) text = fence[1].trim();
                    const start = text.search(/<!DOCTYPE html|<html[\s>]/i);
                    if (start > 0) text = text.slice(start);
                    const end = text.toLowerCase().lastIndexOf('</html>');
                    if (end !== -1) text = text.slice(0, end + 7);
                    return text;
                }

                function resetStage() {
                    if (frameEl) {
                        frameEl.remove();
                        frameEl = null;
                    }
                    currentHtml = '';
                    currentTopic = '';
                    currentCached = false;
                    viewingRecordId = null;
                    stageEl.classList.remove('is-generating');
                    stageEl.innerHTML = Utils.empty('film', '输入知识点并点击生成，动画会在这里播放');
                    previewTopicEl.textContent = '';
                    previewTopicEl.classList.add('d-none');
                    cachedBadgeEl.classList.add('d-none');
                    fullscreenBtn.disabled = true;
                    restartBtn.disabled = true;
                    downloadBtn.disabled = true;
                }

                function setProgress(value) {
                    const percent = Math.max(0, Math.min(100, Math.round(value)));
                    progressBarEl.style.width = percent + '%';
                    progressEl.setAttribute('aria-valuenow', String(percent));
                    percentEl.textContent = percent + '%';
                }

                function startClock() {
                    startedAt = Date.now();
                    setProgress(0);
                    elapsedEl.textContent = '已用 0 秒';
                    stopClock();
                    progressTimer = setInterval(() => {
                        elapsedEl.textContent = `已用 ${Math.floor((Date.now() - startedAt) / 1000)} 秒`;
                    }, 1000);
                }

                function stopClock() {
                    if (progressTimer) {
                        clearInterval(progressTimer);
                        progressTimer = null;
                    }
                }

                // 乐观更新：点击后立即展示本次知识点，不等后端返回
                function showPending(topic) {
                    resetStage();
                    stageEl.classList.add('is-generating');
                    stageEl.innerHTML = `<div class="anim-pending">
                        <span class="spinner-border text-primary" role="status" aria-hidden="true"></span>
                        <p class="anim-pending-title">${Utils.escapeHtml(topic)}</p>
                        <p class="anim-pending-sub">正在生成动画，请稍候…</p>
                    </div>`;
                }

                function showHtml(clean, topicText, cached) {
                    currentHtml = clean;
                    currentTopic = topicText || '';
                    currentCached = !!cached;
                    if (frameEl) {
                        frameEl.remove();
                        frameEl = null;
                    }
                    stageEl.classList.remove('is-generating');
                    stageEl.innerHTML = '';
                    frameEl = document.createElement('iframe');
                    frameEl.className = 'anim-frame';
                    frameEl.setAttribute('sandbox', 'allow-scripts');
                    frameEl.setAttribute('title', '知识动画预览');
                    frameEl.srcdoc = clean;
                    stageEl.appendChild(frameEl);

                    previewTopicEl.textContent = currentTopic;
                    previewTopicEl.classList.toggle('d-none', !currentTopic);
                    cachedBadgeEl.classList.toggle('d-none', !currentCached);
                    fullscreenBtn.disabled = false;
                    restartBtn.disabled = false;
                    downloadBtn.disabled = false;
                }

                function showError(message) {
                    if (frameEl) {
                        frameEl.remove();
                        frameEl = null;
                    }
                    currentHtml = '';
                    currentTopic = '';
                    currentCached = false;
                    viewingRecordId = null;
                    stageEl.classList.remove('is-generating');
                    stageEl.innerHTML = `<div class="anim-error">
                        <i class="bi bi-exclamation-triangle"></i>
                        <p class="anim-error-title">生成失败</p>
                        <p class="anim-error-sub">${Utils.escapeHtml(message)}</p>
                        <button type="button" class="btn btn-sm btn-outline-primary" id="animRetry">重新生成</button>
                    </div>`;
                    previewTopicEl.textContent = '';
                    previewTopicEl.classList.add('d-none');
                    cachedBadgeEl.classList.add('d-none');
                    fullscreenBtn.disabled = true;
                    restartBtn.disabled = true;
                    downloadBtn.disabled = true;
                    const retryBtn = stageEl.querySelector('#animRetry');
                    if (retryBtn) retryBtn.addEventListener('click', generate);
                }

                function renderHistory() {
                    const items = [];
                    if (pendingTopic) {
                        items.push(`<div class="anim-history-item is-pending">
                            <span class="anim-history-status"></span>
                            <span class="anim-history-body">
                                <span class="anim-history-title">${Utils.escapeHtml(pendingTopic)}</span>
                                <span class="anim-history-meta">生成中…</span>
                            </span>
                        </div>`);
                    }
                    records.forEach(record => {
                        items.push(`<div class="anim-history-item is-done" data-record-id="${record.id}"
                                        role="button" tabindex="0" aria-label="回看 ${Utils.escapeHtml(record.topic)}">
                            <span class="anim-history-status"></span>
                            <span class="anim-history-body">
                                <span class="anim-history-title">${Utils.escapeHtml(record.topic)}</span>
                                <span class="anim-history-meta">${Utils.escapeHtml(formatRecordTime(record.created_at))}</span>
                            </span>
                            <button type="button" class="anim-history-del" data-del-id="${record.id}"
                                    title="删除记录" aria-label="删除记录">
                                <i class="bi bi-x-lg"></i>
                            </button>
                        </div>`);
                    });
                    historyEl.innerHTML = items.length
                        ? items.join('')
                        : '<p class="small text-secondary mb-0">还没有生成记录</p>';
                }

                function formatRecordTime(value) {
                    const text = Utils.formatDateTime(value);
                    return text.length >= 16 ? text.slice(5) : text;
                }

                async function loadHistory() {
                    try {
                        const response = await animationAPI.list(10);
                        if (!active) return;
                        records = (response && response.data) || [];
                    } catch (err) {
                        if (!active) return;
                        records = [];
                    }
                    renderHistory();
                }

                async function generate() {
                    const topic = topicEl.value.trim();
                    if (topic.length < 2) {
                        Utils.toast('请先输入一个知识点', 'warning');
                        topicEl.focus();
                        return;
                    }
                    if (controller) controller.abort();
                    controller = new AbortController();
                    const currentController = controller;
                    cancelled = false;
                    generating = true;
                    viewingRecordId = null;

                    // 乐观更新：立即把本次任务显示在列表和舞台
                    pendingTopic = topic;
                    renderHistory();
                    showPending(topic);

                    statusEl.classList.remove('d-none');
                    statusTextEl.textContent = `正在生成《${topic}》…`;
                    charsEl.textContent = '0 字符';
                    startClock();
                    cancelBtn.classList.remove('d-none');
                    generateBtn.disabled = true;
                    setButtonLoading(generateBtn, true);

                    let html = '';
                    try {
                        await animationAPI.generateStream(topic, {
                            signal: controller.signal,
                            onChunk(token) {
                                if (!active) return;
                                html += token;
                                charsEl.textContent = `${html.length} 字符`;
                                setProgress(Math.min(96, (html.length / EXPECTED_CHARS) * 100));
                            }
                        });
                        if (!active || controller !== currentController) return;
                        const clean = extractHtml(html);
                        if (!clean) throw new Error('生成结果为空，请重试');

                        stopClock();
                        setProgress(100);
                        statusTextEl.textContent = '正在渲染动画…';
                        charsEl.textContent = `${html.length} 字符`;
                        showHtml(clean, topic, true);

                        // 后端已缓存本次结果，拉取最新历史拿真实记录 ID
                        pendingTopic = '';
                        await loadHistory();
                        statusTextEl.textContent = '生成完成';
                        Utils.toast('动画生成完成，已加入历史记录', 'success');
                        setTimeout(() => {
                            if (!generating) statusEl.classList.add('d-none');
                        }, 900);
                    } catch (err) {
                        if (!active) return;
                        if (err && err.name === 'AbortError') {
                            if (cancelled && controller === currentController) {
                                stopClock();
                                statusEl.classList.add('d-none');
                                pendingTopic = '';
                                renderHistory();
                                resetStage();
                                Utils.toast('已停止生成', 'warning');
                            }
                            return;
                        }
                        if (controller !== currentController) return;
                        stopClock();
                        statusEl.classList.add('d-none');
                        pendingTopic = '';
                        renderHistory();
                        showError(friendlyError(err.message));
                        Utils.toast(friendlyError(err.message), 'danger');
                    } finally {
                        if (active && controller === currentController) {
                            generating = false;
                            cancelBtn.classList.add('d-none');
                            setButtonLoading(generateBtn, false);
                            generateBtn.disabled = false;
                        }
                    }
                }

                async function removeRecord(id, button) {
                    if (!id) return;
                    if (button) button.disabled = true;
                    try {
                        await animationAPI.remove(id);
                        htmlCache.delete(id);
                        records = records.filter(record => record.id !== id);
                        if (viewingRecordId === id) {
                            resetStage();
                            statusEl.classList.add('d-none');
                        }
                        renderHistory();
                        Utils.toast('已删除该记录', 'success');
                    } catch (err) {
                        if (button) button.disabled = false;
                        Utils.toast(friendlyError(err.message), 'danger');
                    }
                }

                generateBtn.addEventListener('click', generate);
                cancelBtn.addEventListener('click', () => {
                    if (controller) {
                        cancelled = true;
                        controller.abort();
                    }
                });
                topicEl.addEventListener('input', () => {
                    counterEl.textContent = `${topicEl.value.length}/120`;
                });
                topicEl.addEventListener('keydown', event => {
                    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') generate();
                });
                chipsEl.addEventListener('click', event => {
                    const chip = event.target.closest('.anim-chip');
                    if (!chip) return;
                    topicEl.value = chip.dataset.topic || '';
                    counterEl.textContent = `${topicEl.value.length}/120`;
                    topicEl.focus();
                });
                restartBtn.addEventListener('click', () => {
                    if (!currentHtml) return;
                    showHtml(currentHtml, currentTopic, currentCached);
                });
                downloadBtn.addEventListener('click', () => {
                    if (!currentHtml) return;
                    const blob = new Blob([currentHtml], { type: 'text/html;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    const safeName = (currentTopic || '知识动画').replace(/[\\/:*?"<>|]/g, '_');
                    link.href = url;
                    link.download = `${safeName}.html`;
                    document.body.appendChild(link);
                    link.click();
                    link.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                });
                fullscreenBtn.addEventListener('click', () => {
                    if (stageEl.requestFullscreen) stageEl.requestFullscreen();
                });

                historyEl.addEventListener('click', async event => {
                    const delBtn = event.target.closest('.anim-history-del');
                    if (delBtn) {
                        event.stopPropagation();
                        await removeRecord(Number(delBtn.dataset.delId), delBtn);
                        return;
                    }

                    const item = event.target.closest('.anim-history-item');
                    if (!item || !item.dataset.recordId) return;
                    const record = records.find(entry => String(entry.id) === item.dataset.recordId);
                    if (!record) return;

                    topicEl.value = record.topic;
                    counterEl.textContent = `${record.topic.length}/120`;
                    statusEl.classList.add('d-none');
                    viewingRecordId = record.id;

                    const cached = htmlCache.get(record.id);
                    if (cached) {
                        showHtml(cached, record.topic, true);
                        return;
                    }

                    item.classList.add('is-loading');
                    try {
                        const response = await animationAPI.get(record.id);
                        const html = response && response.data && response.data.html_content;
                        if (!html) throw new Error('该记录没有可播放的内容');
                        htmlCache.set(record.id, html);
                        if (active) showHtml(html, record.topic, true);
                    } catch (err) {
                        if (active) Utils.toast(friendlyError(err.message), 'danger');
                    } finally {
                        item.classList.remove('is-loading');
                    }
                });

                historyEl.addEventListener('keydown', event => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    const item = event.target.closest('.anim-history-item.is-done');
                    if (!item) return;
                    event.preventDefault();
                    item.click();
                });

                renderHistory();
                loadHistory();

                Router.addCleanup(() => {
                    active = false;
                    stopClock();
                    if (controller) controller.abort();
                });
            }
        },

        /* ------------------------------ 资源详情 ------------------------------ */
        'resource-detail': {
            async render(container, resourceId) {
                container.innerHTML = `<div class="container-fluid px-0">${Utils.loading('正在加载资源...')}</div>`;

                let resource;
                try {
                    const result = await resourcesAPI.getResource(resourceId);
                    resource = result.data || result;
                } catch (err) {
                    container.innerHTML = `<div class="container-fluid px-0">
                        ${pageHeader('资源详情', '没有找到这条学习资源', '<a class="btn btn-outline-secondary btn-sm" href="#resources"><i class="bi bi-arrow-left me-1"></i>返回资源库</a>', '资源库')}
                        ${Utils.errorBlock(friendlyError(err.message))}
                    </div>`;
                    return;
                }

                if (!resource) {
                    container.innerHTML = `<div class="container-fluid px-0">
                        ${pageHeader('资源详情', '资源不存在或已被删除', '<a class="btn btn-outline-secondary btn-sm" href="#resources"><i class="bi bi-arrow-left me-1"></i>返回资源库</a>', '资源库')}
                    </div>`;
                    return;
                }

                const TYPE_LABELS = {
                    video: '视频', document: '文档', article: '文章',
                    exercise: '练习', course: '课程', image: '图片'
                };
                const typeLabel = TYPE_LABELS[resource.resource_type] || resource.resource_type || '资源';
                const externalUrl = /^https?:\/\//i.test(resource.content_url || '') ? resource.content_url : '';
                const attachmentUrl = /^(https?:\/\/|\/)/i.test(resource.attachment_url || '') ? resource.attachment_url : '';

                let contentHtml = '<p class="text-secondary mb-0">暂无正文内容。</p>';
                if (resource.content) {
                    contentHtml = window.DOMPurify
                        ? DOMPurify.sanitize(resource.content)
                        : Utils.escapeHtml(resource.content).replace(/\n/g, '<br>');
                }

                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('资源详情', resource.title || '未命名资源',
                        '<a class="btn btn-outline-secondary btn-sm" href="#resources"><i class="bi bi-arrow-left me-1"></i>返回资源库</a>',
                        '资源库')}
                    <div class="row g-4">
                        <div class="col-lg-8">
                            <div class="card border-0 shadow-sm">
                                <div class="card-body p-4">
                                    <div class="d-flex flex-wrap gap-2 mb-3">
                                        <span class="badge bg-primary-subtle text-primary-emphasis rounded-pill">${Utils.escapeHtml(typeLabel)}</span>
                                        ${resource.subject ? `<span class="badge text-bg-light">${Utils.escapeHtml(resource.subject)}</span>` : ''}
                                        ${difficultyBadge(resource.difficulty)}
                                        <span class="badge text-bg-light"><i class="bi bi-eye me-1"></i>${Utils.number(resource.view_count)}</span>
                                    </div>
                                    ${resource.description ? `<p class="text-secondary">${Utils.escapeHtml(resource.description)}</p>` : ''}
                                    <hr>
                                    <div class="rich-content">${contentHtml}</div>
                                </div>
                            </div>
                        </div>
                        <div class="col-lg-4">
                            <div class="card border-0 shadow-sm">
                                <div class="card-body p-4 d-grid gap-2">
                                    ${externalUrl ? `<a class="btn btn-primary" href="${Utils.escapeHtml(externalUrl)}" target="_blank" rel="noopener noreferrer"><i class="bi bi-play-circle me-1"></i>去学习</a>` : ''}
                                    ${attachmentUrl ? `<a class="btn btn-outline-primary" href="${Utils.escapeHtml(attachmentUrl)}" target="_blank" rel="noopener noreferrer"><i class="bi bi-paperclip me-1"></i>查看附件</a>` : '<span class="small text-secondary">暂无附件</span>'}
                                    <a class="btn btn-outline-secondary" href="#resources"><i class="bi bi-grid me-1"></i>返回资源库</a>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>`;
            }
        },

        /* ------------------------------ 学习资源 ------------------------------ */
        resources: {
            async render(container) {
                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('学习资源', '精选学习资料，按学科与类型快速浏览', '', '资源库')}
                    <div class="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                        <div class="d-flex flex-wrap gap-2">
                            <select class="form-select form-select-sm" id="resourceSubject" style="width:auto" aria-label="按学科筛选">
                                <option value="">全部学科</option>
                                <option value="语文">语文</option>
                                <option value="数学">数学</option>
                                <option value="英语">英语</option>
                                <option value="物理">物理</option>
                                <option value="化学">化学</option>
                                <option value="生物">生物</option>
                                <option value="政治">政治</option>
                                <option value="历史">历史</option>
                                <option value="地理">地理</option>
                            </select>
                            <select class="form-select form-select-sm" id="resourceDifficulty" style="width:auto" aria-label="按难度筛选">
                                <option value="">全部难度</option>
                                <option value="easy">简单</option>
                                <option value="medium">中等</option>
                                <option value="hard">困难</option>
                            </select>
                            <select class="form-select form-select-sm" id="resourceSort" style="width:auto" aria-label="排序方式">
                                <option value="created_at:desc">最新发布</option>
                                <option value="view_count:desc">浏览量最高</option>
                                <option value="title:asc">标题 A-Z</option>
                            </select>
                        </div>
                        <span class="small text-secondary" id="resourceTotal"></span>
                    </div>
                    <div class="row g-4" id="resourceGrid">
                        <div class="col-12">${Utils.loading()}</div>
                    </div>
                    <div class="d-flex justify-content-center mt-4" id="resourcePager"></div>
                </div>`;

                const limit = 12;
                let page = 1;
                let active = true;

                const gridEl = container.querySelector('#resourceGrid');
                const pagerEl = container.querySelector('#resourcePager');
                const sortEl = container.querySelector('#resourceSort');
                const subjectEl = container.querySelector('#resourceSubject');
                const difficultyEl = container.querySelector('#resourceDifficulty');
                const totalEl = container.querySelector('#resourceTotal');

                Router.addCleanup(() => { active = false; });

                const TYPE_LABELS = {
                    video: '视频',
                    document: '文档',
                    article: '文章',
                    exercise: '练习',
                    course: '课程',
                    image: '图片'
                };

                function renderResourceCard(resource) {
                    const typeLabel = TYPE_LABELS[resource.resource_type] || resource.resource_type || '资源';
                    const description = resource.description
                        ? `<p class="small text-secondary mb-3 line-clamp-3">${Utils.escapeHtml(resource.description)}</p>`
                        : '<p class="small text-secondary mb-3">暂无简介</p>';
                    const externalUrl = /^https?:\/\//i.test(resource.content_url || '') ? resource.content_url : '';
                    const openLink = externalUrl
                        ? `<a class="btn btn-sm btn-outline-primary align-self-start mt-3"
                              href="${Utils.escapeHtml(externalUrl)}" target="_blank" rel="noopener noreferrer">
                              <i class="bi bi-play-circle me-1"></i>去学习
                           </a>`
                        : '';
                    return `<div class="col-md-6 col-xl-4">
                        <div class="card border-0 shadow-sm h-100 resource-card">
                            <div class="card-body d-flex flex-column">
                                <div class="d-flex justify-content-between align-items-start mb-2">
                                    <span class="badge bg-primary-subtle text-primary-emphasis rounded-pill">${Utils.escapeHtml(typeLabel)}</span>
                                    <span class="small text-secondary"><i class="bi bi-eye me-1"></i>${Utils.escapeHtml(String(Utils.number(resource.view_count)))}</span>
                                </div>
                                <h6 class="fw-bold text-break">
                                    <a class="text-reset text-decoration-none" href="#resource/${resource.id}">${Utils.escapeHtml(resource.title || '未命名资源')}</a>
                                </h6>
                                ${description}
                                <div class="d-flex flex-wrap gap-2 mb-3">
                                    ${resource.subject ? `<span class="badge text-bg-light">${Utils.escapeHtml(resource.subject)}</span>` : ''}
                                    ${difficultyBadge(resource.difficulty)}
                                </div>
                                <div class="mt-auto d-flex flex-wrap gap-2">
                                    <a class="btn btn-sm btn-primary" href="#resource/${resource.id}">
                                        <i class="bi bi-file-text me-1"></i>查看详情
                                    </a>
                                    ${openLink.replace('btn-outline-primary', 'btn-outline-secondary')}
                                </div>
                            </div>
                        </div>
                    </div>`;
                }

                function renderPager(total) {
                    const totalPages = Math.max(1, Math.ceil(total / limit));
                    pagerEl.innerHTML = `<div class="btn-group">
                        <button class="btn btn-outline-secondary" type="button" data-page="prev" ${page <= 1 ? 'disabled' : ''}>
                            <i class="bi bi-chevron-left"></i> 上一页
                        </button>
                        <button class="btn btn-outline-secondary" type="button" disabled>${page} / ${totalPages}</button>
                        <button class="btn btn-outline-secondary" type="button" data-page="next" ${page >= totalPages ? 'disabled' : ''}>
                            下一页 <i class="bi bi-chevron-right"></i>
                        </button>
                    </div>`;
                    pagerEl.querySelector('[data-page="prev"]').addEventListener('click', () => {
                        if (page > 1) loadResources(page - 1);
                    });
                    pagerEl.querySelector('[data-page="next"]').addEventListener('click', () => {
                        if (page < totalPages) loadResources(page + 1);
                    });
                }

                async function loadResources(targetPage) {
                    if (targetPage) page = targetPage;
                    gridEl.innerHTML = `<div class="col-12">${Utils.loading()}</div>`;
                    pagerEl.innerHTML = '';
                    try {
                        const sortParts = (sortEl && sortEl.value ? sortEl.value : 'created_at:desc').split(':');
                        const response = await resourcesAPI.getResources(page, limit, {
                            subject: subjectEl && subjectEl.value ? subjectEl.value : '',
                            difficulty: difficultyEl && difficultyEl.value ? difficultyEl.value : '',
                            sortBy: sortParts[0],
                            order: sortParts[1]
                        });
                        if (!active) return;
                        const data = (response && response.data) || {};
                        const list = data.resources || [];
                        totalEl.textContent = `共 ${Utils.number(data.total)} 条`;
                        if (!list.length) {
                            const filtered = (subjectEl && subjectEl.value) || (difficultyEl && difficultyEl.value);
                            gridEl.innerHTML = `<div class="col-12">${Utils.empty('collection', filtered ? '没有符合筛选条件的资源' : '暂无学习资源')}</div>`;
                            return;
                        }
                        gridEl.innerHTML = list.map(renderResourceCard).join('');
                        renderPager(Utils.number(data.total));
                    } catch (err) {
                        if (!active) return;
                        gridEl.innerHTML = `<div class="col-12">${Utils.errorBlock(err.message)}</div>`;
                    }
                }

                [sortEl, subjectEl, difficultyEl].forEach(element => {
                    if (element) element.addEventListener('change', () => loadResources(1));
                });

                loadResources(1);
            }
        },

        /* ------------------------------ 个人中心 ------------------------------ */
        'profile/files': {
            async render(container) {
                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('我的上传', '查看、下载和删除已上传的图片（仅本人可下载与删除）', '', '账户')}
                    <div class="card border-0 shadow-sm" id="profileUploadsCard">
                        <div class="card-header bg-white fw-semibold py-3 d-flex justify-content-between align-items-center">
                            <span><i class="bi bi-images me-1 text-primary"></i>我的上传</span>
                            <span class="badge text-bg-light" id="uploadCount">0</span>
                        </div>
                        <div class="card-body" id="uploadGallery">${Utils.loading()}</div>
                    </div>
                </div>`;

                const galleryEl = container.querySelector('#uploadGallery');
                const countEl = container.querySelector('#uploadCount');

                async function loadGallery() {
                    try {
                        const response = await uploadsAPI.listImages(1, 12);
                        const data = (response && response.data) || {};
                        const images = data.images || [];
                        countEl.textContent = String(Utils.number(data.total));
                        if (!images.length) {
                            galleryEl.innerHTML = Utils.empty('images', '还没有上传过图片');
                            return;
                        }
                        galleryEl.innerHTML = `<div class="upload-grid">
                            ${images.map(item => `<div class="upload-item">
                                <img src="${Utils.escapeHtml(item.thumbnail_url || item.url)}" alt="${Utils.escapeHtml(item.original_name || '图片')}" loading="lazy">
                                <button class="upload-download" type="button" data-download="${item.id}" data-name="${Utils.escapeHtml(item.original_name || '')}" title="下载原图">
                                    <i class="bi bi-download"></i>
                                </button>
                                <button class="upload-remove" type="button" data-delete="${item.id}" title="删除">
                                    <i class="bi bi-x-lg"></i>
                                </button>
                            </div>`).join('')}
                        </div>`;
                    } catch (err) {
                        galleryEl.innerHTML = Utils.errorBlock(err.message);
                    }
                }

                galleryEl.addEventListener('click', async event => {
                    const downloadBtn = event.target.closest('[data-download]');
                    if (downloadBtn) {
                        downloadBtn.disabled = true;
                        try {
                            await uploadsAPI.downloadImage(downloadBtn.dataset.download, downloadBtn.dataset.name);
                        } catch (err) {
                            Utils.toast(friendlyError(err.message), 'danger');
                        } finally {
                            downloadBtn.disabled = false;
                        }
                        return;
                    }

                    const btn = event.target.closest('[data-delete]');
                    if (!btn) return;
                    if (!window.confirm('确定删除这张图片吗？')) return;
                    btn.disabled = true;
                    try {
                        await uploadsAPI.deleteImage(btn.dataset.delete);
                        Utils.toast('已删除', 'success');
                        loadGallery();
                    } catch (err) {
                        btn.disabled = false;
                        Utils.toast(friendlyError(err.message), 'danger');
                    }
                });

                await loadGallery();
            }
        },

        profile: {
            async render(container) {
                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('个人资料', '管理头像、昵称与个人简介', '', '账户')}
                    <div class="row g-4">
                        <div class="col-lg-4">
                            <div class="card border-0 shadow-sm text-center">
                                <div class="card-body p-4">
                                    <div class="profile-avatar mx-auto mb-3" id="profileAvatar"><i class="bi bi-person"></i></div>
                                    <input type="file" id="avatarInput" accept="image/jpeg,image/png,image/webp,image/gif" class="d-none">
                                    <button class="btn btn-sm btn-outline-primary" type="button" id="avatarUploadBtn">
                                        <span class="spinner-border spinner-border-sm me-1 d-none" data-loading></span>
                                        <i class="bi bi-camera me-1"></i>更换头像
                                    </button>
                                    <h2 class="h5 fw-bold mt-3 mb-1" id="profileName">加载中...</h2>
                                    <p class="text-secondary small mb-0" id="profileEmail">—</p>
                                    <button class="btn btn-outline-danger w-100 mt-4" type="button" data-action="logout">
                                        <i class="bi bi-box-arrow-right me-1"></i>退出登录
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div class="col-lg-8">
                            <div class="card border-0 shadow-sm">
                                <div class="card-header bg-white fw-semibold py-3">
                                    <i class="bi bi-person-vcard me-1 text-primary"></i>账户信息
                                </div>
                                <div class="card-body" id="profileInfo">${Utils.loading()}</div>
                            </div>


                        </div>
                    </div>
                </div>`;

                const avatarEl = container.querySelector('#profileAvatar');
                const avatarInput = container.querySelector('#avatarInput');
                const avatarBtn = container.querySelector('#avatarUploadBtn');
                const nameEl = container.querySelector('#profileName');
                const emailEl = container.querySelector('#profileEmail');
                const infoEl = container.querySelector('#profileInfo');
                container.querySelector('[data-action="logout"]').addEventListener('click', () => {
                    if (window.confirm('确定要退出登录吗？')) Auth.logout();
                });

                function paintAvatar(profile) {
                    const name = profile.nickname || profile.username || 'U';
                    if (profile.avatar) {
                        avatarEl.innerHTML = `<img src="${Utils.escapeHtml(profile.avatar)}" alt="头像">`;
                    } else {
                        avatarEl.textContent = (name.charAt(0) || 'U').toUpperCase();
                    }
                }

                avatarBtn.addEventListener('click', () => avatarInput.click());

                avatarInput.addEventListener('change', async () => {
                    const file = avatarInput.files && avatarInput.files[0];
                    avatarInput.value = '';
                    if (!file) return;
                    if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
                        Utils.toast('仅支持 JPG / PNG / WebP / GIF 图片', 'danger');
                        return;
                    }
                    if (file.size > 8 * 1024 * 1024) {
                        Utils.toast('图片过大，请压缩到 8MB 以内', 'danger');
                        return;
                    }
                    setButtonLoading(avatarBtn, true);
                    try {
                        const uploaded = await uploadsAPI.uploadImage(file);
                        const image = (uploaded && uploaded.data) || {};
                        if (!image.url) throw new Error('上传失败，请重试');
                        const profile = await authAPI.updateProfile({ avatar: image.url });
                        Auth.setUser(profile);
                        App.renderUser();
                        paintAvatar(profile);
                        Utils.toast('头像已更新', 'success');
                    } catch (err) {
                        Utils.toast(friendlyError(err.message), 'danger');
                    } finally {
                        setButtonLoading(avatarBtn, false);
                    }
                });

                try {
                    const profile = await authAPI.getProfile();
                    Auth.setUser(profile);
                    App.renderUser();

                    const name = profile.nickname || profile.username || '未命名用户';
                    paintAvatar(profile);
                    nameEl.textContent = name;
                    emailEl.textContent = profile.email || '未绑定邮箱';

                    if (profile.role === 'admin' && !container.querySelector('#adminEntry')) {
                        const adminEntry = document.createElement('a');
                        adminEntry.id = 'adminEntry';
                        adminEntry.className = 'btn btn-sm btn-outline-danger w-100 mt-3';
                        adminEntry.href = '/admin';
                        adminEntry.target = '_blank';
                        adminEntry.rel = 'noopener';
                        adminEntry.innerHTML = '<i class="bi bi-shield-lock me-1"></i>进入管理后台';
                        emailEl.insertAdjacentElement('afterend', adminEntry);
                    }

                    infoEl.innerHTML = `<div class="row g-3">
                        <div class="col-md-6">
                            <label class="form-label small text-secondary" for="profileNickname">昵称</label>
                            <input class="form-control" id="profileNickname" maxlength="50"
                                   value="${Utils.escapeHtml(profile.nickname || '')}" placeholder="给自己起个名字">
                        </div>
                        <div class="col-md-6">
                            <label class="form-label small text-secondary">用户名 / 邮箱</label>
                            <input class="form-control" value="${Utils.escapeHtml(profile.username || '')} · ${Utils.escapeHtml(profile.email || '未绑定')}" disabled>
                        </div>
                        <div class="col-12">
                            <label class="form-label small text-secondary" for="profileBio">个人简介</label>
                            <textarea class="form-control" id="profileBio" rows="3" maxlength="500"
                                      placeholder="介绍一下自己吧">${Utils.escapeHtml(profile.bio || '')}</textarea>
                        </div>
                        <div class="col-12 d-flex justify-content-between align-items-center">
                            <span class="small text-secondary">注册时间：${Utils.escapeHtml(Utils.formatDateTime(profile.created_at))}</span>
                            <button class="btn btn-primary" type="button" id="profileSaveBtn">
                                <span class="spinner-border spinner-border-sm me-1 d-none" data-loading></span>
                                保存资料
                            </button>
                        </div>
                    </div>`;

                    const saveBtn = infoEl.querySelector('#profileSaveBtn');
                    saveBtn.addEventListener('click', async () => {
                        const nickname = infoEl.querySelector('#profileNickname').value.trim();
                        const bio = infoEl.querySelector('#profileBio').value.trim();
                        if (!nickname) {
                            Utils.toast('昵称不能为空', 'danger');
                            return;
                        }
                        setButtonLoading(saveBtn, true);
                        try {
                            const updated = await authAPI.updateProfile({ nickname: nickname, bio: bio });
                            Auth.setUser(updated);
                            App.renderUser();
                            nameEl.textContent = updated.nickname || updated.username;
                            Utils.toast('资料已保存', 'success');
                        } catch (err) {
                            Utils.toast(friendlyError(err.message), 'danger');
                        } finally {
                            setButtonLoading(saveBtn, false);
                        }
                    });

                } catch (err) {
                    infoEl.innerHTML = Utils.errorBlock(err.message);
                }
            }
        },

        /* ------------------------------ 坐姿历史 ------------------------------ */
        'health/history': {
            async render(container) {
                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('坐姿记录', '按时间倒序展示最近的坐姿检测记录',
                        '<a class="btn btn-outline-secondary btn-sm" href="#health"><i class="bi bi-arrow-left me-1"></i>返回坐姿检测</a>',
                        '健康守护')}
                    <div class="row g-3 mb-4" id="healthHistoryStats">${Utils.loading('正在加载历史记录...')}</div>
                    <div class="card border-0 shadow-sm">
                        <div class="card-header bg-white fw-semibold py-3 d-flex justify-content-between align-items-center">
                            <span><i class="bi bi-clock-history me-1 text-primary"></i>最近记录</span>
                            <span class="small text-secondary">最多 50 条</span>
                        </div>
                        <div class="card-body p-0" id="healthHistoryBody">
                            <div class="p-4 text-secondary small">正在加载…</div>
                        </div>
                    </div>
                </div>`;

                const statsEl = container.querySelector('#healthHistoryStats');
                const bodyEl = container.querySelector('#healthHistoryBody');

                try {
                    const result = await healthAPI.getRecords(50);
                    const records = result.data || [];

                    if (!records.length) {
                        statsEl.innerHTML = '';
                        bodyEl.innerHTML = `<div class="empty-state text-center py-5">
                            <i class="bi bi-activity fs-1 text-secondary"></i>
                            <p class="mt-3 mb-3 text-secondary">还没有坐姿记录，去检测一次吧。</p>
                            <a class="btn btn-primary btn-sm" href="#health">去坐姿检测</a>
                        </div>`;
                        return;
                    }

                    const scores = records
                        .map(item => Number(item.posture_score))
                        .filter(value => Number.isFinite(value));
                    const average = scores.length
                        ? (scores.reduce((sum, value) => sum + value, 0) / scores.length).toFixed(1)
                        : '—';
                    const lowCount = scores.filter(value => value < 60).length;

                    statsEl.innerHTML = `
                        <div class="col-6 col-lg-4">
                            <div class="card border-0 shadow-sm h-100"><div class="card-body">
                                <div class="small text-secondary">记录总数</div>
                                <div class="fs-3 fw-bold">${records.length}</div>
                            </div></div>
                        </div>
                        <div class="col-6 col-lg-4">
                            <div class="card border-0 shadow-sm h-100"><div class="card-body">
                                <div class="small text-secondary">平均坐姿评分</div>
                                <div class="fs-3 fw-bold">${average}</div>
                            </div></div>
                        </div>
                        <div class="col-12 col-lg-4">
                            <div class="card border-0 shadow-sm h-100"><div class="card-body">
                                <div class="small text-secondary">低于 60 分的记录</div>
                                <div class="fs-3 fw-bold">${lowCount}</div>
                            </div></div>
                        </div>`;

                    bodyEl.innerHTML = `<div class="table-responsive">
                        <table class="table table-hover align-middle mb-0">
                            <thead>
                                <tr>
                                    <th class="ps-4">检测时间</th>
                                    <th>坐姿评分</th>
                                    <th>疲劳等级</th>
                                    <th>用眼疲劳</th>
                                    <th>头部姿态</th>
                                    <th class="pe-4">备注</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${records.map(item => {
                                    const score = Number(item.posture_score);
                                    const badge = !Number.isFinite(score)
                                        ? 'text-bg-light'
                                        : (score >= 80 ? 'text-bg-success' : score >= 60 ? 'text-bg-warning' : 'text-bg-danger');
                                    return `<tr>
                                        <td class="ps-4 small text-secondary">${Utils.escapeHtml(Utils.formatDateTime(item.record_time))}</td>
                                        <td><span class="badge ${badge}">${Number.isFinite(score) ? score.toFixed(1) : '—'}</span></td>
                                        <td>${item.fatigue_level ?? '—'}</td>
                                        <td>${item.eye_strain ?? '—'}</td>
                                        <td class="small">${Utils.escapeHtml(item.head_pose || '—')}</td>
                                        <td class="pe-4 small text-secondary">${Utils.escapeHtml(item.notes || '—')}</td>
                                    </tr>`;
                                }).join('')}
                            </tbody>
                        </table>
                    </div>`;
                } catch (err) {
                    statsEl.innerHTML = '';
                    bodyEl.innerHTML = `<div class="p-4">${Utils.errorBlock(friendlyError(err.message))}</div>`;
                }
            }
        },

        /* ------------------------------ 坐姿检测 ------------------------------ */
        health: {
            async render(container) {
                container.innerHTML = `<div class="container-fluid px-0">
                    ${pageHeader('坐姿检测', '关键点在本地浏览器计算，画面不会上传服务器', '', '健康守护')}
                    <div class="row g-3 mb-4" id="healthStats">${Utils.loading('正在加载今日数据...')}</div>

                    <div class="row g-4">
                        <div class="col-lg-7">
                            <div class="card border-0 shadow-sm h-100">
                                <div class="card-header bg-white fw-semibold py-3 d-flex justify-content-between align-items-center">
                                    <span><i class="bi bi-camera-video me-1 text-primary"></i>实时检测</span>
                                    <span class="badge text-bg-secondary" id="detectBadge">未开始</span>
                                </div>
                                <div class="card-body">
                                    <div class="posture-stage">
                                        <video id="postureVideo" class="posture-video" autoplay playsinline muted></video>
                                        <canvas id="postureCanvas" class="posture-overlay"></canvas>
                                    </div>
                                    <div class="d-flex gap-2 mt-3">
                                        <button class="btn btn-primary flex-fill" id="startCamera" type="button">
                                            <i class="bi bi-camera-video-fill me-1"></i>开始检测
                                        </button>
                                        <button class="btn btn-outline-secondary flex-fill" id="stopCamera" type="button" disabled>
                                            <i class="bi bi-stop-circle me-1"></i>停止
                                        </button>
                                    </div>
                                    <div id="cameraAlert" class="alert alert-warning py-2 small mt-3 d-none" role="alert"></div>
                                    <p class="small text-secondary mt-3 mb-0">
                                        <i class="bi bi-shield-lock me-1"></i>使用 MediaPipe 在本机识别，数据每 1 分钟汇总一次提交给后端。
                                    </p>
                                </div>
                            </div>
                        </div>

                        <div class="col-lg-5">
                            <div class="card border-0 shadow-sm h-100">
                                <div class="card-header bg-white fw-semibold py-3">
                                    <i class="bi bi-clipboard2-pulse me-1 text-primary"></i>实时结果
                                </div>
                                <div class="card-body" id="postureResult">
                                    ${Utils.empty('activity', '点击「开始检测」后自动识别坐姿')}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="card border-0 shadow-sm mt-4" id="postureHistoryCard">
                        <div class="card-header bg-white fw-semibold py-3 d-flex justify-content-between align-items-center">
                            <span><i class="bi bi-clock-history me-1 text-primary"></i>今日坐姿记录</span>
                            <a class="small text-decoration-none" href="#health/history">查看全部历史</a>
                        </div>
                        <div class="card-body" id="postureHistory">${Utils.loading()}</div>
                    </div>
                </div>`;

                const statsEl = container.querySelector('#healthStats');
                const video = container.querySelector('#postureVideo');
                const canvas = container.querySelector('#postureCanvas');
                const startButton = container.querySelector('#startCamera');
                const stopButton = container.querySelector('#stopCamera');
                const cameraAlert = container.querySelector('#cameraAlert');
                const resultEl = container.querySelector('#postureResult');
                const historyEl = container.querySelector('#postureHistory');
                const badgeEl = container.querySelector('#detectBadge');
                const ctx = canvas.getContext('2d');

                // 关键点模型自托管：不依赖外网 CDN，断网也能演示
                const MEDIAPIPE_ROOT = '/bootstrap/vendor/mediapipe';
                const REPORT_INTERVAL = 60000;  // 每分钟汇总上报一次
                const DETECT_INTERVAL = 120;    // 约 8fps，够判断姿态又不费电

                let stream = null;
                let landmarker = null;
                let landmarkerPromise = null;
                let rafId = null;
                let active = true;
                let lastDetectAt = 0;
                let lastReportAt = 0;
                let smoothed = null;
                let bucket = { count: 0, scoreSum: 0, worst: 'good', recommendation: '' };

                Router.addCleanup(() => {
                    active = false;
                    stopCamera(true);
                });

                function showCameraAlert(message) {
                    cameraAlert.textContent = message;
                    cameraAlert.classList.remove('d-none');
                }

                function setBadge(text, cls) {
                    if (!badgeEl) return;
                    badgeEl.textContent = text;
                    badgeEl.className = `badge text-bg-${cls}`;
                }

                function metricCard(label, value, icon) {
                    return `<div class="col-6">
                        <div class="border rounded-3 p-2 h-100">
                            <div class="small text-secondary"><i class="bi bi-${icon} me-1"></i>${Utils.escapeHtml(label)}</div>
                            <div class="fw-semibold text-break">${Utils.escapeHtml(String(value))}</div>
                        </div>
                    </div>`;
                }

                function renderPosture(data) {
                    const statusMap = {
                        good: { label: '坐姿良好', cls: 'success', icon: 'emoji-smile' },
                        warning: { label: '需要注意', cls: 'warning', icon: 'emoji-neutral' },
                        danger: { label: '需要纠正', cls: 'danger', icon: 'emoji-frown' }
                    };
                    const conf = statusMap[data.status] || { label: '检测中', cls: 'secondary', icon: 'activity' };

                    setBadge(conf.label, conf.cls);

                    resultEl.innerHTML = `<div class="d-flex align-items-center justify-content-between mb-3">
                            <div>
                                <div class="text-secondary small">坐姿评分</div>
                                <div class="display-6 fw-bold text-${conf.cls}">
                                    ${Utils.number(data.score)}<span class="fs-5 text-secondary"> 分</span>
                                </div>
                            </div>
                            <span class="badge text-bg-${conf.cls} fs-6">
                                <i class="bi bi-${conf.icon} me-1"></i>${conf.label}
                            </span>
                        </div>
                        <div class="row g-2 mb-3">
                            ${metricCard('头颈偏斜', `${data.head_angle}°`, 'compass')}
                            ${metricCard('双肩倾斜', `${data.shoulder_tilt}°`, 'distribute-vertical')}
                            ${metricCard('躯干前倾', `${data.torso_lean}°`, 'person')}
                            ${metricCard('估算距离', `约 ${data.eye_distance} cm`, 'eye')}
                        </div>
                        <div class="alert alert-${conf.cls} mb-0">
                            <div class="fw-semibold mb-1"><i class="bi bi-lightbulb me-1"></i>调整建议</div>
                            <div class="small">${Utils.escapeHtml(data.recommendation)}</div>
                        </div>`;
                }

                async function loadHealthStats() {
                    try {
                        const response = await healthAPI.getStats();
                        if (!active) return;
                        const goodTime = Utils.number(response && response.good_posture_time);
                        const badCount = Utils.number(response && response.bad_posture_count);
                        const history = (response && response.history) || [];

                        statsEl.innerHTML = [
                            statCard({ icon: 'hourglass-split', label: '坐姿良好时长', value: goodTime, suffix: '分钟', color: 'success' }),
                            statCard({ icon: 'exclamation-triangle', label: '不良坐姿次数', value: badCount, suffix: '次', color: 'danger' }),
                            statCard({ icon: 'camera-video', label: '今日检测记录', value: history.length, suffix: '条', color: 'primary' }),
                            statCard({ icon: 'shield-check', label: '健康状态', value: badCount === 0 ? '优秀' : '持续关注', color: 'info' })
                        ].join('');

                        if (!history.length) {
                            historyEl.innerHTML = Utils.empty('clock-history', '今天还没有坐姿检测记录');
                            return;
                        }

                        const statusColors = { good: 'success', warning: 'warning', danger: 'danger' };
                        historyEl.innerHTML = `<div class="list-group list-group-flush">
                            ${history.map(item => `<div class="list-group-item d-flex justify-content-between align-items-center px-0">
                                <div>
                                    <span class="badge text-bg-${statusColors[item.status] || 'secondary'} me-2">
                                        ${Utils.escapeHtml(item.desc || item.status || '记录')}
                                    </span>
                                    <span class="small text-secondary">${Utils.escapeHtml(item.time || '')}</span>
                                </div>
                                <i class="bi bi-circle-fill text-${statusColors[item.status] || 'secondary'} small"></i>
                            </div>`).join('')}
                        </div>`;
                    } catch (err) {
                        if (!active) return;
                        statsEl.innerHTML = `<div class="col-12">${Utils.errorBlock(err.message)}</div>`;
                        historyEl.innerHTML = Utils.errorBlock(err.message);
                    }
                }

                /* ---------- 姿态算法：由关键点自行计算 ---------- */
                function visible(point) {
                    const v = point && point.visibility;
                    return (v === undefined || v === null) ? 1 : v;
                }

                /* 与水平方向的夹角（用于双肩连线） */
                function angleFromHorizontal(dx, dy) {
                    return Math.abs(Math.atan2(Math.abs(dy), Math.abs(dx)) * 180 / Math.PI);
                }

                /* 与竖直方向的夹角（用于躯干、头部偏移） */
                function angleFromVertical(dx, dy) {
                    return Math.abs(Math.atan2(Math.abs(dx), Math.abs(dy)) * 180 / Math.PI);
                }

                function scoreCurve(value, good, warn) {
                    if (value <= good) return 100;
                    if (value <= warn) return 80 - ((value - good) / (warn - good)) * 20;
                    return Math.max(0, 60 - (value - warn) * 3);
                }

                function computePosture(landmarks, aspect) {
                    if (!landmarks || landmarks.length < 25) return null;
                    const ready = [0, 11, 12, 23, 24].every(i => landmarks[i] && visible(landmarks[i]) >= 0.5);
                    if (!ready) return null;

                    const nose = landmarks[0];
                    const ls = landmarks[11];
                    const rs = landmarks[12];
                    const lh = landmarks[23];
                    const rh = landmarks[24];

                    const midShoulder = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 };
                    const midHip = { x: (lh.x + rh.x) / 2, y: (lh.y + rh.y) / 2 };

                    // 双肩连线与水平面的夹角
                    const shoulderTilt = angleFromHorizontal((rs.x - ls.x) * aspect, rs.y - ls.y);
                    // 躯干（肩中点→髋中点）与竖直方向的夹角
                    const torsoLean = angleFromVertical((midHip.x - midShoulder.x) * aspect, midHip.y - midShoulder.y);
                    // 头部相对肩中点的偏移
                    const headLean = angleFromVertical((nose.x - midShoulder.x) * aspect, midShoulder.y - nose.y);
                    // 肩宽占画面比例 → 估算与屏幕的距离
                    const shoulderWidth = Math.hypot((ls.x - rs.x) * aspect, ls.y - rs.y);
                    const eyeDistance = Math.min(90, Math.max(20, 17 / Math.max(shoulderWidth, 0.05)));

                    const shoulderScore = scoreCurve(shoulderTilt, 4, 8);
                    const torsoScore = scoreCurve(torsoLean, 6, 12);
                    const headScore = scoreCurve(headLean, 8, 14);
                    let distanceScore = 50;
                    if (eyeDistance >= 40 && eyeDistance <= 60) distanceScore = 100;
                    else if (eyeDistance >= 30 && eyeDistance < 40) distanceScore = 80;
                    else if (eyeDistance > 60 && eyeDistance <= 75) distanceScore = 72;

                    let score = Math.round(
                        shoulderScore * 0.3 + torsoScore * 0.3 + headScore * 0.25 + distanceScore * 0.15
                    );

                    // 距离过近/过远直接限分，避免被其他项平均掉
                    if (eyeDistance < 28) score = Math.min(score, 55);
                    else if (eyeDistance < 38) score = Math.min(score, 78);
                    else if (eyeDistance > 70) score = Math.min(score, 80);

                    const status = score >= 85 ? 'good' : (score >= 65 ? 'warning' : 'danger');

                    const issues = [];
                    if (shoulderTilt > 8) issues.push('双肩明显倾斜，请坐平');
                    else if (shoulderTilt > 4) issues.push('双肩轻微不平，注意放松');
                    if (torsoLean > 12) issues.push('身体前倾明显，请挺直背部');
                    else if (torsoLean > 6) issues.push('身体略微前倾，注意坐直');
                    if (headLean > 14) issues.push('头部偏向一侧较明显，请正视屏幕');
                    else if (headLean > 8) issues.push('头部略微偏斜，注意摆正');
                    if (eyeDistance < 40) issues.push('离屏幕偏近，建议保持 40-60 厘米');
                    else if (eyeDistance > 70) issues.push('离屏幕偏远，可适当靠近');

                    return {
                        score,
                        status,
                        head_angle: Math.round(headLean * 10) / 10,
                        shoulder_tilt: Math.round(shoulderTilt * 10) / 10,
                        torso_lean: Math.round(torsoLean * 10) / 10,
                        eye_distance: Math.round(eyeDistance),
                        recommendation: issues.length ? issues.join('；') : '坐姿良好，请保持',
                        landmarks
                    };
                }

                /* ---------- MediaPipe 加载与骨架绘制 ---------- */
                async function createLandmarker(delegate) {
                    const mod = await import(`${MEDIAPIPE_ROOT}/tasks-vision/vision_bundle.js`);
                    const fileset = await mod.FilesetResolver.forVisionTasks(`${MEDIAPIPE_ROOT}/tasks-vision/wasm`);
                    return mod.PoseLandmarker.createFromOptions(fileset, {
                        baseOptions: {
                            modelAssetPath: `${MEDIAPIPE_ROOT}/models/pose_landmarker_lite.task`,
                            delegate: delegate
                        },
                        runningMode: 'VIDEO',
                        numPoses: 1,
                        minPoseDetectionConfidence: 0.5,
                        minPosePresenceConfidence: 0.5,
                        minTrackingConfidence: 0.5
                    });
                }

                function loadPoseLandmarker() {
                    if (landmarkerPromise) return landmarkerPromise;
                    landmarkerPromise = (async () => {
                        try {
                            return await createLandmarker('GPU');
                        } catch (err) {
                            /* 软件渲染或没有 WebGL2 时 GPU 推理会失败，退回 CPU */
                            return await createLandmarker('CPU');
                        }
                    })().then(instance => {
                        landmarker = instance;
                        return instance;
                    });
                    return landmarkerPromise;
                }

                const POSE_CONNECTIONS = [
                    [11, 12], [11, 23], [12, 24], [23, 24],
                    [11, 13], [13, 15], [12, 14], [14, 16],
                    [23, 25], [25, 27], [24, 26], [26, 28],
                    [0, 11], [0, 12]
                ];

                function drawOverlay(landmarks, status) {
                    const w = canvas.clientWidth || 1;
                    const h = canvas.clientHeight || 1;
                    const dpr = Math.min(window.devicePixelRatio || 1, 2);
                    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
                        canvas.width = Math.round(w * dpr);
                        canvas.height = Math.round(h * dpr);
                    }
                    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                    ctx.clearRect(0, 0, w, h);
                    if (!landmarks || !landmarks.length) return;

                    const color = status === 'good' ? '#22c55e' : (status === 'danger' ? '#ef4444' : '#f59e0b');
                    const toPx = p => ({ x: (1 - p.x) * w, y: p.y * h });  // 画面镜像，x 取反

                    ctx.strokeStyle = color;
                    ctx.lineWidth = 2;
                    ctx.globalAlpha = 0.9;
                    POSE_CONNECTIONS.forEach(pair => {
                        const a = landmarks[pair[0]];
                        const b = landmarks[pair[1]];
                        if (!a || !b || visible(a) < 0.4 || visible(b) < 0.4) return;
                        const p1 = toPx(a);
                        const p2 = toPx(b);
                        ctx.beginPath();
                        ctx.moveTo(p1.x, p1.y);
                        ctx.lineTo(p2.x, p2.y);
                        ctx.stroke();
                    });

                    ctx.fillStyle = color;
                    [0, 11, 12, 23, 24].forEach(i => {
                        const p = landmarks[i];
                        if (!p || visible(p) < 0.4) return;
                        const q = toPx(p);
                        ctx.beginPath();
                        ctx.arc(q.x, q.y, 3.5, 0, Math.PI * 2);
                        ctx.fill();
                    });
                    ctx.globalAlpha = 1;
                }

                /* ---------- 汇总上报 ---------- */
                function resetBucket() {
                    bucket = { count: 0, scoreSum: 0, worst: 'good', recommendation: '' };
                }

                async function flushReport() {
                    if (!bucket.count) return;
                    const payload = {
                        score: Math.round(bucket.scoreSum / bucket.count),
                        status: bucket.worst,
                        head_angle: smoothed ? Math.round(smoothed.head_angle * 10) / 10 : 0,
                        shoulder_tilt: smoothed ? Math.round(smoothed.shoulder_tilt * 10) / 10 : 0,
                        torso_lean: smoothed ? Math.round(smoothed.torso_lean * 10) / 10 : 0,
                        eye_distance: smoothed ? Math.round(smoothed.eye_distance) : 45,
                        recommendation: bucket.recommendation || '坐姿良好，请保持'
                    };
                    resetBucket();
                    lastReportAt = Date.now();
                    try {
                        await healthAPI.recordPosture(payload);
                        if (active) loadHealthStats();
                    } catch (err) {
                        /* 上报失败不影响实时检测 */
                    }
                }

                function trackResult(view) {
                    bucket.count += 1;
                    bucket.scoreSum += view.score;
                    if (view.status === 'danger') bucket.worst = 'danger';
                    else if (view.status === 'warning' && bucket.worst !== 'danger') bucket.worst = 'warning';
                    if (view.status !== 'good') bucket.recommendation = view.recommendation;

                    if (Date.now() - lastReportAt >= REPORT_INTERVAL) flushReport();
                }

                function onResults(result) {
                    if (!active) return;
                    const landmarks = result && result.landmarks && result.landmarks[0];
                    const metrics = computePosture(
                        landmarks,
                        (video.videoWidth || 4) / (video.videoHeight || 3)
                    );

                    if (!metrics) {
                        drawOverlay([], null);
                        setBadge('未检测到人', 'secondary');
                        return;
                    }

                    if (!smoothed) {
                        smoothed = {
                            score: metrics.score,
                            head_angle: metrics.head_angle,
                            shoulder_tilt: metrics.shoulder_tilt,
                            torso_lean: metrics.torso_lean,
                            eye_distance: metrics.eye_distance
                        };
                    } else {
                        const k = 0.25;
                        ['score', 'head_angle', 'shoulder_tilt', 'torso_lean', 'eye_distance'].forEach(key => {
                            smoothed[key] += (metrics[key] - smoothed[key]) * k;
                        });
                    }
                    smoothed.status = metrics.status;
                    smoothed.recommendation = metrics.recommendation;

                    const view = {
                        score: Math.round(smoothed.score),
                        status: smoothed.status,
                        head_angle: Math.round(smoothed.head_angle * 10) / 10,
                        shoulder_tilt: Math.round(smoothed.shoulder_tilt * 10) / 10,
                        torso_lean: Math.round(smoothed.torso_lean * 10) / 10,
                        eye_distance: Math.round(smoothed.eye_distance),
                        recommendation: smoothed.recommendation
                    };

                    drawOverlay(metrics.landmarks, view.status);
                    renderPosture(view);
                    trackResult(view);
                }

                function detectLoop() {
                    if (!active || !stream || !landmarker) return;
                    rafId = requestAnimationFrame(detectLoop);
                    const now = performance.now();
                    if (now - lastDetectAt < DETECT_INTERVAL) return;
                    if (video.readyState < 2) return;
                    lastDetectAt = now;
                    try {
                        const result = landmarker.detectForVideo(video, now);
                        onResults(result);
                    } catch (err) {
                        /* 单帧失败跳过 */
                    }
                }

                function stopCamera(silent) {
                    if (rafId) {
                        cancelAnimationFrame(rafId);
                        rafId = null;
                    }
                    if (bucket.count > 0) flushReport();
                    if (stream) {
                        stream.getTracks().forEach(track => track.stop());
                        stream = null;
                    }
                    video.srcObject = null;
                    if (landmarker) {
                        try {
                            landmarker.close();
                        } catch (err) {
                            /* 释放失败忽略 */
                        }
                        landmarker = null;
                        landmarkerPromise = null;
                    }
                    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
                    startButton.disabled = false;
                    stopButton.disabled = true;
                    setBadge('未开始', 'secondary');
                    if (!silent) Utils.toast('检测已停止', 'info');
                }

                async function startCamera() {
                    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
                        showCameraAlert('当前浏览器不支持摄像头，请更换浏览器或通过 HTTPS 访问。');
                        return;
                    }

                    cameraAlert.classList.add('d-none');
                    startButton.disabled = true;
                    setBadge('模型加载中', 'info');

                    try {
                        await loadPoseLandmarker();
                        if (!active) return;

                        stream = await navigator.mediaDevices.getUserMedia({
                            video: { width: { ideal: 640 }, height: { ideal: 480 } },
                            audio: false
                        });

                        if (!active) {
                            stream.getTracks().forEach(track => track.stop());
                            stream = null;
                            return;
                        }

                        video.srcObject = stream;
                        try {
                            await video.play();
                        } catch (playErr) {
                            /* 部分浏览器自动播放受限，忽略 */
                        }

                        smoothed = null;
                        resetBucket();
                        lastReportAt = Date.now();
                        stopButton.disabled = false;
                        setBadge('检测中', 'primary');
                        detectLoop();
                        Utils.toast('已开始检测，请正对屏幕', 'success');
                    } catch (err) {
                        startButton.disabled = false;
                        stopCamera(true);
                        let message = (err && err.message) || '无法打开摄像头';
                        if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) {
                            message = '摄像头权限被拒绝，请在浏览器设置中允许访问摄像头。';
                        } else if (err && err.name === 'NotFoundError') {
                            message = '未检测到可用摄像头设备。';
                        }
                        showCameraAlert(message);
                    }
                }

                startButton.addEventListener('click', startCamera);
                stopButton.addEventListener('click', () => stopCamera(false));

                loadHealthStats();
            }
        }
    };

    /* ================================================================
     * App
     * ================================================================ */
    const NAV_GROUPS = [
        {
            label: '学习管理',
            icon: 'graph-up-arrow',
            items: [
                { route: 'learning', label: '学习统计' },
                { route: 'learning/daily', label: '每日学习明细' },
                { route: 'learning/goals', label: '学习目标' },
                { route: 'learning/report', label: '学习周报' }
            ]
        },
        {
            label: '错题本',
            icon: 'journal-x',
            items: [
                { route: 'questions', label: '错题列表' },
                { route: 'questions/today', label: '今日复习' },
                { route: 'questions/new', label: '手动录题' }
            ]
        },
        {
            label: '智能学习',
            icon: 'stars',
            items: [
                { route: 'assistant', label: 'AI 助手' },
                { route: 'teachers', label: 'AI 教师' },
                { route: 'animation', label: '知识动画' },
                { route: 'photo-search', label: '拍照搜题' },
            ]
        },
        {
            label: '学习资源',
            icon: 'collection',
            items: [
                { route: 'resources', label: '资源目录' }
            ]
        },
        {
            label: '学习健康',
            icon: 'heart-pulse',
            items: [
                { route: 'health', label: '坐姿检测' },
                { route: 'health/history', label: '坐姿记录' }
            ]
        },
        {
            label: '个人中心',
            icon: 'person-circle',
            items: [
                { route: 'profile', label: '个人资料' },
                { route: 'profile/files', label: '我的上传' }
            ]
        }
    ];

    const App = {
        renderNav() {
            document.querySelectorAll('[data-nav-container]').forEach((nav, index) => {
                nav.innerHTML = `<a class="app-nav-link" href="#home" data-nav-route="home">
                        <i class="bi bi-house-door"></i><span>首页</span>
                    </a>${NAV_GROUPS.map(group => `<details class="app-nav-group" name="portal-nav-${index}">
                        <summary class="app-nav-link app-nav-toggle">
                            <i class="bi bi-${group.icon}"></i><span>${group.label}</span>
                            <i class="bi bi-chevron-right app-nav-chevron"></i>
                        </summary>
                        <div class="app-nav-children">
                            ${group.items.map(item => `<a class="app-nav-link app-nav-child" href="#${item.route}" data-nav-route="${item.route}">${Utils.escapeHtml(item.label)}</a>`).join('')}
                        </div>
                    </details>`).join('')}`;
            });

            document.querySelectorAll('[data-nav-container] a').forEach(link => {
                link.addEventListener('click', () => {
                    if (Router.scrollLearning && link.hash === location.hash) {
                        Router.scrollLearning(link.dataset.navRoute);
                    }
                    const offcanvas = document.getElementById('sidebarOffcanvas');
                    if (!offcanvas) return;
                    const instance = bootstrap.Offcanvas.getInstance(offcanvas);
                    if (instance) instance.hide();
                });
            });
        },

        setActiveNav(route) {
            let base;
            if (String(route).indexOf('resource/') === 0) {
                base = 'resources';
            } else {
                base = String(route).split('/')[0] || 'home';
            }
            const hasExact = !!document.querySelector(`[data-nav-route="${route}"]`);
            const navRoute = hasExact ? route : base;
            document.querySelectorAll('.app-nav-group').forEach(group => group.classList.remove('is-current'));
            document.querySelectorAll('[data-nav-route]').forEach(link => {
                const isActive = link.dataset.navRoute === navRoute;
                link.classList.toggle('active', isActive);
                if (!isActive) {
                    link.removeAttribute('aria-current');
                    return;
                }
                link.setAttribute('aria-current', 'page');
                const group = link.closest('.app-nav-group');
                if (group) {
                    group.open = true;
                    group.classList.add('is-current');
                }
            });
        },

        setPageTitle(title) {
            const el = document.getElementById('navPageTitle');
            if (el) el.textContent = title;
            document.title = `${title} · 优必学`;
        },

        renderUser() {
            const user = Auth.getUser() || {};
            const name = user.nickname || user.username || '同学';
            const el = document.getElementById('navUsername');
            if (el) el.textContent = name;

            /* 管理员才显示后台入口，普通用户不可见 */
            const isAdmin = user.role === 'admin';
            const adminItem = document.getElementById('adminMenuItem');
            const adminDivider = document.getElementById('adminMenuDivider');
            if (adminItem) adminItem.classList.toggle('d-none', !isAdmin);
            if (adminDivider) adminDivider.classList.toggle('d-none', !isAdmin);
        },

        showAuth() {
            document.getElementById('appView').classList.add('d-none');
            document.getElementById('authView').classList.remove('d-none');
            Utils.hideModal();
        },

        showApp() {
            document.getElementById('authView').classList.add('d-none');
            document.getElementById('appView').classList.remove('d-none');
            this.renderUser();
        },

        async enterApp() {
            this.showApp();
            this.renderUser();
            const route = Router.current();
            if (location.hash !== `#${route}`) {
                location.hash = `#${route}`;
            } else {
                await Router.handle();
            }
        },

        showFormError(element, message) {
            if (!element) return;
            element.textContent = message;
            element.classList.remove('d-none');
        },

        bindAuthForms() {
            const loginForm = document.getElementById('loginForm');
            const loginError = document.getElementById('loginError');
            const loginSubmit = document.getElementById('loginSubmit');

            loginForm.addEventListener('submit', async event => {
                event.preventDefault();
                if (loginSubmit.disabled) return;

                const username = document.getElementById('loginUsername').value.trim();
                const password = document.getElementById('loginPassword').value;
                loginError.classList.add('d-none');

                if (!username || !password) {
                    this.showFormError(loginError, '请输入用户名和密码');
                    return;
                }

                setButtonLoading(loginSubmit, true);
                try {
                    await Auth.login(username, password);
                    loginForm.reset();
                    await App.enterApp();
                    Utils.toast('登录成功，欢迎回来', 'success');
                } catch (err) {
                    this.showFormError(loginError, friendlyError(err.message));
                } finally {
                    setButtonLoading(loginSubmit, false);
                }
            });

            const registerForm = document.getElementById('registerForm');
            const registerError = document.getElementById('registerError');
            const registerSubmit = document.getElementById('registerSubmit');

            registerForm.addEventListener('submit', async event => {
                event.preventDefault();
                if (registerSubmit.disabled) return;

                const username = document.getElementById('registerUsername').value.trim();
                const email = document.getElementById('registerEmail').value.trim();
                const password = document.getElementById('registerPassword').value;
                registerError.classList.add('d-none');

                if (!username || !email || !password) {
                    this.showFormError(registerError, '请完整填写用户名、邮箱和密码');
                    return;
                }
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                    this.showFormError(registerError, '请输入有效的邮箱地址');
                    return;
                }
                if (password.length < 6) {
                    this.showFormError(registerError, '密码至少需要 6 位');
                    return;
                }

                setButtonLoading(registerSubmit, true);
                try {
                    await Auth.register({ username: username, email: email, password: password });
                    registerForm.reset();
                    await App.enterApp();
                    Utils.toast('注册成功，已自动登录', 'success');
                } catch (err) {
                    this.showFormError(registerError, friendlyError(err.message));
                } finally {
                    setButtonLoading(registerSubmit, false);
                }
            });
        },

        bindGlobal() {
            const themeToggle = document.getElementById('themeToggle');
            if (themeToggle) {
                themeToggle.addEventListener('click', () => Theme.toggle());
            }
            Theme.updateIcon(Theme.current());

            document.querySelectorAll('[data-action="logout"]').forEach(button => {
                button.addEventListener('click', () => {
                    if (window.confirm('确定要退出登录吗？')) Auth.logout();
                });
            });

            window.addEventListener('auth:unauthorized', () => {
                const appEl = document.getElementById('appView');
                const appVisible = appEl && !appEl.classList.contains('d-none');
                if (appVisible) {
                    Auth.clear();
                    Router.cleanup();
                    App.showAuth();
                    Utils.toast('登录已过期，请重新登录', 'warning');
                }
            });

            /* 键盘快捷键：? 打开帮助，单字母跳转页面 */
            const routeKeys = {
                g: 'home', l: 'learning', q: 'questions', a: 'assistant',
                p: 'photo-search', h: 'health', r: 'resources', u: 'profile'
            };
            document.addEventListener('keydown', event => {
                const target = event.target || {};
                const tag = (target.tagName || '').toUpperCase();
                const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || target.isContentEditable;
                if (typing || event.ctrlKey || event.metaKey || event.altKey) return;

                if (event.key === '?') {
                    event.preventDefault();
                    const rows = [
                        ['?', '打开快捷键帮助'],
                        ['G', '首页'],
                        ['L', '学习统计'],
                        ['Q', '错题本'],
                        ['A', 'AI 助手'],
                        ['P', '拍照搜题'],
                        ['H', '坐姿检测'],
                        ['R', '学习资源'],
                        ['U', '个人中心'],
                        ['Enter', '发送消息 / 提交表单'],
                        ['Esc', '关闭弹窗']
                    ];
                    Utils.showModal({
                        title: '键盘快捷键',
                        body: `<div class="table-responsive"><table class="table table-sm align-middle mb-0">
                            <tbody>${rows.map(row => `<tr>
                                <td style="width:96px"><kbd>${Utils.escapeHtml(row[0])}</kbd></td>
                                <td>${Utils.escapeHtml(row[1])}</td>
                            </tr>`).join('')}</tbody>
                        </table></div>`
                    });
                    return;
                }

                const route = routeKeys[String(event.key || '').toLowerCase()];
                if (route) {
                    event.preventDefault();
                    location.hash = '#' + route;
                }
            });
        },

        /* 滚动时给材质导航补一层阴影，让浮起的层与内容分离 */
        bindNavbarScroll() {
            const navbar = document.getElementById('appNavbar');
            if (!navbar) return;
            const onScroll = () => navbar.classList.toggle('is-scrolled', window.scrollY > 8);
            window.addEventListener('scroll', onScroll, { passive: true });
            onScroll();
        },

        async boot() {
            this.renderNav();
            this.bindAuthForms();
            this.bindGlobal();
            this.bindNavbarScroll();
            Router.start();

            if (Auth.isLoggedIn()) {
                try {
                    await Auth.validate();
                    await this.enterApp();
                    return;
                } catch (err) {
                    Auth.clear();
                }
            }

            this.showAuth();
        },

        init() {
            this.boot();
        }
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => App.init());
    } else {
        App.init();
    }
})();
