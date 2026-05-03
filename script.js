/* Coat — front-end
   3D scene (Three.js):
   - Volumetric particle wall (cream)
   - Particle cannon firing at the wall on a loop
   - Cannonball trail (ember) flies in arc, impact triggers wall scatter
   - Cinematic camera orbit, breathing, occasional dolly-in
   - IntersectionObserver scroll reveals
   - Waitlist form -> POST /api/waitlist
*/

(() => {
  const reduceMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;

  /* ============================================================
     Word-by-word reveal on big headlines.
     Splits each text node into <span class="word"> while preserving
     inline tags like <em> and line-breaks like <br>.
     ============================================================ */
  function splitWordsInTree(root) {
    let counter = 0;
    function process(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent;
        if (!text || !text.trim()) return;
        const tokens = text.split(/(\s+)/).filter((t) => t.length > 0);
        const frag = document.createDocumentFragment();
        tokens.forEach((t) => {
          if (/^\s+$/.test(t)) {
            frag.appendChild(document.createTextNode(t));
          } else {
            const span = document.createElement("span");
            span.className = "word";
            span.style.setProperty("--word-i", String(counter++));
            span.textContent = t;
            frag.appendChild(span);
          }
        });
        node.parentNode.replaceChild(frag, node);
      } else if (node.nodeType === Node.ELEMENT_NODE && node.tagName !== "BR") {
        const children = Array.from(node.childNodes);
        children.forEach(process);
      }
    }
    process(root);
  }

  // Apply to body copy — the actual content under the headlines
  const wordTargets = document.querySelectorAll(
    ".lede, .screen-lede, .section-lede",
  );
  wordTargets.forEach((el) => {
    // word-reveal supersedes any block-reveal on these elements
    el.classList.remove("reveal");
    el.removeAttribute("data-delay");
    splitWordsInTree(el);
    el.classList.add("word-reveal");
  });

  /* ——— Scroll reveals (block + word) ——— */
  const revealEls = document.querySelectorAll(".reveal, .word-reveal");
  if ("IntersectionObserver" in window && !reduceMotion) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("in");
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.22, rootMargin: "0px 0px -100px 0px" },
    );
    revealEls.forEach((el) => io.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add("in"));
  }

  /* ——— Scroll progress bar ——— */
  const progressEl = document.querySelector(".scroll-progress");
  if (progressEl && !reduceMotion) {
    let ticking = false;
    function updateProgress() {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      const p = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
      progressEl.style.transform = `scaleX(${p})`;
      ticking = false;
    }
    window.addEventListener(
      "scroll",
      () => {
        if (!ticking) {
          requestAnimationFrame(updateProgress);
          ticking = true;
        }
      },
      { passive: true },
    );
    updateProgress();
  }

  /* ——— Hero parallax (subtle layer separation as you leave the hero) ——— */
  const heroStage = document.querySelector("#hero .stage");
  const heroCopy = document.querySelector("#hero .hero-copy");
  if ((heroStage || heroCopy) && !reduceMotion) {
    let ticking = false;
    function updateParallax() {
      const y = window.scrollY;
      const max = window.innerHeight;
      const p = Math.min(1.5, y / max);
      if (heroStage) {
        heroStage.style.transform = `translateY(${p * 40}px)`;
        heroStage.style.opacity = String(Math.max(0, 1 - p * 0.85));
      }
      if (heroCopy) {
        heroCopy.style.transform = `translateY(${p * 14}px)`;
        heroCopy.style.opacity = String(Math.max(0, 1 - p * 0.95));
      }
      ticking = false;
    }
    window.addEventListener(
      "scroll",
      () => {
        if (!ticking) {
          requestAnimationFrame(updateParallax);
          ticking = true;
        }
      },
      { passive: true },
    );
  }

  /* ============================================================
     3D SCENE: Wall + Cannon + Cannonball, all as particles.
     ============================================================ */
  function init3D() {
    const canvas = document.getElementById("scene3d");
    if (!canvas) return;
    if (typeof THREE === "undefined") return setTimeout(init3D, 100);
    if (reduceMotion) {
      canvas.style.display = "none";
      return;
    }

    const stage = canvas.parentElement;

    /* Renderer */
    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    renderer.setClearColor(0x000000, 0);

    /* Scene */
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x06060a, 5, 13);

    /* Camera — wide enough to frame cannon + thick wall side by side */
    const camera = new THREE.PerspectiveCamera(
      44,
      stage.clientWidth / stage.clientHeight,
      0.1,
      40,
    );
    camera.position.set(3.2, 1.7, 6.6);
    camera.lookAt(-0.2, 1.0, 0);

    /* Round particle texture (shared across all systems) */
    function makeCircleTexture() {
      const size = 64;
      const c = document.createElement("canvas");
      c.width = c.height = size;
      const ctx = c.getContext("2d");
      const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.4, "rgba(255,255,255,0.85)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
      const tex = new THREE.CanvasTexture(c);
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      return tex;
    }
    const sprite = makeCircleTexture();

    /* Shared shader factory */
    function makeMat(colorHex, sizeBase) {
      return new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(colorHex) },
          uMap: { value: sprite },
          uSize: { value: sizeBase },
          uPixelRatio: { value: renderer.getPixelRatio() },
        },
        vertexShader: /* glsl */ `
          attribute float aOpacity;
          varying float vOpacity;
          uniform float uSize;
          uniform float uPixelRatio;
          void main() {
            vOpacity = aOpacity;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = uSize * uPixelRatio * (1.0 / -mv.z);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform sampler2D uMap;
          varying float vOpacity;
          void main() {
            vec4 tex = texture2D(uMap, gl_PointCoord);
            float a = tex.a * vOpacity;
            if (a < 0.01) discard;
            gl_FragColor = vec4(uColor, a);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
    }

    /* ============================================================
       1. WALL — volumetric grid of cream particles
       Real fortress thickness — 12 deep instead of 5.
       ============================================================ */
    const COLS = 36;
    const ROWS = 22;
    const DEPTH = 12;
    const SPACING = 0.075;
    const wallW = COLS * SPACING;
    const wallH = ROWS * SPACING;
    const wallD = DEPTH * SPACING;
    const WALL_OFFSET_X = 0.6; // shift wall right so cannon has room on left

    const CREN_BLOCK = 8;
    const CREN_NOTCH = 4;
    const CREN_ROWS = 3;

    const wallBases = [];
    for (let r = 0; r < ROWS; r += 1) {
      for (let c = 0; c < COLS; c += 1) {
        const fromTop = ROWS - 1 - r;
        if (fromTop < CREN_ROWS && (c % CREN_BLOCK) < CREN_NOTCH) continue;
        for (let d = 0; d < DEPTH; d += 1) {
          const jx = (Math.random() - 0.5) * SPACING * 0.3;
          const jy = (Math.random() - 0.5) * SPACING * 0.3;
          const jz = (Math.random() - 0.5) * SPACING * 0.3;
          const x = c * SPACING - wallW / 2 + jx + WALL_OFFSET_X;
          const y = r * SPACING + 0.4 + jy;
          const z = d * SPACING - wallD / 2 + jz;
          wallBases.push({ x, y, z });
        }
      }
    }

    const NW = wallBases.length;
    const wallPositions = new Float32Array(NW * 3);
    const wallOpacities = new Float32Array(NW);
    const wallData = new Array(NW);
    for (let i = 0; i < NW; i += 1) {
      const b = wallBases[i];
      wallPositions[i * 3] = b.x;
      wallPositions[i * 3 + 1] = b.y;
      wallPositions[i * 3 + 2] = b.z;
      wallOpacities[i] = 0.92;
      wallData[i] = {
        bx: b.x, by: b.y, bz: b.z,
        px: b.x, py: b.y, pz: b.z,
        vx: 0, vy: 0, vz: 0,
        ax: Math.random() * Math.PI * 2,
        ay: Math.random() * Math.PI * 2,
        az: Math.random() * Math.PI * 2,
        as: 0.4 + Math.random() * 0.5,
        state: 0,
        scatterT: 0,
        reformStart: 0,
        reformFromX: 0, reformFromY: 0, reformFromZ: 0,
        reformFromOp: 0,
      };
    }
    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute("position", new THREE.BufferAttribute(wallPositions, 3));
    wallGeo.setAttribute("aOpacity", new THREE.BufferAttribute(wallOpacities, 1));
    const wallMat = makeMat(0xece7dc, 26.0);
    const wallPoints = new THREE.Points(wallGeo, wallMat);
    scene.add(wallPoints);

    /* ============================================================
       2. CANNON — particles arranged as barrel + carriage + wheels
       ============================================================ */
    const CANNON_BASE = new THREE.Vector3(-2.4, 0.3, 1.4);
    // Barrel direction: from base toward wall (positive x, slightly upward)
    const BARREL_END = new THREE.Vector3(-1.2, 0.55, 1.0);
    const barrelDir = new THREE.Vector3().subVectors(BARREL_END, CANNON_BASE);
    const barrelLen = barrelDir.length();
    const barrelDirN = barrelDir.clone().normalize();
    // Local basis perpendicular to barrel direction
    const worldUp = new THREE.Vector3(0, 1, 0);
    const barRight = new THREE.Vector3().crossVectors(barrelDirN, worldUp).normalize();
    const barUp = new THREE.Vector3().crossVectors(barRight, barrelDirN).normalize();

    const cannonBases = [];

    // Barrel — cylinder of particles
    const SEG = 14;
    const RING = 16;
    const BARREL_R = 0.085;
    for (let s = 0; s <= SEG; s += 1) {
      const tt = s / SEG;
      const center = CANNON_BASE.clone().lerp(BARREL_END, tt);
      for (let i = 0; i < RING; i += 1) {
        const a = (i / RING) * Math.PI * 2;
        const ox = barRight.x * Math.cos(a) * BARREL_R + barUp.x * Math.sin(a) * BARREL_R;
        const oy = barRight.y * Math.cos(a) * BARREL_R + barUp.y * Math.sin(a) * BARREL_R;
        const oz = barRight.z * Math.cos(a) * BARREL_R + barUp.z * Math.sin(a) * BARREL_R;
        cannonBases.push({
          x: center.x + ox + (Math.random() - 0.5) * 0.012,
          y: center.y + oy + (Math.random() - 0.5) * 0.012,
          z: center.z + oz + (Math.random() - 0.5) * 0.012,
          isMuzzle: s >= SEG - 1,
        });
      }
    }
    // Muzzle cap — denser disk
    for (let r = 1; r < 5; r += 1) {
      const radius = (r / 5) * BARREL_R;
      const count = 14;
      for (let i = 0; i < count; i += 1) {
        const a = (i / count) * Math.PI * 2;
        const ox = barRight.x * Math.cos(a) * radius + barUp.x * Math.sin(a) * radius;
        const oy = barRight.y * Math.cos(a) * radius + barUp.y * Math.sin(a) * radius;
        const oz = barRight.z * Math.cos(a) * radius + barUp.z * Math.sin(a) * radius;
        cannonBases.push({
          x: BARREL_END.x + ox,
          y: BARREL_END.y + oy,
          z: BARREL_END.z + oz,
          isMuzzle: true,
        });
      }
    }

    // Carriage — denser cluster below barrel midpoint
    const CARRIAGE_CTR = new THREE.Vector3(
      (CANNON_BASE.x + BARREL_END.x) / 2 - 0.05,
      0.15,
      (CANNON_BASE.z + BARREL_END.z) / 2,
    );
    for (let i = 0; i < 90; i += 1) {
      // box-ish distribution
      cannonBases.push({
        x: CARRIAGE_CTR.x + (Math.random() - 0.5) * 0.7,
        y: CARRIAGE_CTR.y + (Math.random() - 0.5) * 0.22,
        z: CARRIAGE_CTR.z + (Math.random() - 0.5) * 0.42,
        isMuzzle: false,
      });
    }

    // Wheels — two rings on each side of carriage
    const wheelCenters = [
      new THREE.Vector3(CARRIAGE_CTR.x - 0.28, 0.12, CARRIAGE_CTR.z - 0.24),
      new THREE.Vector3(CARRIAGE_CTR.x + 0.28, 0.12, CARRIAGE_CTR.z - 0.24),
      new THREE.Vector3(CARRIAGE_CTR.x - 0.28, 0.12, CARRIAGE_CTR.z + 0.24),
      new THREE.Vector3(CARRIAGE_CTR.x + 0.28, 0.12, CARRIAGE_CTR.z + 0.24),
    ];
    wheelCenters.forEach((wc) => {
      const wheelR = 0.16;
      for (let i = 0; i < 22; i += 1) {
        const a = (i / 22) * Math.PI * 2;
        cannonBases.push({
          x: wc.x + (Math.random() - 0.5) * 0.05,
          y: wc.y + Math.cos(a) * wheelR,
          z: wc.z + Math.sin(a) * wheelR,
          isMuzzle: false,
        });
      }
    });

    const NC = cannonBases.length;
    const cannonPositions = new Float32Array(NC * 3);
    const cannonOpacities = new Float32Array(NC);
    const cannonData = new Array(NC);
    for (let i = 0; i < NC; i += 1) {
      const b = cannonBases[i];
      cannonPositions[i * 3] = b.x;
      cannonPositions[i * 3 + 1] = b.y;
      cannonPositions[i * 3 + 2] = b.z;
      cannonOpacities[i] = 0.78;
      cannonData[i] = {
        bx: b.x, by: b.y, bz: b.z,
        ax: Math.random() * Math.PI * 2,
        as: 0.5 + Math.random() * 0.4,
        isMuzzle: !!b.isMuzzle,
        kick: 0,
      };
    }
    const cannonGeo = new THREE.BufferGeometry();
    cannonGeo.setAttribute("position", new THREE.BufferAttribute(cannonPositions, 3));
    cannonGeo.setAttribute("aOpacity", new THREE.BufferAttribute(cannonOpacities, 1));
    const cannonMat = makeMat(0xb8aea0, 22.0); // dimmer than wall, slightly warm
    const cannonPoints = new THREE.Points(cannonGeo, cannonMat);
    scene.add(cannonPoints);

    /* ============================================================
       3. CANNONBALL — small ember-colored cluster, animated per shot
       ============================================================ */
    const NB = 28;
    const ballPositions = new Float32Array(NB * 3);
    const ballOpacities = new Float32Array(NB);
    const ballOffsets = new Array(NB);
    for (let i = 0; i < NB; i += 1) {
      // Compact cluster offset from head — most concentrated, some trail
      const cluster = i < 8;
      const r = cluster ? Math.random() * 0.05 : 0.08 + Math.random() * 0.18;
      const a = Math.random() * Math.PI * 2;
      const b = (Math.random() - 0.5) * Math.PI;
      ballOffsets[i] = {
        ox: Math.cos(a) * Math.cos(b) * r,
        oy: Math.sin(b) * r * 0.6,
        oz: Math.sin(a) * Math.cos(b) * r,
        // Trail particles lag behind head
        lag: cluster ? 0 : Math.random() * 0.18,
        // Burst velocity (used at impact)
        bvx: 0, bvy: 0, bvz: 0,
        burstActive: false,
      };
      ballPositions[i * 3] = 0;
      ballPositions[i * 3 + 1] = -100; // hide initially
      ballPositions[i * 3 + 2] = 0;
      ballOpacities[i] = 0;
    }
    const ballGeo = new THREE.BufferGeometry();
    ballGeo.setAttribute("position", new THREE.BufferAttribute(ballPositions, 3));
    ballGeo.setAttribute("aOpacity", new THREE.BufferAttribute(ballOpacities, 1));
    const ballMat = makeMat(0xff7a3c, 30.0);
    const ballPoints = new THREE.Points(ballGeo, ballMat);
    scene.add(ballPoints);

    /* ============================================================
       Shot + impact loop
       ============================================================ */
    const SHOT_INTERVAL = 3.4;
    const SHOT_DURATION = 0.72;
    const KICK_DECAY = 0.82;
    let nextShotAt = 1.4;
    let shot = null; // { start, target, t0 }

    function pickWallTarget() {
      // Random point through the wall — front-biased so impact reads from camera
      const tx = WALL_OFFSET_X + (Math.random() - 0.5) * wallW * 0.8;
      const ty = 0.4 + Math.random() * wallH * 0.85;
      // Bias toward the front face (positive z = closer to camera) but allow some depth
      const tz = wallD * 0.2 + (Math.random() - 0.5) * wallD * 0.4;
      return new THREE.Vector3(tx, ty, tz);
    }

    function fireShot(elapsed) {
      const start = BARREL_END.clone();
      const target = pickWallTarget();
      shot = { start, target, t0: elapsed };

      // Cannon kick-back — push muzzle particles backward briefly
      cannonData.forEach((d) => {
        if (d.isMuzzle) {
          d.kick = -0.12; // negative along barrel direction (kicks back)
        }
      });
    }

    function impactWall(target) {
      const RADIUS = 0.78; // bigger blast for thicker wall
      const RADIUS_SQ = RADIUS * RADIUS;
      const elapsed = clock.getElapsedTime();

      for (let i = 0; i < NW; i += 1) {
        const d = wallData[i];
        if (d.state !== 0) continue;
        const dx = d.bx - target.x;
        const dy = d.by - target.y;
        const dz = d.bz - target.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > RADIUS_SQ) continue;

        const dist = Math.sqrt(d2) || 0.01;
        const power = 0.65 + Math.random() * 0.85;
        d.vx = (dx / dist) * power + (Math.random() - 0.5) * 0.25;
        d.vy = (dy / dist) * power * 0.6 + 0.2 + Math.random() * 0.3;
        d.vz = (dz / dist) * power + (Math.random() - 0.5) * 0.25;
        d.state = 1;
        d.scatterT = elapsed;
      }

      // Cannonball burst — particles fly outward from impact
      ballOffsets.forEach((off) => {
        const a = Math.random() * Math.PI * 2;
        const b = (Math.random() - 0.5) * Math.PI;
        const speed = 0.6 + Math.random() * 0.9;
        off.bvx = Math.cos(a) * Math.cos(b) * speed;
        off.bvy = Math.sin(b) * speed + 0.3;
        off.bvz = Math.sin(a) * Math.cos(b) * speed;
        off.burstActive = true;
      });
    }

    /* ============================================================
       Render loop
       ============================================================ */
    const clock = new THREE.Clock();
    let lastT = 0;
    let running = true;
    let burstStart = -10;

    function tick() {
      if (!running) {
        requestAnimationFrame(tick);
        return;
      }
      const t = clock.getElapsedTime();
      const dt = Math.min(0.05, t - lastT);
      lastT = t;

      // Schedule shots
      if (t >= nextShotAt && !shot) {
        fireShot(t);
        nextShotAt = t + SHOT_INTERVAL;
      }

      /* Wall — ambient drift + scatter/reform */
      const wPos = wallGeo.attributes.position.array;
      const wOps = wallGeo.attributes.aOpacity.array;
      for (let i = 0; i < NW; i += 1) {
        const d = wallData[i];
        const driftX = Math.sin(t * d.as + d.ax) * 0.005;
        const driftY = Math.cos(t * d.as * 0.85 + d.ay) * 0.005;
        const driftZ = Math.sin(t * d.as * 0.7 + d.az) * 0.004;
        if (d.state === 0) {
          d.px = d.bx + driftX;
          d.py = d.by + driftY;
          d.pz = d.bz + driftZ;
          wOps[i] = 0.92;
        } else if (d.state === 1) {
          d.px += d.vx * dt;
          d.py += d.vy * dt;
          d.pz += d.vz * dt;
          d.vx *= 0.985; d.vy *= 0.985; d.vz *= 0.985;
          const fade = Math.max(0.15, 1 - (t - d.scatterT) / 1.7);
          wOps[i] = 0.92 * fade;
          if (t - d.scatterT > 1.7) {
            d.state = 2;
            d.reformStart = t;
            d.reformFromX = d.px;
            d.reformFromY = d.py;
            d.reformFromZ = d.pz;
            d.reformFromOp = wOps[i];
          }
        } else if (d.state === 2) {
          const k = Math.min(1, (t - d.reformStart) / 1.5);
          const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
          const tx = d.bx + driftX, ty = d.by + driftY, tz = d.bz + driftZ;
          d.px = d.reformFromX + (tx - d.reformFromX) * e;
          d.py = d.reformFromY + (ty - d.reformFromY) * e;
          d.pz = d.reformFromZ + (tz - d.reformFromZ) * e;
          wOps[i] = d.reformFromOp + (0.92 - d.reformFromOp) * e;
          if (k >= 1) { d.state = 0; d.vx = d.vy = d.vz = 0; }
        }
        wPos[i * 3] = d.px;
        wPos[i * 3 + 1] = d.py;
        wPos[i * 3 + 2] = d.pz;
      }
      wallGeo.attributes.position.needsUpdate = true;
      wallGeo.attributes.aOpacity.needsUpdate = true;

      /* Cannon — ambient drift + muzzle kick decay */
      const cPos = cannonGeo.attributes.position.array;
      const cOps = cannonGeo.attributes.aOpacity.array;
      for (let i = 0; i < NC; i += 1) {
        const d = cannonData[i];
        const driftX = Math.sin(t * d.as + d.ax) * 0.003;
        const driftY = Math.cos(t * d.as * 0.8 + d.ax * 1.3) * 0.003;
        // Apply kick along negative barrel direction
        const kickX = barrelDirN.x * d.kick;
        const kickY = barrelDirN.y * d.kick;
        const kickZ = barrelDirN.z * d.kick;
        cPos[i * 3] = d.bx + driftX + kickX;
        cPos[i * 3 + 1] = d.by + driftY + kickY;
        cPos[i * 3 + 2] = d.bz + kickZ;
        // Decay kick toward zero
        d.kick *= KICK_DECAY;
        // Muzzle particles glow brighter while kick is active
        cOps[i] = 0.78 + (d.isMuzzle ? Math.abs(d.kick) * 1.4 : 0);
      }
      cannonGeo.attributes.position.needsUpdate = true;
      cannonGeo.attributes.aOpacity.needsUpdate = true;

      /* Cannonball */
      const bPos = ballGeo.attributes.position.array;
      const bOps = ballGeo.attributes.aOpacity.array;
      if (shot) {
        const p = (t - shot.t0) / SHOT_DURATION;
        if (p >= 1) {
          // Impact moment
          impactWall(shot.target);
          burstStart = t;
          shot = null;
        } else {
          // Parabolic arc from start to target
          const peak = 0.5; // arc height in Y
          for (let i = 0; i < NB; i += 1) {
            const off = ballOffsets[i];
            const tp = Math.max(0, Math.min(1, p - off.lag));
            const cx = shot.start.x + (shot.target.x - shot.start.x) * tp;
            const cy = shot.start.y + (shot.target.y - shot.start.y) * tp + 4 * peak * tp * (1 - tp);
            const cz = shot.start.z + (shot.target.z - shot.start.z) * tp;
            bPos[i * 3] = cx + off.ox;
            bPos[i * 3 + 1] = cy + off.oy;
            bPos[i * 3 + 2] = cz + off.oz;
            // Head fades in, trail tapers
            const fade = 1 - off.lag / 0.18;
            bOps[i] = (i < 8 ? 1.0 : 0.7 * fade) * (tp > 0 ? 1 : 0);
          }
        }
      } else if (t - burstStart < 0.7) {
        // Impact burst — particles fly outward, fade
        const bp = (t - burstStart) / 0.7;
        for (let i = 0; i < NB; i += 1) {
          const off = ballOffsets[i];
          if (!off.burstActive) continue;
          // Head position is the target of the last shot (we track this via ball position at impact)
          bPos[i * 3] += off.bvx * dt;
          bPos[i * 3 + 1] += (off.bvy - 4 * dt) * dt; // slight gravity
          bPos[i * 3 + 2] += off.bvz * dt;
          off.bvx *= 0.94;
          off.bvy *= 0.94;
          off.bvz *= 0.94;
          bOps[i] = Math.max(0, 1 - bp);
        }
      } else {
        // Idle — hide ball
        for (let i = 0; i < NB; i += 1) bOps[i] = 0;
      }
      ballGeo.attributes.position.needsUpdate = true;
      ballGeo.attributes.aOpacity.needsUpdate = true;

      /* Camera — wider orbit + breath + dolly so the wall's depth reads */
      const orbitAngle = Math.sin(t * 0.09) * 0.55; // ±31° — wider orbit shows depth
      const baseRadius = 6.8;
      const dolly = Math.sin(t * 0.045) * 0.7;
      const radius = baseRadius - dolly;
      camera.position.x = Math.sin(orbitAngle) * radius + 0.3;
      camera.position.z = Math.cos(orbitAngle) * radius + 0.4;
      camera.position.y = 1.7 + Math.cos(t * 0.12) * 0.14;
      camera.lookAt(-0.1, 1.0, 0);

      renderer.render(scene, camera);
      requestAnimationFrame(tick);
    }
    tick();

    /* Pause when offscreen */
    const visObs = new IntersectionObserver(
      (entries) => { entries.forEach((entry) => { running = entry.isIntersecting; }); },
      { threshold: 0.05 },
    );
    visObs.observe(stage);

    /* Resize */
    function onResize() {
      const w = stage.clientWidth, h = stage.clientHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
      [wallMat, cannonMat, ballMat].forEach(m => {
        m.uniforms.uPixelRatio.value = renderer.getPixelRatio();
      });
    }
    window.addEventListener("resize", onResize);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init3D);
  } else {
    init3D();
  }

  /* Waitlist form */
  const form = document.getElementById("waitlistForm");
  const statusLine = document.getElementById("formStatus");

  async function submitWaitlist(event) {
    event.preventDefault();
    const submitButton = form.querySelector("button[type='submit']");
    const labelEl = submitButton.querySelector("span");
    const formData = new FormData(form);
    const payload = Object.fromEntries(formData.entries());

    statusLine.className = "form-status loading";
    statusLine.textContent = "Saving your spot...";
    submitButton.disabled = true;
    submitButton.dataset.label = labelEl.textContent;
    labelEl.textContent = "Sending...";

    try {
      const response = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || "Something went wrong.");
      }
      form.reset();
      statusLine.className = "form-status";
      statusLine.textContent =
        result.message || "You're on the list. We'll be in touch.";
    } catch (err) {
      statusLine.className = "form-status error";
      statusLine.textContent = err.message;
    } finally {
      submitButton.disabled = false;
      labelEl.textContent = submitButton.dataset.label || "Request access";
    }
  }

  if (form) {
    form.addEventListener("submit", submitWaitlist);
  }
})();
