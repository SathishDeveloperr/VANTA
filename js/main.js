/* ============================================================
   VANTA — cinematic scroll engine
   Two sticky "acts" scrub a chained Seedance frame sequence:
   ACT I  : reveal → the run → the canyon   (drive set)
   ACT II : night mode                       (night set)
   ============================================================ */

gsap.registerPlugin(ScrollTrigger);

const ACCENT = '#2cf6ff';
const TOP_SPEED = 250;          // HUD ceiling, mph
const DRIVE_EXIT_SPEED = 175;   // speed carried into the design interlude
const DPR_CAP = 1.5;

/* ---------- state ---------- */
const S = {
  ready: false,
  p1: 0, p2: 0,             // act progresses
  frame1: 0, frame2: 0,     // displayed (lerped) frame indices
  target1: 0, target2: 0,
  speed: 0,
  drive: [],                // Image[] — reveal+run+canyon chained
  night: [],
  driveLoaded: [], nightLoaded: [],
  revealFrac: 1 / 3,        // fraction of drive frames that are the standing-still reveal
  blur: 0,
  statsFired: false,
};
window.__vanta = S; // exposed for scroll-sync verification

/* ---------- smooth scroll ---------- */
const lenis = new Lenis({ lerp: 0.09, smoothWheel: true });
window.__lenis = lenis; // programmatic scrolls must go through Lenis, not window.scrollTo
lenis.stop();
lenis.on('scroll', (e) => {
  ScrollTrigger.update();
  const v = Math.abs(e.velocity || 0);
  S.blur = Math.min(v * 0.055, 3.2); // subtle motion-blur with scroll velocity
});
gsap.ticker.add((t) => lenis.raf(t * 1000));
gsap.ticker.lagSmoothing(0);

/* ---------- canvases ---------- */
const c1 = document.getElementById('canvas1');
const c2 = document.getElementById('canvas2');
const x1 = c1.getContext('2d');
const x2 = c2.getContext('2d');

function sizeCanvas(c) {
  const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
  const w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
}

function drawCover(ctx, c, img) {
  if (!img || !img.naturalWidth) return false;
  const cw = c.width, ch = c.height;
  const s = Math.max(cw / img.naturalWidth, ch / img.naturalHeight);
  const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
  ctx.drawImage(img, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
  return true;
}

/* nearest loaded frame at or below idx (falls back upward if none below) */
function pickFrame(set, loaded, idx) {
  idx = Math.max(0, Math.min(set.length - 1, Math.round(idx)));
  for (let i = idx; i >= 0; i--) if (loaded[i]) return set[i];
  for (let i = idx + 1; i < set.length; i++) if (loaded[i]) return set[i];
  return null;
}

/* ---------- frame loading ---------- */
const SEGS_DRIVE = ['reveal', 'run', 'canyon'];
const PRIORITY = 48;

function frameUrl(seg, i) {
  return `assets/frames/${seg}/f_${String(i + 1).padStart(4, '0')}.webp`;
}

async function loadFrames() {
  let manifest = null;
  try {
    const res = await fetch('assets/frames/manifest.json', { cache: 'no-store' });
    if (res.ok) manifest = await res.json();
  } catch (e) { /* no frames yet — dev placeholder mode */ }

  if (!manifest) { finishLoader(); return; }

  const jobs = []; // {set, loadedArr, idx, url, priority}
  let revealCount = 0, driveCount = 0;
  for (const seg of SEGS_DRIVE) {
    const n = manifest[seg] || 0;
    if (seg === 'reveal') revealCount = n;
    for (let i = 0; i < n; i++) {
      jobs.push({ set: S.drive, loaded: S.driveLoaded, idx: driveCount, url: frameUrl(seg, i) });
      driveCount++;
    }
  }
  const nightCount = manifest.night || 0;
  for (let i = 0; i < nightCount; i++) {
    jobs.push({ set: S.night, loaded: S.nightLoaded, idx: i, url: frameUrl('night', i) });
  }
  S.drive.length = driveCount; S.driveLoaded.length = driveCount;
  S.night.length = nightCount; S.nightLoaded.length = nightCount;
  S.revealFrac = driveCount ? revealCount / driveCount : 1 / 3;

  // priority = first frames of the reveal so the loader can release fast
  const priority = jobs.filter(j => j.set === S.drive && j.idx < PRIORITY);
  const rest = jobs.filter(j => !(j.set === S.drive && j.idx < PRIORITY));

  let done = 0;
  const bump = () => {
    done++;
    const pct = Math.min(100, Math.round(done / priority.length * 100));
    document.getElementById('loaderFill').style.width = pct + '%';
    document.getElementById('loaderPct').textContent = pct + '%';
  };

  const loadOne = (j) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { j.set[j.idx] = img; j.loaded[j.idx] = true; resolve(); };
    img.onerror = () => resolve();
    img.src = j.url;
  });

  const pool = async (list, width, onEach) => {
    let i = 0;
    const workers = Array.from({ length: width }, async () => {
      while (i < list.length) { const j = list[i++]; await loadOne(j); if (onEach) onEach(); }
    });
    await Promise.all(workers);
  };

  await pool(priority, 10, bump);
  finishLoader();
  pool(rest, 10, null); // stream the remainder in the background
}

