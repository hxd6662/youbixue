/**
 * 优必学 Bootstrap 版 - API 封装
 *
 * - 默认同源请求（API_BASE_URL = ''），即 /api/v1/...
 * - 若同源请求在网络层失败，且页面不在 8001 端口，则回退到 http://localhost:8001
 * - 统一注入 Authorization: Bearer <token>
 * - 非 2xx 抛出包含 detail 的错误；401 时清除登录态
 */
(function () {
    'use strict';

    var API_BASE_URL = '';
    var FALLBACK_BASE_URL = 'http://localhost:8001';
    var TOKEN_KEY = 'authToken';
    var USER_KEY = 'learnai_user';

    function getToken() {
        return localStorage.getItem(TOKEN_KEY);
    }

    function shouldUseFallback() {
        // 页面本身就在 8001 端口时，同源请求失败说明后端不可用，无需再回退
        return API_BASE_URL === '' && window.location.port !== '8001';
    }

    function handleUnauthorized() {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
        window.dispatchEvent(new CustomEvent('auth:unauthorized'));
    }

    function buildHeaders(options) {
        var headers = Object.assign({}, options.headers || {});
        var body = options.body;
        var isForm = (typeof FormData !== 'undefined' && body instanceof FormData) ||
            (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams);

        if (body !== undefined && body !== null && !isForm && !headers['Content-Type']) {
            headers['Content-Type'] = 'application/json';
        }

        var token = getToken();
        if (token && !headers['Authorization']) {
            headers['Authorization'] = 'Bearer ' + token;
        }
        return headers;
    }

    /**
     * 发起请求；同源失败时按需回退到 8001
     */
    async function fetchWithFallback(endpoint, options) {
        var config = Object.assign({}, options, { headers: buildHeaders(options) });

        try {
            return await fetch(API_BASE_URL + endpoint, config);
        } catch (err) {
            if (err && err.name === 'AbortError') {
                throw err;
            }
            if (!shouldUseFallback()) {
                throw new Error('无法连接服务器，请确认后端服务已启动');
            }
            try {
                return await fetch(FALLBACK_BASE_URL + endpoint, config);
            } catch (fallbackErr) {
                if (fallbackErr && fallbackErr.name === 'AbortError') {
                    throw fallbackErr;
                }
                throw new Error('无法连接服务器，请确认后端服务已启动');
            }
        }
    }

    async function parseErrorDetail(response) {
        var fallback = '请求失败（HTTP ' + response.status + '）';
        try {
            var data = await response.json();
            if (data && typeof data.message === 'string' && data.message) {
                return data.message;
            }
            if (data && data.detail !== undefined && data.detail !== null) {
                if (typeof data.detail === 'string') {
                    return data.detail;
                }
                if (Array.isArray(data.detail)) {
                    return data.detail.map(function (item) {
                        return (item && item.msg) ? item.msg : JSON.stringify(item);
                    }).join('；');
                }
                return JSON.stringify(data.detail);
            }
            if (data && data.error) {
                return String(data.error);
            }
        } catch (e) {
            /* 忽略解析错误 */
        }
        return fallback;
    }

    /**
     * 统一请求方法
     * @param {string} endpoint 例如 /api/v1/auth/profile
     * @param {object} options fetch 配置
     */
    async function request(endpoint, options) {
        var opts = Object.assign({}, options || {});
        var controller = null;
        var timeoutId = null;

        // 未显式传入 signal 时加超时保护，避免请求永久挂起
        if (!opts.signal) {
            var timeoutMs = opts.timeout || 30000;
            controller = new AbortController();
            opts.signal = controller.signal;
            timeoutId = setTimeout(function () {
                controller.abort();
            }, timeoutMs);
        }
        if (opts.timeout) {
            delete opts.timeout;
        }

        var response;
        try {
            response = await fetchWithFallback(endpoint, opts);
        } catch (err) {
            if (err && err.name === 'AbortError' && controller) {
                throw new Error('请求超时，请稍后重试');
            }
            throw err;
        } finally {
            if (timeoutId) clearTimeout(timeoutId);
        }

        if (!response.ok) {
            if (response.status === 401) {
                handleUnauthorized();
            }
            throw new Error(await parseErrorDetail(response));
        }

        if (response.status === 204) {
            return null;
        }

        var text = await response.text();
        if (!text) {
            return null;
        }
        try {
            return JSON.parse(text);
        } catch (e) {
            return text;
        }
    }

    var api = {
        get: function (endpoint) {
            return request(endpoint, { method: 'GET' });
        },
        post: function (endpoint, data) {
            return request(endpoint, {
                method: 'POST',
                body: data === undefined ? undefined : JSON.stringify(data)
            });
        },
        put: function (endpoint, data) {
            return request(endpoint, {
                method: 'PUT',
                body: data === undefined ? undefined : JSON.stringify(data)
            });
        },
        delete: function (endpoint) {
            return request(endpoint, { method: 'DELETE' });
        },
        upload: function (endpoint, formData, timeout) {
            return request(endpoint, { method: 'POST', body: formData, timeout: timeout });
        },
        request: request,
        getToken: getToken,
        API_BASE_URL: API_BASE_URL,
        FALLBACK_BASE_URL: FALLBACK_BASE_URL
    };

    /* ============================ 认证 ============================ */
    var authAPI = {
        async login(username, password) {
            var body = new URLSearchParams();
            body.append('username', username);
            body.append('password', password);

            var data = await request('/api/v1/auth/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: body
            });

            if (data && data.access_token) {
                localStorage.setItem(TOKEN_KEY, data.access_token);
            }
            return data;
        },
        register: function (data) {
            return api.post('/api/v1/auth/register', data);
        },
        getProfile: function () {
            return api.get('/api/v1/auth/profile');
        },
        updateProfile: function (data) {
            return api.put('/api/v1/auth/profile', data);
        }
    };

    /* ============================ 文件上传 ============================ */
    var uploadsAPI = {
        uploadImage: function (file) {
            var formData = new FormData();
            formData.append('file', file);
            return api.upload('/api/v1/uploads/image', formData, 60000);
        },
        listImages: function (page, limit) {
            page = page || 1;
            limit = limit || 12;
            return api.get('/api/v1/uploads/images?page=' + page + '&limit=' + limit);
        },
        deleteImage: function (id) {
            return api.delete('/api/v1/uploads/images/' + encodeURIComponent(id));
        },
        downloadImage: async function (id, filename) {
            // 下载接口需要 JWT，不能用普通 <a href>，先带 token 取 blob 再触发保存
            var response = await fetchWithFallback('/api/v1/uploads/images/' + encodeURIComponent(id) + '/download', {
                method: 'GET'
            });
            if (!response.ok) {
                if (response.status === 401) {
                    handleUnauthorized();
                    throw new Error('登录状态已失效，请重新登录后再下载');
                }
                if (response.status === 403) {
                    throw new Error('无权下载该文件：只能下载本人上传的图片');
                }
                if (response.status === 404) {
                    throw new Error('文件不存在或已被删除');
                }
                throw new Error(await parseErrorDetail(response));
            }
            var blob = await response.blob();
            var objectUrl = URL.createObjectURL(blob);
            var link = document.createElement('a');
            link.href = objectUrl;
            link.download = filename || ('image-' + id);
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(function () { URL.revokeObjectURL(objectUrl); }, 1000);
        }
    };

    /* ============================ 学习 ============================ */
    var learningAPI = {
        getStats: function () {
            return api.get('/api/v1/learning/stats');
        },
        createStat: function (data) {
            return api.post('/api/v1/learning/stats', data);
        },
        getDailyStats: function (days) {
            return api.get('/api/v1/learning/stats/daily?days=' + (days || 7));
        },
        getGoals: function () {
            return api.get('/api/v1/learning/goals');
        },
        createGoal: function (data) {
            return api.post('/api/v1/learning/goals', data);
        },
        updateGoal: function (id, data) {
            return api.put('/api/v1/learning/goals/' + encodeURIComponent(id), data);
        },
        deleteGoal: function (id) {
            return api.delete('/api/v1/learning/goals/' + encodeURIComponent(id));
        },
        planGoal: function (goalTitle, goalDescription) {
            return api.post('/api/v1/learning/goals/plan', {
                goal_title: goalTitle,
                goal_description: goalDescription || ''
            });
        },
        getWeeklyReport: function (days) {
            return api.get('/api/v1/learning/weekly-report?days=' + (days || 7));
        },
        generateReport: function () {
            // AI 学情报告可能较慢，单独放宽超时；后端有模板化兜底，不会失败
            return request('/api/v1/learning/report/generate', { method: 'POST', timeout: 90000 });
        }
    };

    /* ============================ 错题本 ============================ */
    var questionsAPI = {
        getWrong: function (page, limit, options) {
            page = page || 1;
            limit = limit || 10;
            var opts = options || {};
            var query = '/api/v1/questions/wrong?page=' + page + '&limit=' + limit;
            if (opts.sortBy) query += '&sort_by=' + encodeURIComponent(opts.sortBy);
            if (opts.order) query += '&order=' + encodeURIComponent(opts.order);
            if (opts.subject) query += '&subject=' + encodeURIComponent(opts.subject);
            if (opts.isMastered !== undefined && opts.isMastered !== null) {
                query += '&is_mastered=' + opts.isMastered;
            }
            return api.get(query);
        },
        getWrongDetail: function (id) {
            return api.get('/api/v1/questions/wrong/' + encodeURIComponent(id));
        },
        createWrong: function (data) {
            return api.post('/api/v1/questions/wrong', data);
        },
        getReviewStats: function () {
            return api.get('/api/v1/questions/review/stats');
        },
        getTodayReviews: function () {
            return api.get('/api/v1/questions/review/today');
        },
        delete: function (id) {
            return api.delete('/api/v1/questions/wrong/' + encodeURIComponent(id));
        },
        review: function (id, quality) {
            return request('/api/v1/questions/wrong/' + encodeURIComponent(id) + '/review?quality=' + quality, {
                method: 'POST'
            });
        }
    };

    /* ============================ SSE 流式对话 ============================ */
    /**
     * 通用 SSE 对话请求
     * @param {string} endpoint
     * @param {object} payload
     * @param {{onChunk?:Function,onDone?:Function,signal?:AbortSignal}} handlers
     */
    async function streamChat(endpoint, payload, handlers) {
        var opts = handlers || {};

        var response = await fetchWithFallback(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: opts.signal
        });

        if (!response.ok) {
            if (response.status === 401) {
                handleUnauthorized();
            }
            throw new Error(await parseErrorDetail(response));
        }
        if (!response.body) {
            throw new Error('当前浏览器不支持流式响应');
        }

        var reader = response.body.getReader();
        var decoder = new TextDecoder('utf-8');
        var buffer = '';

        function handleLine(rawLine) {
            var line = rawLine.trim();
            if (!line || line.indexOf('data:') !== 0) {
                return;
            }
            var dataText = line.slice(5).trim();
            if (!dataText || dataText === '[DONE]') {
                return;
            }
            var parsed;
            try {
                parsed = JSON.parse(dataText);
            } catch (e) {
                return;
            }
            if (parsed && parsed.error) {
                throw new Error(parsed.error);
            }
            if (parsed && typeof parsed.content === 'string' && opts.onChunk) {
                opts.onChunk(parsed.content);
            } else if (parsed && typeof parsed.token === 'string' && opts.onChunk) {
                opts.onChunk(parsed.token);
            }
            if (parsed && (parsed.done || parsed.event === '[DONE]') && opts.onDone) {
                opts.onDone(parsed);
            }
        }

        try {
            while (true) {
                var result = await reader.read();
                if (result.done) {
                    break;
                }
                buffer += decoder.decode(result.value, { stream: true });
                var lines = buffer.split('\n');
                buffer = lines.pop();
                for (var i = 0; i < lines.length; i++) {
                    handleLine(lines[i]);
                }
            }
            if (buffer.trim()) {
                handleLine(buffer);
            }
        } finally {
            try {
                reader.releaseLock();
            } catch (e) {
                /* 忽略 */
            }
        }
    }

    /* ============================ AI 助手 ============================ */
    var assistantAPI = {
        getHistory: function (sessionId) {
            var query = sessionId ? '?session_id=' + encodeURIComponent(sessionId) : '';
            return api.get('/api/v1/assistant/history' + query);
        },

        chatStream: function (message, sessionId, handlers) {
            var payload = { message: message };
            if (sessionId) {
                payload.session_id = sessionId;
            }
            return streamChat('/api/v1/assistant/chat/stream', payload, handlers);
        }
    };

    /* ============================ 文字生成学习动画 ============================ */
    var animationAPI = {
        generateStream: function (topic, handlers) {
            return streamChat('/api/v1/assistant/animation/generate/stream', { topic: topic }, handlers);
        },
        list: function (limit) {
            return api.get('/api/v1/assistant/animations?limit=' + (limit || 10));
        },
        get: function (id) {
            return api.get('/api/v1/assistant/animations/' + encodeURIComponent(id));
        },
        remove: function (id) {
            return api.delete('/api/v1/assistant/animations/' + encodeURIComponent(id));
        }
    };

    /* ============================ 九大学科 AI 教师 ============================ */
    var aiTeachersAPI = {
        getTeachers: function () {
            return api.get('/api/v1/ai-teachers/teachers');
        },
        getHistory: function (subject, sessionId) {
            var query = sessionId ? '?session_id=' + encodeURIComponent(sessionId) : '';
            return api.get('/api/v1/ai-teachers/teachers/' + encodeURIComponent(subject) + '/history' + query);
        },
        chatStream: function (subject, message, sessionId, handlers) {
            var payload = { message: message, subject: subject };
            if (sessionId) {
                payload.session_id = sessionId;
            }
            return streamChat('/api/v1/ai-teachers/teachers/' + encodeURIComponent(subject) + '/chat/stream', payload, handlers);
        }
    };

    /* ============================ OCR / 拍照搜题 ============================ */
    var ocrAPI = {
        photoSearch: function (file) {
            var formData = new FormData();
            formData.append('file', file);
            // 视觉大模型识图较慢，单独放宽到 120 秒
            return api.upload('/api/v1/ocr/photo-search', formData, 120000);
        }
    };

    /* ============================ 学习资源 ============================ */
    var resourcesAPI = {
        getResources: function (page, limit, options) {
            page = page || 1;
            limit = limit || 12;
            var opts = options || {};
            var query = '/api/v1/resources/?page=' + page + '&limit=' + limit;
            if (opts.subject) query += '&subject=' + encodeURIComponent(opts.subject);
            if (opts.resourceType) query += '&resource_type=' + encodeURIComponent(opts.resourceType);
            if (opts.difficulty) query += '&difficulty=' + encodeURIComponent(opts.difficulty);
            if (opts.search) query += '&search=' + encodeURIComponent(opts.search);
            if (opts.sortBy) query += '&sort_by=' + encodeURIComponent(opts.sortBy);
            if (opts.order) query += '&order=' + encodeURIComponent(opts.order);
            return api.get(query);
        },
        getResource: function (id) {
            return api.get('/api/v1/resources/' + encodeURIComponent(id));
        }
    };

    /* ============================ 健康 / 坐姿 ============================ */
    var healthAPI = {
        getStats: function () {
            return api.get('/api/v1/health/stats');
        },
        recordPosture: function (payload) {
            return api.post('/api/v1/health/posture/record', payload);
        },
        getRecords: function (limit) {
            return api.get('/api/v1/health/records?limit=' + (limit || 50));
        }
    };

    window.API = {
        api: api,
        authAPI: authAPI,
        learningAPI: learningAPI,
        questionsAPI: questionsAPI,
        assistantAPI: assistantAPI,
        animationAPI: animationAPI,
        aiTeachersAPI: aiTeachersAPI,
        ocrAPI: ocrAPI,
        uploadsAPI: uploadsAPI,
        resourcesAPI: resourcesAPI,
        healthAPI: healthAPI,
        API_BASE_URL: API_BASE_URL,
        FALLBACK_BASE_URL: FALLBACK_BASE_URL
    };
})();
