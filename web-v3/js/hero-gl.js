/* ============================================================
   优必学 · 首屏 WebGL
   第一层：霓虹极光渐变（全屏着色器）
   第二层：3D 粒子知识网络（节点 + 动态连线，鼠标可推开）
   自动降级：无 WebGL / 模块加载失败 / 低帧率 / 减少动态
   ============================================================ */

const sourceCanvas = document.getElementById('heroCanvas');

if (sourceCanvas) {
    initHero(sourceCanvas).catch(() => {
        /* 任何异常都保持 CSS 渐变兜底，不打断页面 */
        if (sourceCanvas.parentNode) sourceCanvas.remove();
    });
}

async function initHero(sourceCanvas) {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isSmallScreen = window.innerWidth < 768;

    const THREE = await import('three');

    /* 用全新 canvas 替换占位节点：避免已有上下文类型冲突导致 WebGL 创建失败 */
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    sourceCanvas.replaceWith(canvas);

    const renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        alpha: false,
        powerPreference: 'high-performance'
    });
    /* 限制像素比：连线是 1px 细线，DPR 过高会被缩成半像素而糊掉 */
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    renderer.autoClear = false;

    /* ---------------- 第一层：极光背景 ---------------- */
    const quadScene = new THREE.Scene();
    const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const bgUniforms = {
        uTime: { value: 0 },
        uMouse: { value: new THREE.Vector2(0, 0) },
        uRes: { value: new THREE.Vector2(1, 1) }
    };

    quadScene.add(new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.ShaderMaterial({
            uniforms: bgUniforms,
            vertexShader: /* glsl */`
                varying vec2 vUv;
                void main() {
                    vUv = uv;
                    gl_Position = vec4(position.xy, 0.0, 1.0);
                }
            `,
            fragmentShader: /* glsl */`
                precision highp float;

                varying vec2 vUv;
                uniform float uTime;
                uniform vec2 uMouse;
                uniform vec2 uRes;

                vec2 hash2(vec2 p) {
                    p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
                    return -1.0 + 2.0 * fract(sin(p) * 43758.5453123);
                }

                float snoise(vec2 p) {
                    const float K1 = 0.366025404;
                    const float K2 = 0.211324865;
                    vec2 i = floor(p + (p.x + p.y) * K1);
                    vec2 a = p - i + (i.x + i.y) * K2;
                    float m = step(a.y, a.x);
                    vec2 o = vec2(m, 1.0 - m);
                    vec2 b = a - o + K2;
                    vec2 c = a - 1.0 + 2.0 * K2;
                    vec3 h = max(0.5 - vec3(dot(a, a), dot(b, b), dot(c, c)), 0.0);
                    vec3 n = h * h * h * h *
                        vec3(dot(a, hash2(i)), dot(b, hash2(i + o)), dot(c, hash2(i + 1.0)));
                    return dot(n, vec3(70.0));
                }

                float fbm(vec2 p) {
                    float v = 0.0;
                    float amp = 0.5;
                    for (int i = 0; i < 4; i++) {
                        v += amp * snoise(p);
                        p = p * 2.05 + 13.1;
                        amp *= 0.5;
                    }
                    return v;
                }

                float grain(vec2 p) {
                    return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
                }

                void main() {
                    vec2 p = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
                    float t = uTime * 0.055;

                    /* 两层流动场，频率偏低避免碎纹 */
                    vec2 q = vec2(
                        fbm(p * 0.72 + vec2(0.0, t)),
                        fbm(p * 0.72 + vec2(4.7, 1.2) - vec2(t * 0.8, 0.0))
                    );
                    float f = fbm(p * 1.05 + q * 1.55 + vec2(t * 0.45, 0.0));
                    float g = fbm(p * 0.55 - q * 0.85 + vec2(0.0, -t * 0.6));

                    /* 高饱和：深蓝 → 电光蓝 → 青 → 紫 → 一点点品红 */
                    vec3 col = vec3(0.012, 0.018, 0.048);
                    col = mix(col, vec3(0.000, 0.310, 0.980), smoothstep(-0.22, 0.68, f) * 0.92);
                    col = mix(col, vec3(0.110, 0.790, 0.940), smoothstep(0.08, 0.92, g) * 0.62);
                    col = mix(col, vec3(0.520, 0.290, 0.990), smoothstep(0.12, 0.96, q.x * 0.5 + 0.5) * 0.70);
                    col = mix(col, vec3(0.980, 0.360, 0.780), smoothstep(0.62, 1.05, f * 0.5 + 0.5) * 0.30);

                    /* 鼠标位置的高光，滚过时像扫过一层光 */
                    vec2 m = uMouse * vec2(uRes.x / uRes.y, 1.0) * 0.5;
                    float md = length(p - m);
                    col += vec3(0.25, 0.55, 1.00) * exp(-md * md * 3.4) * 0.42;

                    /* 中央压暗：让粒子和连线叠在暗底上发亮，同时保住标题对比 */
                    vec2 c = p * vec2(1.0, 1.32);
                    col *= 1.0 - 0.76 * exp(-dot(c, c) * 1.45);

                    /* 四周渐隐，把注意力收在标题上 */
                    col *= 1.0 - 0.62 * smoothstep(0.55, 1.5, length(p * vec2(0.55, 0.92)));

                    col += (grain(gl_FragCoord.xy + uTime) - 0.5) * 0.012;

                    gl_FragColor = vec4(col, 1.0);
                }
            `,
            depthTest: false,
            depthWrite: false
        })
    ));

    /* 背景是全屏平滑渐变：先渲到低分辨率纹理再放大，
       片元着色开销直接按面积下降，肉眼几乎看不出差别 */
    let bgScale = 0.55;
    let bgTarget = null;

    const blitScene = new THREE.Scene();
    const blitCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    /* 用 ShaderMaterial 原样透传，避免经过色彩空间转换导致背景被提亮 */
    const blitMaterial = new THREE.ShaderMaterial({
        uniforms: { uMap: { value: null } },
        vertexShader: /* glsl */`
            varying vec2 vUv;
            void main() {
                vUv = uv;
                gl_Position = vec4(position.xy, 0.0, 1.0);
            }
        `,
        fragmentShader: /* glsl */`
            precision highp float;
            varying vec2 vUv;
            uniform sampler2D uMap;
            void main() {
                gl_FragColor = texture2D(uMap, vUv);
            }
        `,
        depthTest: false,
        depthWrite: false
    });
    blitScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blitMaterial));

    function buildBgTarget(w, h) {
        if (bgTarget) bgTarget.dispose();
        const tw = Math.max(2, Math.round(w * bgScale));
        const th = Math.max(2, Math.round(h * bgScale));
        bgTarget = new THREE.WebGLRenderTarget(tw, th, {
            minFilter: THREE.LinearFilter,
            magFilter: THREE.LinearFilter,
            depthBuffer: false,
            stencilBuffer: false,
            type: THREE.UnsignedByteType
        });
        bgTarget.texture.colorSpace = THREE.NoColorSpace;
        blitMaterial.uniforms.uMap.value = bgTarget.texture;
        bgUniforms.uRes.value.set(tw, th);
    }

    /* ---------------- 第二层：3D 粒子知识网络 ---------------- */
    const netScene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
    camera.position.set(0, 0, 16);

    /* 外层只做横向拉伸，内层负责自转——否则拉长的椭圆会被转成竖的 */
    const group = new THREE.Group();
    const spin = new THREE.Group();
    group.add(spin);
    netScene.add(group);

    const NODE_COUNT = isSmallScreen ? 90 : 180;
    const RADIUS = 7.8;
    const LINK_DIST = 3.5;
    const MAX_PAIRS = isSmallScreen ? 700 : 1800;

    const nodeBase = [];
    const nodeOffset = [];
    const nodePos = [];
    const nodeSeed = new Float32Array(NODE_COUNT);

    for (let i = 0; i < NODE_COUNT; i++) {
        /* 球体内均匀分布 */
        const u = Math.random();
        const v = Math.random();
        const theta = u * Math.PI * 2;
        const phi = Math.acos(2 * v - 1);
        const r = RADIUS * Math.cbrt(Math.random() * 0.85 + 0.15);

        const base = new THREE.Vector3(
            r * Math.sin(phi) * Math.cos(theta),
            r * Math.sin(phi) * Math.sin(theta) * 0.72,
            r * Math.cos(phi) * 0.8
        );
        nodeBase.push(base);
        nodeOffset.push(new THREE.Vector3());
        nodePos.push(base.clone());
        nodeSeed[i] = Math.random();
    }

    const nodeGeo = new THREE.BufferGeometry();
    const nodePositions = new Float32Array(NODE_COUNT * 3);
    nodeGeo.setAttribute('position', new THREE.BufferAttribute(nodePositions, 3));
    nodeGeo.setAttribute('aSeed', new THREE.BufferAttribute(nodeSeed, 1));

    const nodeMaterial = new THREE.ShaderMaterial({
        uniforms: {
            uPixelRatio: { value: renderer.getPixelRatio() },
            uTime: { value: 0 }
        },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: /* glsl */`
            attribute float aSeed;
            uniform float uPixelRatio;
            uniform float uTime;
            varying float vSeed;

            void main() {
                vSeed = aSeed;
                vec4 mv = modelViewMatrix * vec4(position, 1.0);
                gl_Position = projectionMatrix * mv;
                float pulse = 0.85 + 0.15 * sin(uTime * 1.6 + aSeed * 12.0);
                gl_PointSize = (4.4 + aSeed * 5.2) * pulse * uPixelRatio * (14.0 / max(-mv.z, 0.001));
                gl_PointSize = min(gl_PointSize, 34.0);
            }
        `,
        fragmentShader: /* glsl */`
            precision mediump float;
            varying float vSeed;

            void main() {
                float d = length(gl_PointCoord - 0.5);
                if (d > 0.5) discard;
                float a = smoothstep(0.5, 0.02, d);
                vec3 c = mix(vec3(0.42, 0.78, 1.0), vec3(0.78, 0.58, 1.0), vSeed);
                gl_FragColor = vec4(c, a * 0.80);
            }
        `
    });

    const nodes = new THREE.Points(nodeGeo, nodeMaterial);
    spin.add(nodes);

    /* 连线：位置每帧更新，颜色按距离衰减 */
    const lineGeo = new THREE.BufferGeometry();
    const linePositions = new Float32Array(MAX_PAIRS * 6);
    const lineColors = new Float32Array(MAX_PAIRS * 6);
    lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
    lineGeo.setAttribute('color', new THREE.BufferAttribute(lineColors, 3));
    lineGeo.setDrawRange(0, 0);

    const lines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    }));
    spin.add(lines);

    /* ---------------- 尺寸 ---------------- */
    function resize() {
        const w = canvas.clientWidth || window.innerWidth;
        const h = canvas.clientHeight || window.innerHeight;
        renderer.setSize(w, h, false);
        const dpr = renderer.getPixelRatio();
        buildBgTarget(w * dpr, h * dpr);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        nodeMaterial.uniforms.uPixelRatio.value = renderer.getPixelRatio();
    }

    window.addEventListener('resize', resize, { passive: true });
    resize();

    /* ---------------- 鼠标 ---------------- */
    let mouseNDCx = 0;
    let mouseNDCy = 0;
    let smoothX = 0;
    let smoothY = 0;

    window.addEventListener('pointermove', (event) => {
        mouseNDCx = (event.clientX / window.innerWidth) * 2 - 1;
        mouseNDCy = -((event.clientY / window.innerHeight) * 2 - 1);
    }, { passive: true });

    /* 鼠标在 z=0 平面上的世界坐标（复用同一个向量，避免每帧新建对象） */
    const mouseVec = new THREE.Vector3();
    function mouseWorld() {
        const halfH = Math.tan((camera.fov * Math.PI) / 360) * camera.position.z;
        return mouseVec.set(
            smoothX * halfH * camera.aspect,
            smoothY * halfH,
            0
        );
    }

    /* ---------------- 每帧更新 ---------------- */
    const clock = new THREE.Clock();
    const tmp = new THREE.Vector3();
    let running = true;
    let frame = 0;

    function updateNetwork(time, mousePoint) {
        const posAttr = nodeGeo.attributes.position;
        const pushRadius = 3.4;
        const pushRadius2 = pushRadius * pushRadius;

        for (let i = 0; i < NODE_COUNT; i++) {
            const base = nodeBase[i];
            const offset = nodeOffset[i];

            /* 鼠标推开：离得越近推得越远 */
            if (mousePoint) {
                const dx = base.x + offset.x - mousePoint.x;
                const dy = base.y + offset.y - mousePoint.y;
                const d2 = dx * dx + dy * dy;
                if (d2 < pushRadius2 && d2 > 0.0001) {
                    const d = Math.sqrt(d2);
                    const force = (1 - d / pushRadius) * 0.11;
                    offset.x += (dx / d) * force;
                    offset.y += (dy / d) * force;
                    offset.z += 0.02 * (1 - d / pushRadius);
                }
            }

            /* 缓慢回弹 */
            offset.multiplyScalar(0.94);

            /* 自身呼吸漂移 */
            const s = nodeSeed[i] * 6.2831853;
            const drift = 0.16;
            tmp.set(
                base.x + offset.x + Math.sin(time * 0.6 + s) * drift,
                base.y + offset.y + Math.cos(time * 0.5 + s * 1.7) * drift,
                base.z + offset.z + Math.sin(time * 0.4 + s * 2.3) * drift
            );

            nodePos[i].copy(tmp);
            posAttr.setXYZ(i, tmp.x, tmp.y, tmp.z);
        }
        posAttr.needsUpdate = true;

        /* 每 8 帧重建一次连线拓扑，避免每帧 O(n²) 全量写入 */
        if (frame % 8 === 0) {
            let pair = 0;
            const link2 = LINK_DIST * LINK_DIST;

            for (let i = 0; i < NODE_COUNT && pair < MAX_PAIRS; i++) {
                const a = nodePos[i];
                for (let j = i + 1; j < NODE_COUNT && pair < MAX_PAIRS; j++) {
                    const b = nodePos[j];
                    const dx = a.x - b.x;
                    const dy = a.y - b.y;
                    const dz = a.z - b.z;
                    const d2 = dx * dx + dy * dy + dz * dz;
                    if (d2 > link2) continue;

                    const strength = 1 - Math.sqrt(d2) / LINK_DIST;
                    /* 灰色连线：三通道同值，整体压到很暗——它只是背景 */
                    const tone = (0.62 + 0.30 * strength) * 0.28;
                    const r = tone;
                    const g = tone;
                    const bl = tone;

                    const o = pair * 6;
                    linePositions[o] = a.x;
                    linePositions[o + 1] = a.y;
                    linePositions[o + 2] = a.z;
                    linePositions[o + 3] = b.x;
                    linePositions[o + 4] = b.y;
                    linePositions[o + 5] = b.z;

                    lineColors[o] = r * strength;
                    lineColors[o + 1] = g * strength;
                    lineColors[o + 2] = bl * strength;
                    lineColors[o + 3] = r * strength;
                    lineColors[o + 4] = g * strength;
                    lineColors[o + 5] = bl * strength;

                    pair++;
                }
            }

            lineGeo.attributes.position.needsUpdate = true;
            lineGeo.attributes.color.needsUpdate = true;
            lineGeo.setDrawRange(0, pair * 2);
        }
    }

    function draw(time) {
        bgUniforms.uTime.value = time;
        bgUniforms.uMouse.value.set(smoothX, smoothY);
        nodeMaterial.uniforms.uTime.value = time;

        /* 整体缓慢自转 + 跟随鼠标轻微倾斜 */
        spin.rotation.y = time * 0.075 + smoothX * 0.22;
        spin.rotation.x = Math.sin(time * 0.16) * 0.09 - smoothY * 0.14;

        updateNetwork(time, smoothX || smoothY ? mouseWorld() : null);

        /* 背景先渲进低分辨率纹理，再全屏贴回 */
        renderer.setRenderTarget(bgTarget);
        renderer.clear();
        renderer.render(quadScene, quadCamera);

        renderer.setRenderTarget(null);
        renderer.clear();
        renderer.render(blitScene, blitCamera);
        renderer.render(netScene, camera);
    }

    /* 帧率自适应 */
    let frames = 0;
    let mark = performance.now();
    let adapted = false;
    let tAccum = 0;

    function loop() {
        if (!running) return;

        /* 用 delta 累加，页面切到后台再回来不会时间跳变 */
        tAccum += Math.min(clock.getDelta(), 0.1);
        const t = tAccum;
        smoothX += (mouseNDCx - smoothX) * 0.06;
        smoothY += (mouseNDCy - smoothY) * 0.06;

        frame++;
        draw(t);

        frames++;
        const now = performance.now();
        if (!adapted && now - mark > 4000) {
            const fps = (frames * 1000) / (now - mark);
            /* 先降背景分辨率，再降整体像素比，最后才动连线 */
            if (fps < 50) {
                bgScale = 0.42;
                resize();
            }
            if (fps < 32) {
                renderer.setPixelRatio(1);
                resize();
            }
            if (fps < 18) {
                lines.visible = false;
            }
            adapted = true;
        }

        requestAnimationFrame(loop);
    }

    /* 减少动态：只出一帧静态构图 */
    if (reduceMotion) {
        draw(6);
        window.addEventListener('resize', () => { resize(); draw(6); });
        return;
    }

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            running = false;
        } else if (!running) {
            running = true;
            clock.getDelta();
            requestAnimationFrame(loop);
        }
    });

    canvas.addEventListener('webglcontextlost', (event) => {
        event.preventDefault();
        running = false;
        canvas.remove();
    });

    requestAnimationFrame(loop);
}