function finishLoader() {
  if (S.ready) return;
  S.ready = true;
  document.getElementById('loader').classList.add('is-done');
  document.getElementById('hud').classList.add('is-on');
  lenis.start();
  ScrollTrigger.refresh();
}

/* ---------- act progress ---------- */
const st1 = ScrollTrigger.create({
  trigger: '#act1', start: 'top top', end: 'bottom bottom',
  onUpdate: (self) => { S.p1 = self.progress; },
});
const st2 = ScrollTrigger.create({
  trigger: '#act2', start: 'top top', end: 'bottom bottom',
  onUpdate: (self) => { S.p2 = self.progress; },
});

/* ---------- overlay helpers ---------- */
/* visibility ramp: 0 →(a..b)→ 1 →(c..d)→ 0 */
function ramp(p, a, b, c, d) {
  if (p <= a || p >= d) return 0;
  if (p < b) return (p - a) / (b - a);
  if (p <= c) return 1;
  return 1 - (p - c) / (d - c);
}

const ovHero = document.getElementById('ovHero');
const ovStats = document.getElementById('ovStats');
const ovCanyon = document.getElementById('ovCanyon');
const ovNight = document.getElementById('ovNight');

function setOv(el, vis, rise = 34) {
  el.style.opacity = vis.toFixed(3);
  el.style.transform = `translateY(${((1 - vis) * rise).toFixed(1)}px)`;
  el.style.filter = vis < 0.999 ? `blur(${((1 - vis) * 7).toFixed(2)}px)` : 'none';
}

/* ---------- stats count-up ---------- */
function fireStats() {
  if (S.statsFired) return;
  S.statsFired = true;
  document.querySelectorAll('.stat__val').forEach((el) => {
    const target = parseFloat(el.dataset.count);
    const decimals = parseInt(el.dataset.decimals || '0', 10);
    const group = el.dataset.group === '1';
    const obj = { v: 0 };
    gsap.to(obj, {
      v: target, duration: 1.6, ease: 'power3.out',
      onUpdate: () => {
        let out = obj.v.toFixed(decimals);
        if (group) out = Math.round(obj.v).toLocaleString('en-US');
        el.textContent = out;
      },
    });
  });
}

/* ---------- HUD ---------- */
const hud = document.getElementById('hud');
const hudMph = document.getElementById('hudMph');
const hudBar = document.getElementById('hudBarFill');
const hudMode = document.getElementById('hudMode');
const easeIO = gsap.parseEase('power2.inOut');
const easeOut = gsap.parseEase('power2.out'); // violent launch, then asymptote — it does 0-60 in 1.9s

function computeSpeed() {
  const r = Math.max(0.08, S.revealFrac); // car is stationary through the reveal
  let speed, mode, dim = false;

  if (S.p2 > 0) {
    speed = DRIVE_EXIT_SPEED + (TOP_SPEED - DRIVE_EXIT_SPEED) * easeIO(S.p2);
    mode = 'NIGHT MODE';
    dim = S.p2 >= 1; // configurator / reserve zone
  } else if (S.p1 >= 1) {
    speed = DRIVE_EXIT_SPEED;
    mode = 'TELEMETRY HOLD';
    dim = true;
  } else if (S.p1 <= r) {
    speed = 0;
    mode = 'IGNITION';
  } else {
    const t = (S.p1 - r) / (1 - r);
    speed = DRIVE_EXIT_SPEED * easeOut(t);
    mode = t > 0.62 ? 'THE CANYON' : 'DAWN RUN';
  }
  return { speed, mode, dim };
}

/* ---------- master loop ---------- */
let lastDrawn1 = -1, lastDrawn2 = -1, lastBlur = -1;

