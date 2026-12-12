/**
 * 优必学 · WebGL 背景
 * 一个全屏轻量片元着色器（极光渐变），只做背景，不参与交互。
 * 策略：低分辨率渲染 + 页面隐藏暂停 + 支持 prefers-reduced-motion。
 */
(function () {
    'use strict';

    var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    var VERTEX_SRC = [
        'attribute vec2 aPos;',
        'varying vec2 vUv;',
        'void main() {',
        '    vUv = aPos * 0.5 + 0.5;',
        '    gl_Position = vec4(aPos, 0.0, 1.0);',
        '}'
    ].join('\n');

    var FRAGMENT_SRC = [
        'precision highp float;',
        'varying vec2 vUv;',
        'uniform vec2 uRes;',
        'uniform float uTime;',
        'uniform float uDark;',
        '',
        'float hash(vec2 p) {',
        '    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);',
        '}',
        'float noise(vec2 p) {',
        '    vec2 i = floor(p);',
        '    vec2 f = fract(p);',
        '    vec2 u = f * f * (3.0 - 2.0 * f);',
        '    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),',
        '               mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);',
        '}',
        'float fbm(vec2 p) {',
        '    float v = 0.0;',
        '    float a = 0.5;',
        '    for (int i = 0; i < 4; i++) {',
        '        v += a * noise(p);',
        '        p *= 2.02;',
        '        a *= 0.5;',
        '    }',
        '    return v;',
        '}',
        '',
        'void main() {',
        '    float aspect = uRes.x / max(uRes.y, 1.0);',
        '    float t = uTime * 0.14;',
        '    vec2 p = vUv * vec2(aspect, 1.0) * 1.15;',
        '',
        '    float n1 = fbm(p + vec2(t, -t * 0.6));',
        '    float n2 = fbm(p * 1.35 + vec2(-t * 0.7, t * 0.8) + n1 * 0.7);',
        '    float n3 = fbm(p * 0.8 + vec2(n2 * 0.9, t * 0.45));',
        '',
        '    vec3 col = mix(vec3(0.984, 0.984, 0.992), vec3(0.0196, 0.0275, 0.0588), uDark);',
        '    col = mix(col, mix(vec3(0.862, 0.918, 1.000), vec3(0.043, 0.110, 0.250), uDark), smoothstep(0.30, 0.88, n1) * mix(0.55, 0.75, uDark));',
        '    col = mix(col, mix(vec3(0.922, 0.890, 1.000), vec3(0.100, 0.060, 0.240), uDark), smoothstep(0.36, 0.96, n2) * mix(0.45, 0.65, uDark));',
        '    col = mix(col, mix(vec3(0.870, 0.968, 0.940), vec3(0.020, 0.110, 0.090), uDark), smoothstep(0.42, 0.98, n3) * mix(0.35, 0.45, uDark));',
        '',
        '    vec2 c1 = vec2(0.22 + 0.12 * sin(t * 1.4), 0.28 + 0.10 * cos(t * 1.1));',
        '    vec2 c2 = vec2(0.80 + 0.11 * cos(t * 1.0), 0.74 + 0.09 * sin(t * 1.3));',
        '    float d1 = 1.0 - smoothstep(0.0, 0.62, length((vUv - c1) * vec2(aspect, 1.0)));',
        '    float d2 = 1.0 - smoothstep(0.0, 0.62, length((vUv - c2) * vec2(aspect, 1.0)));',
        '    col = mix(col, mix(vec3(0.820, 0.900, 1.000), vec3(0.055, 0.130, 0.300), uDark), d1 * mix(0.35, 0.40, uDark));',
        '    col = mix(col, mix(vec3(0.918, 0.870, 1.000), vec3(0.130, 0.080, 0.300), uDark), d2 * mix(0.30, 0.35, uDark));',
        '',
        '    float topLight = smoothstep(0.45, 1.0, vUv.y) * mix(0.10, 0.18, uDark);',
        '    col = mix(col, mix(vec3(0.940, 0.960, 1.000), vec3(0.060, 0.100, 0.220), uDark), topLight);',
        '',
        '    float vig = 1.0 - smoothstep(0.35, 1.25, length(vUv - 0.5));',
        '    col *= mix(mix(0.97, 1.0, vig), mix(0.86, 1.0, vig), uDark);',
        '',
        '    gl_FragColor = vec4(col, 1.0);',
        '}'
    ].join('\n');

    function compile(gl, type, source) {
        var shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            console.warn('[优必学] 背景着色器编译失败：', gl.getShaderInfoLog(shader));
            gl.deleteShader(shader);
            return null;
        }
        return shader;
    }

    function start() {
        // 允许通过 ?bg=off 临时关闭，便于低性能设备排查
        if (/[?&]bg=off\b/.test(window.location.search)) return;

        var canvas = document.createElement('canvas');
        canvas.id = 'app-bg-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:0;pointer-events:none;display:block;';
        document.body.insertBefore(canvas, document.body.firstChild);

        var gl = canvas.getContext('webgl', {
            alpha: false,
            antialias: false,
            depth: false,
            stencil: false,
            powerPreference: 'low-power'
        }) || canvas.getContext('experimental-webgl');

        if (!gl) {
            canvas.remove();
            console.info('[优必学] 当前环境不支持 WebGL，已使用静态背景');
            return;
        }

        var vs = compile(gl, gl.VERTEX_SHADER, VERTEX_SRC);
        var fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SRC);
        if (!vs || !fs) {
            canvas.remove();
            return;
        }

        var program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            canvas.remove();
            return;
        }
        gl.useProgram(program);

        var buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

        var aPos = gl.getAttribLocation(program, 'aPos');
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

        var uRes = gl.getUniformLocation(program, 'uRes');
        var uTime = gl.getUniformLocation(program, 'uTime');
        var uDark = gl.getUniformLocation(program, 'uDark');

        // 跟随页面主题：浅色用浅色极光，深色用深色星云
        var dark = document.documentElement.getAttribute('data-bs-theme') === 'dark';

        var scale = Math.min(window.devicePixelRatio || 1, 1.5) * (window.innerWidth < 768 ? 0.5 : 0.7);
        var running = true;
        var startTime = performance.now();

        function resize() {
            var width = Math.max(1, Math.floor(window.innerWidth * scale));
            var height = Math.max(1, Math.floor(window.innerHeight * scale));
            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
            }
            gl.viewport(0, 0, width, height);
            gl.uniform2f(uRes, width, height);
        }

        function draw(seconds) {
            gl.uniform1f(uTime, seconds);
            gl.uniform1f(uDark, dark ? 1.0 : 0.0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }

        resize();

        // 主题切换时实时换色；减少动态时补画一帧
        window.addEventListener('theme:change', function (event) {
            dark = !!(event.detail && event.detail.mode === 'dark');
            if (reduceMotion) draw(0);
        });

        if (reduceMotion) {
            draw(0);
            window.addEventListener('resize', function () { resize(); draw(0); });
            return;
        }

        function frame(now) {
            if (!running) return;
            draw((now - startTime) / 1000);
            requestAnimationFrame(frame);
        }

        document.addEventListener('visibilitychange', function () {
            if (document.hidden) {
                running = false;
            } else if (!running) {
                running = true;
                startTime = performance.now() - 1000;
                requestAnimationFrame(frame);
            }
        });

        window.addEventListener('resize', resize, { passive: true });

        canvas.addEventListener('webglcontextlost', function (event) {
            event.preventDefault();
            running = false;
            canvas.remove();
        });

        requestAnimationFrame(frame);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