gsap.ticker.add(() => {
  // frame targets from scroll progress
  S.target1 = S.p1 * Math.max(0, S.drive.length - 1);
  S.target2 = S.p2 * Math.max(0, S.night.length - 1);
  S.frame1 += (S.target1 - S.frame1) * 0.22;
  S.frame2 += (S.target2 - S.frame2) * 0.22;

  sizeCanvas(c1); sizeCanvas(c2);

  const f1 = Math.round(S.frame1);
  if (S.drive.length) {
    const img = pickFrame(S.drive, S.driveLoaded, f1);
    if (img && f1 !== lastDrawn1) { if (drawCover(x1, c1, img)) lastDrawn1 = f1; }
  }
  const f2 = Math.round(S.frame2);
  if (S.night.length) {
    const img = pickFrame(S.night, S.nightLoaded, f2);
    if (img && f2 !== lastDrawn2) { if (drawCover(x2, c2, img)) lastDrawn2 = f2; }
  }

  // velocity motion blur (decays each tick)
  S.blur *= 0.9;
  const b = S.blur < 0.15 ? 0 : S.blur;
  if (Math.abs(b - lastBlur) > 0.05) {
    const f = b ? `blur(${b.toFixed(2)}px)` : 'none';
    c1.style.filter = f; c2.style.filter = f;
    lastBlur = b;
  }

  // overlays keyed to act progress
  const p1 = S.p1, p2 = S.p2;
  setOv(ovHero, S.ready ? ramp(p1, -1, -0.5, 0.12, 0.24) : 0, 0);
  setOv(ovStats, ramp(p1, 0.34, 0.42, 0.60, 0.70));
  setOv(ovCanyon, ramp(p1, 0.72, 0.80, 0.93, 1.0));
  setOv(ovNight, ramp(p2, 0.12, 0.26, 0.82, 0.95));
  if (p1 > 0.40 && p1 < 0.70) fireStats();

  // HUD
  const { speed, mode, dim } = computeSpeed();
  S.speed = Math.round(speed);
  hudMph.textContent = String(S.speed).padStart(3, '0');
  hudBar.style.width = (S.speed / TOP_SPEED * 100).toFixed(1) + '%';
  if (hudMode.textContent !== mode) hudMode.textContent = mode;
  hud.classList.toggle('is-dim', dim);
});

window.addEventListener('resize', () => { lastDrawn1 = -1; lastDrawn2 = -1; });

/* ---------- design cards parallax + blur-in headings ---------- */
document.querySelectorAll('.dcard').forEach((card) => {
  const s = parseFloat(card.dataset.speed || '0.06') * 900;
  gsap.fromTo(card, { y: s }, {
    y: -s, ease: 'none',
    scrollTrigger: { trigger: '#design', start: 'top bottom', end: 'bottom top', scrub: true },
  });
});

document.querySelectorAll('.design__title, .config__title, .reserve__word').forEach((el) => {
  gsap.fromTo(el,
    { opacity: 0, y: 46, filter: 'blur(14px)' },
    {
      opacity: 1, y: 0, filter: 'blur(0px)', duration: 1.1, ease: 'power3.out',
      scrollTrigger: { trigger: el, start: 'top 82%', toggleActions: 'play none none reverse' },
    });
});

/* ---------- configurator ---------- */
const PAINTS = {
  obsidian: { name: 'OBSIDIAN', desc: 'The absence of light, in paint form.' },
  ghost:    { name: 'GHOST',    desc: 'Pearl white over silence.' },
  oxide:    { name: 'OXIDE',    desc: 'Iron, oxidized at 250 mph.' },
};
const paintImgs = {
  obsidian: document.getElementById('paintImgObsidian'),
  ghost: document.getElementById('paintImgGhost'),
  oxide: document.getElementById('paintImgOxide'),
};
document.querySelectorAll('.swatch').forEach((btn) => {
  btn.addEventListener('click', () => {
    const key = btn.dataset.paint;
    document.querySelectorAll('.swatch').forEach(b => b.classList.toggle('is-active', b === btn));
    Object.entries(paintImgs).forEach(([k, img]) => img.classList.toggle('is-active', k === key));
    document.getElementById('paintName').textContent = PAINTS[key].name;
    document.getElementById('paintDesc').textContent = PAINTS[key].desc;
  });
});

/* ---------- reserve ---------- */
document.getElementById('reserveBtn').addEventListener('click', function () {
  if (this.classList.contains('is-held')) return;
  this.classList.add('is-held');
  this.querySelector('.reserve__btnlabel').textContent = 'DEPOSIT HELD — POSITION № 0042 / 299';
});

/* ---------- nav smooth anchors ---------- */
document.querySelectorAll('[data-scrollto]').forEach((a) => {
  a.addEventListener('click', (e) => {
    e.preventDefault();
    lenis.scrollTo(a.getAttribute('href'), { duration: 2.2 });
  });
});

/* ---------- go ---------- */
loadFrames();
