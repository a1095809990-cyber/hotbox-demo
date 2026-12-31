/* 僵尸危机：余温街区 HOTBOX — Classic Boxhead Visuals + 4-Player Online Multiplayer */
(() => {
  'use strict';

  const D = window.HOTBOX_DATA;
  const SYS = window.HOTBOX_SYS;
  const NET = window.NET;
  const W = D.W;
  const H = D.H;
  const PAD = D.ARENA_PAD;
  const U = 32; // player normal collision diameter (2 * r=16)
  const V = 268; // base run speed
  const BASE_B = D.WEAPONS.pistol ? 155 : 155; // original red barrel center dmg
  const BASE_R = 132; // original red barrel radius
  const BASE_P = D.WEAPONS.pistol.dmg; // pistol base single bullet dmg
  const BASE_L = 100; // player max HP

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const canvasWrap = document.getElementById('canvas-wrap');
  const uiStage = document.getElementById('ui-stage');

  // Lock the 1200x720 HTML UI stage tightly to the canvas rendered scale at ANY window size
  function syncUIStageScale() {
    if (!canvasWrap || !uiStage) return;
    const s = canvasWrap.clientWidth / W;
    uiStage.style.transform = `scale(${s})`;
  }
  syncUIStageScale();
  window.addEventListener('resize', syncUIStageScale);
  if (typeof ResizeObserver !== 'undefined' && canvasWrap) {
    new ResizeObserver(syncUIStageScale).observe(canvasWrap);
  }

  // Persistent floor decal canvas (classic Boxhead blood, scorch craters, corpses, skids)
  const decalCanvas = document.createElement('canvas');
  decalCanvas.width = W;
  decalCanvas.height = H;
  const dctx = decalCanvas.getContext('2d');

  // UI refs
  const $ = (id) => document.getElementById(id);
  const hudEl = $('hud');
  const ctrlHintEl = $('ctrl-hint');
  const menuOv = $('overlay-menu');
  const drawerEl = $('ow-drawer');
  const termOv = $('overlay-terminal');
  const pauseOv = $('overlay-pause');
  const endOv = $('overlay-end');
  const toastEl = $('toast');

  // Config & Run Mode
  const cfg = {
    map: 'store',
    mode: 'solo', // 'solo' | 'coop' | 'online_host' | 'online_guest'
    ff: 'bounce', // 'bounce' | 'off' | 'hard'
  };

  let state = 'menu'; // 'menu' | 'lobby' | 'play' | 'terminal' | 'pause' | 'end'
  let arena = D.ARENAS.store;
  let lastTime = 0;
  let hitstop = 0;
  let shakeMag = 0;
  let shakeX = 0;
  let shakeY = 0;
  let toastTimer = 0;
  let worldTime = 0;

  let keys = {};
  let mouse = { x: W / 2 + 120, y: H / 2 - 40, down: false };

  // Networking state
  let remoteInputs = {}; // slot -> latest input state
  let remoteQueue = {}; // slot -> one-shot action flags
  let onlineRoster = []; // [{slot, name}]
  let snapshotTimer = 0;
  let inputTimer = 0;
  let netEvents = []; // queued decal/sfx/fx events sent by host each snapshot
  let pendingActions = { dash: false, barrel: false, wall: false, detonate: false, pressE: false };
  let termVotes = {}; // slot -> cardIdx
  let currentTermChoices = [];
  let myPing = 0;
  let latestRoom = null;

  // Entities
  let players = [];
  let enemies = [];
  let bullets = [];
  let fireballs = [];
  let barrels = [];
  let walls = [];
  let beams = [];
  let arcs = [];
  let particles = [];
  let popups = [];
  let fireZones = [];
  let miniMines = [];
  let pickups = [];
  let terminal = null;

  // Wave & stats
  let waveIdx = 0;
  let endless = false;
  let spawnRemain = 0;
  let spawnTimer = 0;
  let waveClearDelay = 0;
  let heat = 0;
  let maxHeat = 0;
  let score = 0;
  let kills = 0;
  let bestBlastKills = 0;
  let hijackCount = 0;
  let parryCount = 0;
  let pinKillCount = 0;
  let chainGroupCounter = 1;
  let chainStats = {};
  let activeMods = [];
  let modSet = new Set();
  // Five-system runtime state (01, S1-S5)
  let nextEntId = 1;
  let battleTime = 0;
  let activeMut = null; // 'M1'..'M5' | null
  let mutExpireWave = -1; // exclusive waveIdx where mutation expires
  let lastMutId = null;
  let mutPending = false; // wave 2/4/endless+2 triggers mutation pick after normal terminal
  let mutPhase = false; // true when terminal overlay shows S2 mutation cards
  let mutTimer = 0; // 12s online countdown
  let pendingEndlessMut = false;
  let zombieSpawnCount = 0;
  let splitSpawns = []; // {x,y,t}
  let spawnDirIdx = 0;
  let oilState = { timer: 0, dur: 0, burn: 0, tick: 0 }; // E3 puddle oil
  let trainElectric = { marked: false, warn: 0, dur: 0, tick: 0, ticksLeft: 0 }; // E7 electrified train track
  let railSweeps = []; // E5 train reflection short sweeps
  let railLines = []; // W9 high-voltage corridors
  let railHistory = []; // K4 recent primary rail segments for crossfire
  let crossfirePairCd = {}; // '1-2' -> expire battleTime
  let pinchPairCd = {}; // 'w1-w2' -> expire battleTime
  let pinchLocked = new Set(); // 'w1-w2' until walls separate (E2)
  let sentryState = [{ wallId: 0, cd: 0 }, { wallId: 0, cd: 0 }]; // M5
  let sentryRebindCd = 0;
  let bossPuddleSec = 0;
  let bossJunctionRetrig = false;
  let bossHitVolley = {}; // playerId -> lastTime
  let extraBossDmgBucket = []; // rolling 1s 0.035M cap
  let fusionUnlocked = false;
  let lastToastFusion = '';
  let fusionState = {}; // playerId -> per-fusion counters/marks
  let bossThrowIndicator = null; // {x,y,t,r}

  function getWaveH() {
    const scale = (endless ? 1 + (waveIdx - D.WAVES.length + 1) * 0.18 : 1) * (1 + Math.max(0, players.length - 1) * 0.18);
    return 44 * scale;
  }

  function getFS(pid) {
    if (!fusionState[pid]) {
      fusionState[pid] = {
        w1Stacks: 0, w1Cd: 0,
        w2TargetId: 0, w2Exp: 0, w2Cd: 0,
        w3TargetId: 0, w3Hits: 0, w3Last: -99, w3ReadyExp: 0, w3Cd: 0,
        w4Marks: [], w4Cd: 0, // [{eid, exp}]
        w6Hits: 0, w6Stacks: 0, w6Cd: 0,
        w7Cd: 0,
        w8Count: 0, w8Last: -99,
        w10Map: {}, // eid -> {n, last, cd}
        lastFusionId: null,
        m1RicoCd: 0,
      };
    }
    return fusionState[pid];
  }

  function getPlayerFusion(p) {
    if (!fusionUnlocked || !p || !p.slots || p.slots.length < 2) return null;
    return SYS.getFusion(p.slots[0], p.slots[1]);
  }

  function syncPlayerFusion(p) {
    const fs = getFS(p.id);
    const f = getPlayerFusion(p);
    const fid = f ? f.id : null;
    if (fid !== fs.lastFusionId) {
      // Clear old charges, keep remaining trigger CDs per S3!
      fs.w1Stacks = 0; fs.w2TargetId = 0; fs.w2Exp = 0;
      fs.w3TargetId = 0; fs.w3Hits = 0; fs.w3ReadyExp = 0;
      fs.w4Marks = []; fs.w6Hits = 0; fs.w6Stacks = 0;
      fs.w8Count = 0; fs.w10Map = {};
      fs.lastFusionId = fid;
      if (f && f.id !== lastToastFusion && p.id === mySlotNum()) {
        lastToastFusion = f.id;
        showToast(`融合激活：${f.name} — ${f.desc}`, 2.6);
      }
    }
    return f;
  }

  function isPointInDanger(x, y, lookahead = 0.6) {
    if (arena.hasTrain && (trainState === 'warn' || trainState === 'pass' || trainElectric.dur > 0 || trainElectric.warn > 0)) {
      if (y > arena.trackY - arena.trackH / 2 - 12 && y < arena.trackY + arena.trackH / 2 + 12) return true;
    }
    if (puddleCharge > 0 || oilState.burn > 0) {
      for (const pz of arena.puddles) {
        if (x > pz.x && x < pz.x + pz.w && y > pz.y && y < pz.y + pz.h) return true;
      }
    }
    for (const b of barrels) {
      if (!b.dead && b.fused && b.fuseTimer <= lookahead + 0.1) {
        const br = (b.overcharged ? 175 : BASE_R) + 18;
        if (dist(x, y, b.x, b.y) <= br) return true;
      }
    }
    return false;
  }

  function safeShiftPlayer(p, dx, dy, maxDist) {
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) return 0;
    const ux = dx / len, uy = dy / len;
    const steps = 10;
    let lastSafeX = p.x, lastSafeY = p.y, moved = 0;
    for (let i = 1; i <= steps; i++) {
      const d = (maxDist * i) / steps;
      const nx = clamp(p.x + ux * d, PAD + p.r, W - PAD - p.r);
      const ny = clamp(p.y + uy * d, PAD + p.r, H - PAD - p.r);
      const probe = { x: nx, y: ny };
      let blocked = false;
      for (const r of arena.pillars) if (resolveCircleRect(probe, p.r, r)) { blocked = true; break; }
      if (!blocked) {
        for (const w of walls) if (resolveCircleRect(probe, p.r, w)) { blocked = true; break; }
      }
      if (blocked || isPointInDanger(nx, ny, SYS.CFG.safeLookahead)) break;
      lastSafeX = nx; lastSafeY = ny; moved = d;
    }
    if (moved < U * SYS.CFG.safeMinU) return 0;
    p.x = lastSafeX; p.y = lastSafeY;
    return moved;
  }

  // Hazards
  let puddleCharge = 0;
  let junctionCd = 0;
  let trainTimer = 18;
  let trainState = 'idle';
  let trainWarnT = 0;
  let trainX = -320;
  let trainHitSet = new Set();

  // Helpers
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const dist = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1);
  const rand = (a, b) => a + Math.random() * (b - a);
  const hasMod = (id) => modSet.has(id);
  const isHostSide = () => cfg.mode !== 'online_guest';
  const mySlotNum = () => (cfg.mode === 'online_guest' || cfg.mode === 'online_host') ? NET.slot : 1;

  function queueEvt(ev) {
    if (cfg.mode === 'online_host' && netEvents.length < 180) netEvents.push(ev);
  }

  function playSfx(name, arg) {
    if (window.SFX && typeof window.SFX[name] === 'function') {
      if (arg !== undefined) window.SFX[name](arg);
      else window.SFX[name]();
    }
    if (cfg.mode === 'online_host') queueEvt({ t: 'sfx', n: name, a: arg });
  }

  function showToast(msg, dur = 2.0, replicate = true) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    toastTimer = dur;
    if (replicate && cfg.mode === 'online_host') queueEvt({ t: 'toast', m: msg, d: dur });
  }

  function addShake(amount, dirX = 0, dirY = 0) {
    shakeMag = Math.min(22, Math.max(shakeMag, amount));
    if (dirX || dirY) {
      shakeX += dirX * amount * 0.4;
      shakeY += dirY * amount * 0.4;
    }
    if (cfg.mode === 'online_host' && amount >= 6) queueEvt({ t: 'shake', m: amount });
  }

  function addHitstop(sec) {
    if (cfg.mode === 'online_host') sec = Math.min(sec, 0.028);
    hitstop = Math.max(hitstop, sec);
  }

  function addPopup(x, y, text, color = '#ffcb2b', size = 16, fromNet = false) {
    popups.push({ x, y, text, color, size, life: 0.92, maxLife: 0.92, vy: -58 });
    if (!fromNet && cfg.mode === 'online_host') queueEvt({ t: 'pop', x: Math.round(x), y: Math.round(y), s: text, c: color, z: size });
  }

  function spawnParticles(x, y, color, count = 10, spd = 220, size = 4, life = 0.45, fromNet = false) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = rand(spd * 0.25, spd);
      particles.push({
        x, y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        size: rand(size * 0.55, size * 1.25),
        color,
        life: rand(life * 0.55, life),
        maxLife: life,
        drag: 0.91,
      });
    }
    if (!fromNet && cfg.mode === 'online_host') {
      queueEvt({ t: 'pt', x: Math.round(x), y: Math.round(y), c: color, n: Math.min(count, 16), sp: spd, sz: size, l: life });
    }
  }

  function addRing(x, y, maxR, color, life = 0.24, fromNet = false) {
    particles.push({ ring: true, x, y, r: 10, maxR, color, life, maxLife: life });
    if (!fromNet && cfg.mode === 'online_host') queueEvt({ t: 'ring', x: Math.round(x), y: Math.round(y), r: maxR, c: color, l: life });
  }

  function pushArc(x1, y1, x2, y2, color = '#00c8ff', life = 0.16) {
    arcs.push({ x1, y1, x2, y2, life, color });
    if (cfg.mode === 'online_host') {
      queueEvt({ t: 'arc', x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2), c: color });
    }
  }

  function pushBeam(x1, y1, x2, y2, width = 4, color = '#00bfff', life = 0.24) {
    beams.push({ x1, y1, x2, y2, life, maxLife: life, width, color });
    if (cfg.mode === 'online_host') {
      queueEvt({ t: 'bm', x1: Math.round(x1), y1: Math.round(y1), x2: Math.round(x2), y2: Math.round(y2), w: width, c: color });
    }
  }

  // Classic Boxhead juicy bright-floor decals!
  function decalBlood(x, y, r = 10, color = 'rgba(182,18,18,0.68)', fromNet = false) {
    dctx.save();
    dctx.fillStyle = color;
    dctx.beginPath();
    dctx.arc(x, y, r, 0, Math.PI * 2);
    dctx.fill();
    for (let i = 0; i < 5; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = rand(r * 0.5, r * 1.9);
      dctx.beginPath();
      dctx.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, rand(2, r * 0.44), 0, Math.PI * 2);
      dctx.fill();
    }
    dctx.restore();
    if (!fromNet && cfg.mode === 'online_host') queueEvt({ t: 'bld', x: Math.round(x), y: Math.round(y), r: Math.round(r), c: color });
  }

  function decalScorch(x, y, r = 60, fromNet = false) {
    dctx.save();
    const g = dctx.createRadialGradient(x, y, r * 0.14, x, y, r);
    g.addColorStop(0, 'rgba(26,22,20,0.62)');
    g.addColorStop(0.55, 'rgba(42,36,30,0.34)');
    g.addColorStop(1, 'rgba(42,36,30,0)');
    dctx.fillStyle = g;
    dctx.beginPath();
    dctx.arc(x, y, r, 0, Math.PI * 2);
    dctx.fill();
    dctx.restore();
    if (!fromNet && cfg.mode === 'online_host') queueEvt({ t: 'scr', x: Math.round(x), y: Math.round(y), r: Math.round(r) });
  }

  function decalSkid(x, y, w, h) {
    dctx.fillStyle = 'rgba(42,38,32,0.18)';
    dctx.fillRect(x - w / 2, y - h / 2, w, h);
  }

  function decalCorpse(x, y, angle, color = '#4d6941', size = 14, fromNet = false) {
    dctx.save();
    dctx.translate(x, y);
    dctx.rotate(angle);
    dctx.fillStyle = 'rgba(165,16,16,0.58)';
    dctx.fillRect(-size * 0.95, -size * 0.55, size * 1.9, size * 1.1);
    dctx.fillStyle = color;
    dctx.globalAlpha = 0.55;
    dctx.fillRect(-size * 0.55, -size * 0.36, size * 1.1, size * 0.72);
    dctx.restore();
    if (!fromNet && cfg.mode === 'online_host') queueEvt({ t: 'crp', x: Math.round(x), y: Math.round(y), a: +angle.toFixed(2), c: color, s: Math.round(size) });
  }

  function addHeat(n) {
    heat = clamp(heat + n, 0, 999);
    if (heat > maxHeat) maxHeat = Math.floor(heat);
  }

  // Geometry
  function resolveCircleRect(c, r, rect) {
    const cx = clamp(c.x, rect.x, rect.x + rect.w);
    const cy = clamp(c.y, rect.y, rect.y + rect.h);
    const dx = c.x - cx;
    const dy = c.y - cy;
    const d2 = dx * dx + dy * dy;
    if (d2 >= r * r) return false;
    const d = Math.sqrt(d2);
    if (d > 0.0001) {
      const push = r - d;
      c.x += (dx / d) * push;
      c.y += (dy / d) * push;
    } else {
      const left = c.x - rect.x;
      const right = rect.x + rect.w - c.x;
      const top = c.y - rect.y;
      const bot = rect.y + rect.h - c.y;
      const m = Math.min(left, right, top, bot);
      if (m === left) c.x = rect.x - r;
      else if (m === right) c.x = rect.x + rect.w + r;
      else if (m === top) c.y = rect.y - r;
      else c.y = rect.y + rect.h + r;
    }
    return true;
  }

  function rectOverlap(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function rayRectHit(ox, oy, dx, dy, rect, maxDist = 2000) {
    const invX = dx !== 0 ? 1 / dx : 1e9;
    const invY = dy !== 0 ? 1 / dy : 1e9;
    const t1 = (rect.x - ox) * invX;
    const t2 = (rect.x + rect.w - ox) * invX;
    const t3 = (rect.y - oy) * invY;
    const t4 = (rect.y + rect.h - oy) * invY;
    const tmin = Math.max(Math.min(t1, t2), Math.min(t3, t4));
    const tmax = Math.min(Math.max(t1, t2), Math.max(t3, t4));
    if (tmax < 0 || tmin > tmax || tmin < 0.001 || tmin > maxDist) return null;
    const hx = ox + dx * tmin;
    const hy = oy + dy * tmin;
    const eps = 1.5;
    let nx = 0, ny = 0;
    if (Math.abs(hx - rect.x) < eps) nx = -1;
    else if (Math.abs(hx - (rect.x + rect.w)) < eps) nx = 1;
    else if (Math.abs(hy - rect.y) < eps) ny = -1;
    else ny = 1;
    return { t: tmin, x: hx, y: hy, nx, ny };
  }

  function rayCircleDist(ox, oy, dx, dy, cx, cy, cr, maxLen) {
    const fx = cx - ox;
    const fy = cy - oy;
    const proj = fx * dx + fy * dy;
    if (proj < -cr || proj > maxLen + cr) return false;
    const t = clamp(proj, 0, maxLen);
    return dist(ox + dx * t, oy + dy * t, cx, cy) <= cr;
  }

  function makePlayer(slot, name, x, y) {
    const hero = D.HEROES[(slot - 1) % D.HEROES.length];
    return {
      id: slot,
      name: name || `P${slot}`,
      x, y,
      vx: 0, vy: 0,
      r: 16,
      angle: -0.6,
      hp: 100,
      maxHp: 100,
      shield: 40,
      maxShield: 40,
      shieldDelay: 0,
      invuln: 0,
      speed: 268,
      dashT: 0,
      dashCd: 0,
      dashVx: 0,
      dashVy: 0,
      slots: slot === 1 ? ['pistol', 'shotgun'] : (cfg.mode === 'coop' ? ['uzi', 'pistol'] : ['pistol', 'shotgun']),
      activeSlot: 0,
      ammo: {
        pistol: D.WEAPONS.pistol.mag,
        shotgun: D.WEAPONS.shotgun.mag,
        railgun: D.WEAPONS.railgun.mag,
        uzi: D.WEAPONS.uzi.mag,
        arc: D.WEAPONS.arc.mag,
      },
      fireCd: 0,
      barrelCd: 0,
      wallCd: 0,
      bob: 0,
      flash: 0,
      dead: false,
      dashCharges: 1,
      dashRecovCd: 0,
      lastDashAt: -99,
      inputHist: [], // [{t, ix, iy}] for K6 rescue
      k1Cd: 0,
      k6Cd: 0,
      k6Immune: 0,
      lastCoopMoveAt: -99,
      cannonT: 0, cannonVx: 0, cannonVy: 0, cannonHits: new Set(),
      colorHead: hero.head,
      colorBody: hero.body,
      colorPants: hero.pants,
      skin: hero.skin,
      hair: hero.hair,
      visor: hero.visor,
      vest: hero.vest,
    };
  }

  function drawArenaStaticMarkings() {
    dctx.save();
    if (arena.id === 'store') {
      dctx.strokeStyle = 'rgba(220,170,25,0.45)';
      dctx.lineWidth = 4;
      dctx.setLineDash([16, 12]);
      dctx.strokeRect(PAD + 22, PAD + 22, W - (PAD + 22) * 2, H - (PAD + 22) * 2);
      dctx.setLineDash([]);
      dctx.fillStyle = 'rgba(55,48,40,0.12)';
      dctx.font = '900 46px "Arial Black", sans-serif';
      dctx.textAlign = 'center';
      dctx.fillText('BOXVILLE MART', W / 2, H / 2 - 175);
    } else if (arena.id === 'subway') {
      const ty = arena.trackY - arena.trackH / 2;
      // Warning yellow platform edges
      dctx.fillStyle = '#e5b822';
      dctx.fillRect(PAD, ty - 10, W - PAD * 2, 10);
      dctx.fillRect(PAD, ty + arena.trackH, W - PAD * 2, 10);
      dctx.fillStyle = '#2d3138';
      dctx.fillRect(PAD, ty, W - PAD * 2, arena.trackH);
      // Sleepers
      dctx.fillStyle = '#4f463c';
      for (let x = PAD + 10; x < W - PAD; x += 34) {
        dctx.fillRect(x, ty + 10, 12, arena.trackH - 20);
      }
      // Steel rails
      dctx.fillStyle = '#adb7c4';
      dctx.fillRect(PAD, ty + 20, W - PAD * 2, 6);
      dctx.fillRect(PAD, ty + arena.trackH - 26, W - PAD * 2, 6);
    }
    dctx.restore();
  }

  function resetRun(roster = null) {
    arena = D.ARENAS[cfg.map];
    dctx.clearRect(0, 0, W, H);
    drawArenaStaticMarkings();

    enemies = [];
    bullets = [];
    fireballs = [];
    barrels = [];
    walls = [];
    beams = [];
    arcs = [];
    particles = [];
    popups = [];
    fireZones = [];
    miniMines = [];
    pickups = [];
    terminal = null;
    netEvents = [];
    remoteInputs = {};
    remoteQueue = {};
    termVotes = {};

    waveIdx = 0;
    endless = false;
    heat = 0;
    maxHeat = 0;
    score = 0;
    kills = 0;
    bestBlastKills = 0;
    hijackCount = 0;
    parryCount = 0;
    pinKillCount = 0;
    chainStats = {};
    activeMods = [];
    modSet = new Set();
    nextEntId = 1;
    battleTime = 0;
    activeMut = null;
    mutExpireWave = -1;
    lastMutId = null;
    mutPending = false;
    mutPhase = false;
    mutTimer = 0;
    pendingEndlessMut = false;
    zombieSpawnCount = 0;
    splitSpawns = [];
    spawnDirIdx = 0;
    oilState = { timer: 0, dur: 0, burn: 0, tick: 0 };
    trainElectric = { marked: false, warn: 0, dur: 0, tick: 0, ticksLeft: 0 };
    railSweeps = [];
    railLines = [];
    railHistory = [];
    crossfirePairCd = {};
    pinchPairCd = {};
    pinchLocked = new Set();
    sentryState = [{ wallId: 0, cd: 0 }, { wallId: 0, cd: 0 }];
    sentryRebindCd = 0;
    bossPuddleSec = 0;
    bossJunctionRetrig = false;
    bossHitVolley = {};
    extraBossDmgBucket = [];
    fusionUnlocked = false;
    lastToastFusion = '';
    fusionState = {};
    bossThrowIndicator = null;

    puddleCharge = 0;
    junctionCd = 0;
    trainTimer = 18;
    trainState = 'idle';
    trainWarnT = 0;
    trainX = -320;
    trainHitSet.clear();

    players = [];
    if (roster && roster.length > 0) {
      const n = roster.length;
      roster.forEach((r, idx) => {
        const sx = W / 2 + (idx - (n - 1) / 2) * 76;
        players.push(makePlayer(r.slot, r.name, sx, H / 2 + 165));
      });
    } else if (cfg.mode === 'coop') {
      players.push(makePlayer(1, 'P1', W / 2 - 48, H / 2 + 165));
      players.push(makePlayer(2, 'P2', W / 2 + 48, H / 2 + 165));
    } else {
      const nick = ($('inp-nick').value || '').trim() || 'P1';
      players.push(makePlayer(1, nick, W / 2, H / 2 + 165));
    }

    if (isHostSide()) {
      spawnBarrel(W / 2 - 140, H / 2 + 30);
      spawnBarrel(W / 2 + 140, H / 2 + 30);
      spawnBarrel(W / 2, 165);
      startWave(0);
    }
    hudWpnKey = '';
    hudModKey = '';
    hudSquadKey = '';
    updateHUD();
  }

  function startWave(idx) {
    // Expire S2 mutation cleanly when moving past its 2-wave window
    if (activeMut && mutExpireWave >= 0 && idx >= mutExpireWave) {
      const old = activeMut;
      activeMut = null;
      mutExpireWave = -1;
      if (old === 'M2') players.forEach((pl) => { pl.dashCharges = Math.min(1, pl.dashCharges); });
      if (old === 'M5') sentryState = [{ wallId: 0, cd: 0 }, { wallId: 0, cd: 0 }];
      showToast(`变异 ${old} 已结束`, 1.6);
    }
    waveIdx = idx;
    const base = D.WAVES[Math.min(idx, D.WAVES.length - 1)];
    const mult = idx >= D.WAVES.length ? 1 + (idx - D.WAVES.length + 1) * 0.25 : 1;
    const pMult = 1 + Math.max(0, players.length - 1) * 0.34;
    spawnRemain = Math.floor(base.total * mult * pMult);
    spawnTimer = 0.6;
    waveClearDelay = 0;
    playSfx('waveStart');
    const label = idx >= D.WAVES.length ? `无尽加班 · WAVE ${idx + 1}` : base.label;
    showToast(label, 2.2);

    if (base.boss && (idx === D.WAVES.length - 1 || (endless && (idx + 1) % 3 === 0))) {
      spawnEnemy('boss', W / 2, 92);
    }
  }

  function getWaveCfg() {
    const base = D.WAVES[Math.min(waveIdx, D.WAVES.length - 1)];
    if (waveIdx >= D.WAVES.length) {
      return {
        interval: Math.max(0.24, base.interval - 0.04 * (waveIdx - D.WAVES.length)),
        runner: 0.34,
        brute: 0.22,
        devil: Math.min(0.38, 0.22 + 0.03 * (waveIdx - D.WAVES.length)),
        boss: (waveIdx + 1) % 3 === 0,
      };
    }
    return base;
  }

  function spawnEnemy(type, x, y, opts = null) {
    const isMini = !!(opts && opts.isMini);
    const sp = arena.spawns[Math.floor(Math.random() * arena.spawns.length)];
    const px = x ?? sp.x + rand(-18, 18);
    const py = y ?? sp.y + rand(-18, 18);
    const hpScale = (endless ? 1 + (waveIdx - D.WAVES.length + 1) * 0.18 : 1) * (1 + Math.max(0, players.length - 1) * 0.18);
    // Classic Boxhead iconic palettes!
    const e = {
      eid: nextEntId++,
      type,
      x: clamp(px, PAD + 22, W - PAD - 22),
      y: clamp(py, PAD + 22, H - PAD - 22),
      vx: 0, vy: 0,
      r: 14,
      hp: 44 * hpScale,
      maxHp: 44 * hpScale,
      speed: rand(88, 108),
      dmg: 14,
      atkCd: 0,
      fireCd: rand(1.4, 2.4),
      chargeT: 0,
      chargeVx: 0,
      chargeVy: 0,
      stun: 0,
      hitFlash: 0,
      bob: rand(0, 10),
      color: '#e6ecf0',
      head: '#a6c4d8',
      isMini,
      splitMark: false,
      rushMark: false,
      rushState: 'idle', rushT: 0, rushCd: 0, rushDirX: 0, rushDirY: 0, rushHitDone: false,
      devilShotN: 0,
      brutePushT: 0, brutePushCd: 0, bruteWallId: 0,
      eleHitOnce: false,
    };
    if (type === 'zombie' && !isMini) {
      zombieSpawnCount++;
      if (activeMut === 'M1' && zombieSpawnCount % SYS.CFG.M1.everyN === 0) e.splitMark = true;
      if (activeMut === 'M2' && zombieSpawnCount % SYS.CFG.M2.everyN === 0) e.rushMark = true;
    }
    if (type === 'runner') {
      e.r = 12; e.hp = 26 * hpScale; e.maxHp = e.hp; e.speed = rand(148, 174);
      e.color = '#9e1919'; e.head = '#b5cede';
    } else if (type === 'brute') {
      e.r = 20; e.hp = 148 * hpScale; e.maxHp = e.hp; e.speed = rand(66, 78); e.dmg = 22;
      e.color = '#d8cfb8'; e.head = '#e6dec8';
    } else if (type === 'devil') {
      e.r = 18; e.hp = 112 * hpScale; e.maxHp = e.hp; e.speed = rand(84, 98); e.dmg = 18;
      e.color = '#c91f1f'; e.head = '#e02822'; e.fireCd = rand(1.1, 2.0);
    } else if (type === 'boss') {
      e.r = 34; e.hp = 1450 * hpScale; e.maxHp = e.hp; e.speed = 92; e.dmg = 30;
      e.color = '#8a1010'; e.head = '#e62420'; e.fireCd = 1.6;
      e.bossPhase = 1;
      e.bossAction = 'chase';
      e.bossTimer = SYS.CFG.boss.B1.chase;
      e.bossAngle = Math.PI / 2;
      e.bossArmL = 0; e.bossArmR = 0;
      e.bossBothBroken = false;
      e.bossStunImmune = 0;
      e.bossTrainHits = 0; e.bossTrainSet = new Set();
      e.bossPuddleHits = 0;
      e.bossGrabBarrel = null;
      e.bossChargeIdx = 0;
      extraBossDmgBucket = [];
      bossPuddleSec = 0;
      if (arena.junction && junctionCd > 0 && !bossJunctionRetrig) {
        junctionCd = 0; bossJunctionRetrig = true;
        addPopup(arena.junction.x, arena.junction.y - 26, '配电箱可再触发！', '#ffcb2b', 14);
      }
    }
    enemies.push(e);
  }

  function spawnBarrel(x, y, attachedWall = null) {
    if (barrels.length > 22) {
      const oldest = barrels.find((b) => !b.fused);
      if (oldest) explodeBarrel(oldest, false);
    }
    const b = {
      bid: nextEntId++,
      x: clamp(x, PAD + 16, W - PAD - 16),
      y: clamp(y, PAD + 16, H - PAD - 16),
      vx: 0, vy: 0,
      r: 14,
      fused: false,
      fuseTimer: 0,
      fuseMax: 0.45,
      tickTimer: 0,
      overcharged: false,
      tesla: false, teslaTimer: 0, teslaRounds: 0, teslaTick: 0, // E1
      oilLeaked: false, oilContact: 0, // E3
      kicked: false,
      kickedByDevil: false,
      devilIgnited: false,
      bossThrown: false, wasBossThrown: false, bossThrowT: 0, bossThrowSx: 0, bossThrowSy: 0, bossThrowTx: 0, bossThrowTy: 0, bossThrowBonusDone: false, // B3
      lastKicker: 0, dashKickStamp: -99, relayStacks: 0, relayExp: -99, fuseAdded: 0, // K3
      chainGroup: 0,
      chainDepth: 0,
      attachedWall,
      offsetX: 0,
      offsetY: 0,
    };
    if (attachedWall) {
      b.offsetX = b.x - (attachedWall.x + attachedWall.w / 2);
      b.offsetY = b.y - (attachedWall.y + attachedWall.h / 2);
    }
    barrels.push(b);
    return b;
  }

  function spawnWall(p, tx, ty) {
    if (walls.length >= 6) {
      const old = walls.shift();
      spawnParticles(old.x + old.w / 2, old.y + old.h / 2, '#9aa0a8', 12, 180, 5, 0.35);
      for (const b of barrels) if (b.attachedWall === old) b.attachedWall = null;
    }
    const ang = Math.atan2(ty - p.y, tx - p.x);
    const horizontal = Math.abs(Math.cos(ang)) < Math.abs(Math.sin(ang));
    const w = horizontal ? 92 : 26;
    const h = horizontal ? 26 : 92;
    const wx = clamp(tx - w / 2, PAD + 8, W - PAD - w - 8);
    const wy = clamp(ty - h / 2, PAD + 8, H - PAD - h - 8);
    const wall = {
      wid: nextEntId++,
      x: wx, y: wy, w, h,
      vx: 0, vy: 0,
      hp: 260,
      maxHp: 260,
      charged: 0,
      chargedBy: 0, chargedAt: -99, // K2
      storedFire: 0, // E4
      k2T: 0, k2Cd: 0, k2Hits: new Set(), // K2 EM boost
      lastPusher: 0, lastPushAt: -99, lastPushEnemy: false, // K5 / M4
      stillT: 0, // M5 sentry
      flash: 0,
      prism: hasMod('prism_wall'),
      hitCooldown: new Map(),
      pushHitSet: new Set(),
    };
    walls.push(wall);
    playSfx('placeWall');
    spawnParticles(wx + w / 2, wy + h / 2, '#d9d3c3', 8, 120, 4, 0.25);

    if (hasMod('auto_rig')) {
      const backX = wx + w / 2 + Math.cos(ang) * (horizontal ? 0 : 28);
      const backY = wy + h / 2 + Math.sin(ang) * (horizontal ? 28 : 0);
      spawnBarrel(backX, backY, wall);
    }
    return wall;
  }

  function igniteBarrel(b, fuseSec, devilIgnited = false, chainGroup = 0, chainDepth = 0, overcharged = false) {
    if (!b || b.dead || b.bossThrown) return;
    if (overcharged) {
      // E1/Overcharge mutually exclusive — first wins, already fused cannot charge!
      if (b.tesla || b.fused) return;
      b.overcharged = true;
    }
    if (b.fused) {
      // Earlier effective fuse wins (never lengthen here)
      if (fuseSec < b.fuseTimer) {
        b.fuseTimer = fuseSec;
        b.fuseMax = Math.max(b.fuseMax, fuseSec);
      }
      if (devilIgnited) b.devilIgnited = true;
      return;
    }
    b.tesla = false; // E1 ended early by valid ignite
    b.fused = true;
    b.fuseMax = fuseSec;
    b.fuseTimer = fuseSec;
    b.tickTimer = 0;
    b.devilIgnited = devilIgnited;
    b.chainGroup = chainGroup || chainGroupCounter++;
    b.chainDepth = chainDepth;
    if (!chainStats[b.chainGroup]) chainStats[b.chainGroup] = 0;
  }

  function releaseStoredFire(wall, dirX, dirY) {
    if (!wall || wall.storedFire <= 0) return;
    wall.storedFire = 0;
    const len = Math.hypot(dirX, dirY) || 1;
    const baseAng = Math.atan2(dirY / len, dirX / len);
    const H = getWaveH();
    const cfgE4 = SYS.CFG.E4;
    const cx = wall.x + wall.w / 2, cy = wall.y + wall.h / 2;
    const hitMap = new Map();
    for (let i = 0; i < cfgE4.pellets; i++) {
      const off = ((i / (cfgE4.pellets - 1)) - 0.5) * (cfgE4.arcDeg * Math.PI / 180);
      const a = baseAng + off;
      const spd = cfgE4.speedV * V;
      bullets.push({
        x: cx, y: cy, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd,
        dmg: cfgE4.dmgH * H, knock: 160, color: '#ff6a00',
        pierce: 0, hitSet: new Set(), life: (cfgE4.rangeU * U) / spd,
        src: 'E4', isExtra: true, groupHitMap: hitMap, maxGroupHits: cfgE4.maxHits,
      });
    }
    addPopup(cx, cy - 22, '蓄火喷射！', '#ff6a00', 15);
    playSfx('devilFire');
  }

  function pushWallWithPlayer(wall, p, vxAdd, vyAdd) {
    if (!wall) return;
    const prevCharged = wall.charged > 0;
    const prevChBy = wall.chargedBy;
    const prevChAt = wall.chargedAt;
    // E4 releases stored fire first before launch impulse!
    if (wall.storedFire > 0) releaseStoredFire(wall, vxAdd, vyAdd);

    wall.vx += vxAdd;
    wall.vy += vyAdd;
    wall.pushHitSet = new Set();
    wall.lastPushEnemy = false;
    wall.lastPusher = p ? p.id : 0;
    wall.lastPushAt = battleTime;

    // K2 电磁加速: B pushes wall charged by A within 2s
    if (p && prevCharged && prevChBy && prevChBy !== p.id && battleTime - prevChAt <= SYS.CFG.K2.window && wall.k2Cd <= 0) {
      const spd = Math.hypot(wall.vx, wall.vy);
      const nextSpd = Math.min(SYS.CFG.K2.maxSpeedV * V, spd * SYS.CFG.K2.speedMult);
      if (spd > 1) { wall.vx = (wall.vx / spd) * nextSpd; wall.vy = (wall.vy / spd) * nextSpd; }
      wall.k2T = SYS.CFG.K2.dur;
      wall.k2Cd = SYS.CFG.K2.cd;
      wall.k2Hits = new Set();
      wall.chargedBy = 0;
      addPopup(wall.x + wall.w / 2, wall.y - 16, '电磁加速！', '#00c8ff', 16);
      playSfx('zap');
    }
  }

  function explodeBarrel(b, triggerChain = true, breachOpts = null) {
    if (!b || b.dead) return;
    b.dead = true;
    const isOver = b.overcharged;
    // K3 relay multipliers (capped with overcharge at 2.2B / 1.6R, never lowering existing overcharge!)
    const k3DmgMult = 1 + (b.relayStacks || 0) * SYS.CFG.K3.dmgPerStack;
    const k3RadMult = 1 + (b.relayStacks || 0) * SYS.CFG.K3.radPerStack;
    let baseDmg = isOver ? 260 : BASE_B;
    let baseRad = isOver ? 175 : BASE_R;
    let dmg = baseDmg * k3DmgMult;
    let r = baseRad * k3RadMult;
    if (isOver && b.relayStacks > 0) {
      dmg = Math.max(baseDmg, Math.min(BASE_B * SYS.CFG.K3.capB, dmg));
      r = Math.max(baseRad, Math.min(BASE_R * SYS.CFG.K3.capR, r));
    }
    dmg += Math.min(b.chainDepth, 6) * 28;
    r += Math.min(b.chainDepth, 5) * 14;
    // E6 霰弹破桶 overrides center dmg/radius
    if (breachOpts) {
      dmg = BASE_B * SYS.CFG.E6.centerB;
      r = BASE_R * SYS.CFG.E6.radiusR;
    }

    const cg = b.chainGroup || chainGroupCounter++;
    if (!chainStats[cg]) chainStats[cg] = 0;

    decalScorch(b.x, b.y, r * 0.72);
    spawnParticles(b.x, b.y, isOver ? '#c252ff' : '#ff6b1a', 26, 360, 6, 0.52);
    spawnParticles(b.x, b.y, '#ffda3b', 14, 240, 4, 0.34);
    spawnParticles(b.x, b.y, '#24201c', 10, 170, 8, 0.55);
    addShake(isOver ? 14 : 9);
    playSfx('explode', b.chainDepth);
    addRing(b.x, b.y, r, isOver ? '#c252ff' : '#ff7b1a', 0.24);

    // E3 blast ignites oil puddle
    if (oilState.dur > 0 && oilState.burn <= 0) {
      for (const pz of arena.puddles) {
        if (b.x > pz.x - r && b.x < pz.x + pz.w + r && b.y > pz.y - r && b.y < pz.y + pz.h + r) {
          oilState.burn = SYS.CFG.E3.burnDur; oilState.tick = 0;
          showToast('浮油引燃！', 1.2);
        }
      }
    }

    let hitCount = 0;
    for (const e of enemies) {
      if (e.dead) continue;
      const d = dist(b.x, b.y, e.x, e.y);
      if (d <= r + e.r) {
        const fall = 1 - (d / (r + e.r)) * 0.35;
        const mult = b.kickedByDevil && (e.type === 'devil' || e.type === 'boss') ? 1.8 : 1;
        damageEnemy(e, dmg * fall * mult, cg, Math.atan2(e.y - b.y, e.x - b.x), 420, { src: 'barrel' });
        hitCount++;
        if (b.kickedByDevil && (e.type === 'devil' || e.type === 'boss')) {
          hijackCount++;
          addHeat(22);
          addPopup(e.x, e.y - 26, 'HIJACK! +22', '#ffcb2b', 18);
          // B3 boss extra 0.03M once per thrown barrel
          if (e.type === 'boss' && b.wasBossThrown && !b.bossThrowBonusDone) {
            b.bossThrowBonusDone = true;
            damageEnemy(e, e.maxHp * SYS.CFG.boss.B3.hijackBonusM, 0, null, 0, { src: 'boss_special', bypassCap: true });
          }
        }
      }
    }

    // E6 directional shrapnel (7 pieces across 70 deg, range 6U, 0.32H, max 3 hits/enemy, does NOT ignite barrels)
    if (breachOpts) {
      const H = getWaveH();
      const cfgE6 = SYS.CFG.E6;
      const hitMap = new Map();
      for (let i = 0; i < cfgE6.shrapnel; i++) {
        const off = ((i / (cfgE6.shrapnel - 1)) - 0.5) * (cfgE6.arcDeg * Math.PI / 180);
        const a = breachOpts.angle + off;
        const spd = 760;
        bullets.push({
          x: b.x, y: b.y, vx: Math.cos(a) * spd, vy: Math.sin(a) * spd,
          dmg: cfgE6.dmgH * H, knock: 180, color: '#ffcb2b',
          pierce: 0, hitSet: new Set(), life: (cfgE6.rangeU * U) / spd,
          src: 'E6', isExtra: true, noBarrel: true, groupHitMap: hitMap, maxGroupHits: cfgE6.maxHits,
        });
      }
      addPopup(b.x, b.y - 26, '霰弹破桶！', '#ffcb2b', 16);
    }

    if (hitCount >= 10) addHitstop(0.042);
    else if (hitCount >= 4) addHitstop(0.022);

    for (const w of walls) {
      const cx = w.x + w.w / 2, cy = w.y + w.h / 2;
      const d = dist(b.x, b.y, cx, cy);
      if (d <= r + 40 && d > 1) {
        const boost = hasMod('ram_wall') ? 1.65 : 1;
        const vxA = ((cx - b.x) / d) * 640 * boost;
        const vyA = ((cy - b.y) / d) * 640 * boost;
        if (w.storedFire > 0) releaseStoredFire(w, vxA, vyA);
        w.vx += vxA; w.vy += vyA;
      }
    }

    if (arena.junction && junctionCd <= 0 && dist(b.x, b.y, arena.junction.x, arena.junction.y) <= r) {
      triggerJunction();
    }

    for (const p of players) {
      if (p.dead) continue;
      const d = dist(b.x, b.y, p.x, p.y);
      if (d <= r * 0.85) {
        const ang = Math.atan2(p.y - b.y, p.x - b.x);
        if (cfg.ff === 'bounce') {
          p.vx += Math.cos(ang) * 420;
          p.vy += Math.sin(ang) * 420;
          damagePlayer(p, 10, true);
        } else if (cfg.ff === 'hard') {
          p.vx += Math.cos(ang) * 460;
          p.vy += Math.sin(ang) * 460;
          damagePlayer(p, 42, true);
        }
      }
    }

    if (hasMod('static_barrel')) {
      for (const e of enemies) {
        if (!e.dead && dist(b.x, b.y, e.x, e.y) <= 230) {
          pushArc(b.x, b.y, e.x, e.y, '#00c8ff', 0.16);
          e.stun = Math.max(e.stun, 0.5);
          damageEnemy(e, 34, cg, null, 0, { src: 'barrel' });
        }
      }
      for (const pz of arena.puddles) {
        if (b.x > pz.x - 80 && b.x < pz.x + pz.w + 80 && b.y > pz.y - 80 && b.y < pz.y + pz.h + 80) {
          puddleCharge = Math.max(puddleCharge, 3.8);
        }
      }
    }

    if (hasMod('cluster_keg')) {
      for (let i = 0; i < 3; i++) {
        const a = Math.random() * Math.PI * 2;
        miniMines.push({
          x: b.x, y: b.y,
          vx: Math.cos(a) * rand(140, 260),
          vy: Math.sin(a) * rand(140, 260),
          timer: 0.42 + i * 0.06,
          chainGroup: cg,
        });
      }
    }

    if (triggerChain) {
      for (const ob of barrels) {
        if (ob === b || ob.dead) continue;
        if (dist(b.x, b.y, ob.x, ob.y) <= r * 1.18) {
          igniteBarrel(ob, 0.12, false, cg, b.chainDepth + 1, isOver);
          const ang = Math.atan2(ob.y - b.y, ob.x - b.x);
          ob.vx += Math.cos(ang) * 140;
          ob.vy += Math.sin(ang) * 140;
        }
      }
    }
  }

  function triggerJunction() {
    puddleCharge = 5.5;
    junctionCd = 8.0;
    playSfx('zap');
    addPopup(arena.junction.x, arena.junction.y - 26, '水洼通电！', '#0099cc', 17);
    spawnParticles(arena.junction.x, arena.junction.y, '#00c8ff', 18, 220, 4, 0.4);
  }

  function stunEnemy(e, dur) {
    if (e.dead) return;
    if (e.type === 'boss') {
      if (e.bossStunImmune > 0) return;
      if (dur > e.stun) e.stun = dur;
      return;
    }
    e.stun = Math.max(e.stun, dur);
  }

  function applyBossArmor(e, dmg, srcX, srcY, isDirect) {
    if (e.bossPhase !== 2 || !isDirect || (e.bossArmL <= 0 && e.bossArmR <= 0)) return dmg;
    const hitAng = Math.atan2(srcY - e.y, srcX - e.x);
    const rel = SYS.normAngle(hitAng - e.bossAngle);
    if (Math.abs(rel) > (SYS.CFG.boss.B2.frontDeg * Math.PI / 180) / 2) return dmg;
    const side = rel < 0 ? 'L' : 'R';
    const key = side === 'L' ? 'bossArmL' : 'bossArmR';
    if (e[key] <= 0) return dmg;
    const hpPart = dmg * SYS.CFG.boss.B2.hpRatio;
    const armPart = dmg * SYS.CFG.boss.B2.armorRatio;
    if (e[key] >= armPart) {
      e[key] -= armPart;
      if (e[key] <= 0) {
        e[key] = 0;
        addPopup(e.x, e.y - 44, `${side === 'L' ? '左' : '右'}甲碎裂！`, '#ffcb2b', 16);
        e.hp -= e.maxHp * SYS.CFG.boss.B2.breakBonusM;
        if (e.bossArmL <= 0 && e.bossArmR <= 0 && !e.bossBothBroken) {
          e.bossBothBroken = true;
          stunEnemy(e, SYS.CFG.boss.B2.bothStun);
          addPopup(e.x, e.y - 62, '双甲破防！硬直2s', '#ff5252', 19);
        }
      }
      return hpPart;
    }
    const overflow = armPart - e[key];
    e[key] = 0;
    addPopup(e.x, e.y - 44, `${side === 'L' ? '左' : '右'}甲碎裂！`, '#ffcb2b', 16);
    e.hp -= e.maxHp * SYS.CFG.boss.B2.breakBonusM;
    if (e.bossArmL <= 0 && e.bossArmR <= 0 && !e.bossBothBroken) {
      e.bossBothBroken = true;
      stunEnemy(e, SYS.CFG.boss.B2.bothStun);
      addPopup(e.x, e.y - 62, '双甲破防！硬直2s', '#ff5252', 19);
    }
    return hpPart + overflow;
  }

  function breakOneBossPlate(e, srcX, srcY) {
    if (e.type !== 'boss' || e.bossPhase !== 2) return false;
    if (e.bossArmL <= 0 && e.bossArmR <= 0) return false;
    const hitAng = Math.atan2(srcY - e.y, srcX - e.x);
    const rel = SYS.normAngle(hitAng - e.bossAngle);
    const first = rel < 0 ? 'bossArmL' : 'bossArmR';
    const second = rel < 0 ? 'bossArmR' : 'bossArmL';
    const key = e[first] > 0 ? first : second;
    e[key] = 0;
    addPopup(e.x, e.y - 46, '破甲重击！', '#ffcb2b', 18);
    if (e.bossArmL <= 0 && e.bossArmR <= 0 && !e.bossBothBroken) {
      e.bossBothBroken = true;
      stunEnemy(e, SYS.CFG.boss.B2.bothStun);
      addPopup(e.x, e.y - 64, '双甲破防！硬直2s', '#ff5252', 20);
    }
    damageEnemy(e, e.maxHp * SYS.CFG.boss.B2.breakBonusM, 0, null, 0, { src: 'boss_special', bypassCap: true });
    return true;
  }

  function damageEnemy(e, dmg, chainGroup = 0, knockAngle = null, knockForce = 0, meta = null) {
    if (!e || e.dead) return;
    let finalDmg = dmg;
    if (e.type === 'boss') {
      // B1 wall-stun vulnerability ×1.25
      if (e.bossPhase === 1 && e.stun > 0) finalDmg *= SYS.CFG.boss.B1.stunVuln;
      // B2 directional frontal armor
      if (meta && meta.isDirect && meta.srcX !== undefined) {
        finalDmg = applyBossArmor(e, finalDmg, meta.srcX, meta.srcY, true);
      }
      // B4 rolling 1s cap on extra system damages (0.035M/s)
      if (meta && meta.isExtra && !meta.bypassCap) {
        finalDmg = SYS.clampBossExtraDmg(extraBossDmgBucket, battleTime, finalDmg, e.maxHp);
      }
      if (finalDmg <= 0) return;
    }

    e.hp -= finalDmg;
    e.hitFlash = 0.08;
    if (knockAngle !== null && knockForce > 0 && e.type !== 'boss') {
      const resist = e.type === 'brute' ? 0.35 : 1;
      e.vx += Math.cos(knockAngle) * knockForce * resist;
      e.vy += Math.sin(knockAngle) * knockForce * resist;
    }

    // Check Boss phase transition (non-regressing, jump straight to final phase)
    if (e.type === 'boss' && e.hp > 0) {
      const nextPhase = SYS.computeBossPhase(e.hp, e.maxHp, e.bossPhase);
      if (nextPhase > e.bossPhase) {
        e.bossPhase = nextPhase;
        e.bossAction = 'transition';
        e.bossTimer = SYS.CFG.boss.phaseWarn;
        if (nextPhase === 2) {
          e.bossArmL = e.maxHp * SYS.CFG.boss.B2.armorEachM;
          e.bossArmR = e.maxHp * SYS.CFG.boss.B2.armorEachM;
          showToast('屠夫恶魔进入二阶段：正面双护甲！', 2.0);
        } else if (nextPhase === 3) {
          e.bossArmL = 0; e.bossArmR = 0;
          showToast('屠夫恶魔进入三阶段：狂暴投桶！', 2.2);
        }
      }
    }

    if (e.hp <= 0) {
      e.dead = true;
      kills++;
      // M1 mini zombies: no heat, no loot, no ricochet
      if (!e.isMini) {
        const heatGain = e.type === 'boss' ? 95 : e.type === 'devil' ? 14 : e.type === 'brute' ? 6 : 2.2;
        addHeat(heatGain);
        const pts = e.type === 'boss' ? 2500 : e.type === 'devil' ? 320 : e.type === 'brute' ? 140 : 60;
        score += Math.round(pts * (1 + heat / 120));
      }

      // M1 裂殖体 splits 0.35s later into 2 mini zombies (alive cap 12)
      if (e.splitMark && activeMut === 'M1') {
        splitSpawns.push({ x: e.x, y: e.y, t: SYS.CFG.M1.delay });
      }

      // M1 跳弹 reward on direct weapon kill
      if (activeMut === 'M1' && meta && meta.directPlayer && !e.isMini) {
        const fs = getFS(meta.directPlayer.id);
        if (fs.m1RicoCd <= 0) {
          const H = getWaveH();
          let near = null, bd = SYS.CFG.M1.ricoRangeU * U;
          for (const oe of enemies) {
            if (!oe.dead && oe !== e && dist(e.x, e.y, oe.x, oe.y) <= bd && SYS.hasLOS(e.x, e.y, oe.x, oe.y, arena.pillars)) {
              bd = dist(e.x, e.y, oe.x, oe.y); near = oe;
            }
          }
          if (near) {
            fs.m1RicoCd = SYS.CFG.M1.ricoCd;
            const rd = Math.min(H * SYS.CFG.M1.ricoCapH, (meta.baseDmg || dmg) * SYS.CFG.M1.ricoPct);
            pushArc(e.x, e.y, near.x, near.y, '#ffcb2b', 0.12);
            damageEnemy(near, rd, 0, Math.atan2(near.y - e.y, near.x - e.x), 100, { src: 'M1', isExtra: true });
          }
        }
      }

      // W1 口袋霰弹: pistol kill at >=4U stores 1 stack (max 2)
      if (meta && meta.directPlayer && meta.wpnId === 'pistol' && !e.isMini) {
        const f = getPlayerFusion(meta.directPlayer);
        if (f && f.id === 'W1' && dist(meta.directPlayer.x, meta.directPlayer.y, e.x, e.y) >= SYS.CFG.W1.killMinU * U) {
          const fs = getFS(meta.directPlayer.id);
          if (fs.w1Stacks < SYS.CFG.W1.maxStack) {
            fs.w1Stacks++;
            addPopup(meta.directPlayer.x, meta.directPlayer.y - 26, `口袋霰弹 ${fs.w1Stacks}/2`, '#ffcb2b', 12);
          }
        }
      }

      decalBlood(e.x, e.y, e.r * 0.95, e.type === 'devil' || e.type === 'boss' ? 'rgba(175,14,22,0.74)' : 'rgba(170,22,22,0.62)');
      decalCorpse(e.x, e.y, Math.random() * Math.PI * 2, e.color, e.r * 1.1);
      spawnParticles(e.x, e.y, '#d61c1c', e.type === 'boss' ? 36 : 9, 240, 4.5, 0.44);
      playSfx('zombieDie');

      if (chainGroup) {
        chainStats[chainGroup] = (chainStats[chainGroup] || 0) + 1;
        if (chainStats[chainGroup] > bestBlastKills) bestBlastKills = chainStats[chainGroup];
        if ([8, 15, 25].includes(chainStats[chainGroup])) {
          addPopup(e.x, e.y - 24, `CHAIN ×${chainStats[chainGroup]}!`, '#f26419', 18);
        }
      }

      if (!e.isMini) {
        if (e.type === 'devil') {
          if (hasMod('devil_pact')) {
            pickups.push({ x: e.x, y: e.y, kind: 'med', life: 14 });
            addHeat(30);
            addPopup(e.x, e.y - 28, '悬赏 +30 HEAT', '#d99a00', 16);
          } else if (Math.random() < 0.48) {
            pickups.push({ x: e.x, y: e.y, kind: 'med', life: 12 });
          }
        } else if (e.type === 'boss') {
          addHitstop(0.08);
          addShake(18);
          addPopup(e.x, e.y - 36, '屠夫恶魔 已击倒！', '#ffcb2b', 24);
        } else if (Math.random() < 0.05) {
          pickups.push({ x: e.x, y: e.y, kind: 'med', life: 10 });
        }
      }
    }
  }

  function damagePlayer(p, dmg, isSelf = false) {
    if (p.dead) return;
    if (!isSelf && (p.invuln > 0 || p.k6Immune > 0)) return;
    if (isSelf && p.invuln > 0) return;
    let rem = dmg;
    p.shieldDelay = 2.6;
    if (p.shield > 0) {
      const absorbed = Math.min(p.shield, rem);
      p.shield -= absorbed;
      rem -= absorbed;
    }
    if (rem > 0) {
      p.hp = Math.max(0, p.hp - rem);
      if (!isSelf) heat = Math.max(0, heat - 10);
    }
    p.invuln = isSelf ? 0.25 : 0.42;
    p.flash = 0.2;
    addShake(isSelf ? 5 : 8);
    playSfx('hurt');
    spawnParticles(p.x, p.y, '#e62222', 10, 200, 4, 0.3);

    if (p.hp <= 0) {
      p.dead = true;
      decalBlood(p.x, p.y, 26, 'rgba(185,15,15,0.8)');
      if (players.every((pl) => pl.dead)) {
        endRun(false);
      } else {
        showToast(`${p.name} 倒下了！清完本波自动复活`, 2.5);
      }
    }
  }

  // Firing
  function fireWeapon(p, wpnId, angle) {
    const w = D.WEAPONS[wpnId];
    let isGold = false;
    if (p.ammo[wpnId] < 1) {
      if (wpnId === 'uzi') getFS(p.id).w8Count = 0;
      if (hasMod('gold_ammo') && heat >= 6) { heat -= 6; isGold = true; }
      else return;
    } else {
      p.ammo[wpnId] -= 1;
    }

    const fusion = syncPlayerFusion(p);
    const fs = getFS(p.id);
    p.fireCd = w.fireRate;
    const muzzleX = p.x + Math.cos(angle) * 20;
    const muzzleY = p.y + Math.sin(angle) * 20;
    const heatMult = 1 + Math.min(heat, 500) * 0.0012;
    const dmgMult = (isGold ? 2.0 : 1.0) * heatMult;

    playSfx(wpnId === 'railgun' ? 'rail' : wpnId, wpnId === 'railgun' ? 0 : undefined);
    if (isGold) playSfx('goldShot');

    // W3 快拔: pistol shot consumes ready pierce buff even if miss!
    let w3Bonus = false;
    if (wpnId === 'pistol' && fusion && fusion.id === 'W3' && fs.w3ReadyExp > battleTime && fs.w3Cd <= 0) {
      w3Bonus = true;
      fs.w3ReadyExp = 0;
      fs.w3Cd = SYS.CFG.W3.cd;
      addPopup(p.x, p.y - 28, '快拔穿刺！', '#ffcb2b', 14);
    }

    if (w.canParry || hasMod('wide_parry')) {
      const cone = hasMod('wide_parry') ? 1.15 : 0.72;
      const range = hasMod('wide_parry') ? 115 : 88;
      for (const fb of fireballs) {
        if (fb.friendly || fb.dead) continue;
        if (dist(p.x, p.y, fb.x, fb.y) <= range) {
          const fa = Math.atan2(fb.y - p.y, fb.x - p.x);
          const diff = Math.abs(((fa - angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
          if (diff <= cone) reflectFireball(fb, p, angle);
        }
      }
    }

    if (wpnId === 'shotgun') {
      addShake(5.5, -Math.cos(angle), -Math.sin(angle));
      if (hasMod('recoil_dash')) {
        p.vx -= Math.cos(angle) * 520;
        p.vy -= Math.sin(angle) * 520;
        fireZones.push({ x: p.x, y: p.y, r: 28, life: 1.6, tick: 0 });
      }
      // K1 人体炮弹: B shoots dashing A from behind (<=2.5U, <=25 deg), respecting 2s coop-move CD
      if (cfg.ff !== 'off') {
        for (const a of players) {
          if (a === p || a.dead || a.dashT <= 0 || a.k1Cd > 0) continue;
          if (battleTime - a.lastDashAt > SYS.CFG.K1.window) continue;
          if (battleTime - (a.lastCoopMoveAt ?? -99) < 2.0) continue;
          if (dist(p.x, p.y, a.x, a.y) > SYS.CFG.K1.maxDistU * U) continue;
          const aDir = Math.atan2(a.dashVy, a.dashVx);
          // Must be behind A along A's dash direction and aiming at A
          const relX = a.x - p.x, relY = a.y - p.y;
          if (relX * Math.cos(aDir) + relY * Math.sin(aDir) <= 0) continue;
          const toA = Math.atan2(relY, relX);
          if (SYS.angleDiff(angle, toA) > SYS.CFG.K1.maxAngDeg * Math.PI / 180) continue;
          if (SYS.angleDiff(angle, aDir) <= SYS.CFG.K1.maxAngDeg * Math.PI / 180) {
            // Check safety lookahead (cancel if <0.5U safe space)
            if (safeShiftPlayer({ ...a, x: a.x, y: a.y }, Math.cos(aDir), Math.sin(aDir), SYS.CFG.K1.extraU * U) > 0) {
              a.cannonT = SYS.CFG.K1.dur;
              a.cannonVx = Math.cos(aDir) * ((SYS.CFG.K1.extraU * U) / SYS.CFG.K1.dur);
              a.cannonVy = Math.sin(aDir) * ((SYS.CFG.K1.extraU * U) / SYS.CFG.K1.dur);
              a.cannonHits = new Set();
              a.k1Cd = SYS.CFG.K1.cd;
              a.lastCoopMoveAt = battleTime;
              addPopup(a.x, a.y - 30, '人体炮弹！', '#ffcb2b', 17);
              if (cfg.ff === 'hard') damagePlayer(a, 16, true);
            }
            break;
          }
        }
      }
      // W6 压缩风箱: shotgun consumes 1 stack for air knockback fan
      if (fusion && fusion.id === 'W6' && fs.w6Stacks > 0 && fs.w6Cd <= 0) {
        fs.w6Stacks--;
        fs.w6Cd = SYS.CFG.W6.cd;
        const waveH = getWaveH();
        const cfgW6 = SYS.CFG.W6;
        let pushed = 0;
        for (const e of enemies) {
          if (e.dead || e.type === 'boss' || pushed >= cfgW6.maxTargets) continue;
          const d = dist(p.x, p.y, e.x, e.y);
          if (d <= cfgW6.rangeU * U) {
            const ea = Math.atan2(e.y - p.y, e.x - p.x);
            if (SYS.angleDiff(ea, angle) <= (cfgW6.arcDeg * Math.PI / 180) / 2) {
              pushed++;
              const nx = e.x + Math.cos(angle) * (cfgW6.pushU * U);
              const ny = e.y + Math.sin(angle) * (cfgW6.pushU * U);
              const hitWall = nx <= PAD + e.r + 4 || nx >= W - PAD - e.r - 4 || ny <= PAD + e.r + 4 || ny >= H - PAD - e.r - 4 ||
                arena.pillars.some((pr) => nx > pr.x - e.r && nx < pr.x + pr.w + e.r && ny > pr.y - e.r && ny < pr.y + pr.h + e.r);
              damageEnemy(e, (cfgW6.dmgH + (hitWall ? cfgW6.wallDmgH : 0)) * waveH, 0, angle, 560, { src: 'W6', isExtra: true });
            }
          }
        }
        addPopup(p.x, p.y - 26, '压缩风箱！', '#ff8a3b', 14);
      }
      // Barrel push (defer E6 directional breach to actual pellet hits >= 40% in updateBullets!)
      for (const b of barrels) {
        if (b.dead) continue;
        if (dist(p.x, p.y, b.x, b.y) <= 155) {
          const ba = Math.atan2(b.y - p.y, b.x - p.x);
          const diff = Math.abs(((ba - angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
          if (diff <= 0.5) {
            if (b.fused && !b.bossThrown && dist(p.x, p.y, b.x, b.y) <= SYS.CFG.E6.maxDistU * U && diff <= 0.32 && SYS.hasLOS(p.x, p.y, b.x, b.y, arena.pillars)) {
              // Let the 7 pellets fly into the barrel to verify E6 >= 40% (3/7) hit requirement
              continue;
            }
            const kickSpd = w.pushBarrel * (hasMod('long_fuse') ? 1.45 : 1);
            b.vx += Math.cos(angle) * kickSpd;
            b.vy += Math.sin(angle) * kickSpd;
            b.kicked = true;
            b.kickedByDevil = b.devilIgnited || b.kickedByDevil;
            if (!b.fused) igniteBarrel(b, 0.35, false);
            addPopup(b.x, b.y - 20, '滑膛轰桶!', '#f26419', 13);
          }
        }
      }
      for (const wall of walls) {
        const cx = wall.x + wall.w / 2, cy = wall.y + wall.h / 2;
        if (dist(p.x, p.y, cx, cy) <= 170) {
          const wa = Math.atan2(cy - p.y, cx - p.x);
          const diff = Math.abs(((wa - angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
          if (diff <= 0.65) {
            const boost = hasMod('ram_wall') ? 1.65 : 1;
            pushWallWithPlayer(wall, p, Math.cos(angle) * w.pushWall * boost, Math.sin(angle) * w.pushWall * boost);
            playSfx('wallSlide');
          }
        }
      }
    }

    if (wpnId === 'railgun') {
      const maxBounces = w.bounces + (hasMod('bounce_surge') ? 1 : 0);
      fireRailBeam(p, muzzleX, muzzleY, Math.cos(angle), Math.sin(angle), w.dmg * dmgMult, maxBounces, isGold, false);
      addShake(6, -Math.cos(angle), -Math.sin(angle));
      return;
    }
    if (wpnId === 'arc') {
      fireArc(p, muzzleX, muzzleY, angle, w.dmg * dmgMult, w.range, isGold);
      return;
    }

    // W8 十发一线: Uzi continuous shot counter
    if (wpnId === 'uzi' && fusion && fusion.id === 'W8') {
      if (battleTime - fs.w8Last > SYS.CFG.W8.gapMax) fs.w8Count = 0;
      fs.w8Last = battleTime;
      fs.w8Count++;
      if (fs.w8Count % SYS.CFG.W8.everyN === 0) {
        const H = getWaveH();
        fireRailBeam(p, muzzleX, muzzleY, Math.cos(angle), Math.sin(angle), H * SYS.CFG.W8.dmgH, SYS.CFG.W8.bounce, false, true);
        addPopup(p.x, p.y - 28, '十发一线！', '#38d6ff', 14);
      }
    }

    const triggerId = nextEntId++;
    const w5BounceHitMap = (wpnId === 'shotgun' && fusion && fusion.id === 'W5') ? new Map() : null;
    const w7HitEnemies = (wpnId === 'shotgun' && fusion && fusion.id === 'W7') ? new Set() : null;
    const barrelHitCount = new Map();
    for (let i = 0; i < w.pellets; i++) {
      const a = angle + rand(-w.spread / 2, w.spread / 2);
      bullets.push({
        x: muzzleX, y: muzzleY,
        vx: Math.cos(a) * w.speed,
        vy: Math.sin(a) * w.speed,
        dmg: w.dmg * dmgMult,
        baseDmg: w.dmg,
        knock: w.knock,
        color: isGold ? '#ffcb2b' : w.color,
        pierce: (isGold ? 2 : 0) + (w3Bonus ? SYS.CFG.W3.extraPierce : 0),
        hitSet: new Set(),
        life: wpnId === 'shotgun' ? 0.34 : 0.9,
        owner: p,
        wpnId,
        triggerId,
        isDirect: true,
        w3Bonus, w3HitIdx: 0,
        canReflect: w5BounceHitMap !== null && i < SYS.CFG.W5.maxReflectPellets,
        reflected: false,
        w5HitMap: w5BounceHitMap,
        w7Set: w7HitEnemies,
        barrelHitCount,
        barrelAngle: angle,
      });
    }
    spawnParticles(muzzleX, muzzleY, isGold ? '#ffcb2b' : '#ff991a', 4, 150, 3, 0.14);
  }

  function reflectFireball(fb, p, aimAngle) {
    fb.friendly = true;
    fb.isParriedMain = true;
    let target = null, bestD = 9999;
    for (const e of enemies) {
      if (e.dead) continue;
      const d = dist(fb.x, fb.y, e.x, e.y);
      const pref = e.type === 'devil' || e.type === 'boss' ? d * 0.5 : d;
      if (pref < bestD) { bestD = pref; target = e; }
    }
    const dir = target ? Math.atan2(target.y - fb.y, target.x - fb.x) : aimAngle;
    const spd = Math.hypot(fb.vx, fb.vy) * 2.4;
    fb.vx = Math.cos(dir) * spd;
    fb.vy = Math.sin(dir) * spd;
    fb.life = 2.0;
    fb.color = '#00bfff';
    parryCount++;
    addHeat(12);
    addHitstop(0.042);
    addShake(7);
    playSfx('parry');
    addPopup(fb.x, fb.y - 22, 'PARRY! +12', '#00a6d6', 18);
    spawnParticles(fb.x, fb.y, '#00c8ff', 14, 240, 4, 0.3);

    // M3 三返: successful PARRY spawns 2 side fireballs at +-20 deg (0.45x dmg, 1.2s, no bounce/barrel/award)
    if (activeMut === 'M3') {
      const sideAng = SYS.CFG.M3.sideDeg * Math.PI / 180;
      const hitMap = new Set();
      for (const off of [-sideAng, sideAng]) {
        fireballs.push({
          x: fb.x, y: fb.y,
          vx: Math.cos(dir + off) * spd, vy: Math.sin(dir + off) * spd,
          r: fb.r * 0.85, dmg: fb.dmg * SYS.CFG.M3.sideDmgMult,
          life: SYS.CFG.M3.sideLife, color: '#5ce1ff', friendly: true,
          isSideReturn: true, sideHitSet: hitMap,
        });
      }
    }
  }

  function castRailSegment(ox, oy, dx, dy, maxLen = 1400, checkTrain = true) {
    let best = null;
    const bounds = [
      { x: 0, y: 0, w: W, h: PAD },
      { x: 0, y: H - PAD, w: W, h: PAD },
      { x: 0, y: 0, w: PAD, h: H },
      { x: W - PAD, y: 0, w: PAD, h: H },
    ];
    for (const r of bounds) {
      const h = rayRectHit(ox, oy, dx, dy, r, maxLen);
      if (h && (!best || h.t < best.t)) best = { ...h, kind: 'arena' };
    }
    for (const r of arena.pillars) {
      const h = rayRectHit(ox, oy, dx, dy, r, maxLen);
      if (h && (!best || h.t < best.t)) best = { ...h, kind: 'pillar' };
    }
    for (const wall of walls) {
      const h = rayRectHit(ox, oy, dx, dy, wall, maxLen);
      if (h && (!best || h.t < best.t)) best = { ...h, kind: 'wall', wall };
    }
    // E5: Subway moving train body reflection
    if (checkTrain && arena.hasTrain && trainState === 'pass') {
      const tr = { x: trainX, y: arena.trackY - arena.trackH / 2 + 8, w: 280, h: arena.trackH - 16 };
      const h = rayRectHit(ox, oy, dx, dy, tr, maxLen);
      if (h && (!best || h.t < best.t)) best = { ...h, kind: 'train' };
    }
    if (!best) return { x1: ox, y1: oy, x2: ox + dx * maxLen, y2: oy + dy * maxLen, len: maxLen, hit: null };
    return { x1: ox, y1: oy, x2: best.x, y2: best.y, len: best.t, hit: best };
  }

  function fireRailBeam(owner, ox, oy, dx, dy, baseDmg, maxBounces, isGold, isMiniW8 = false) {
    const queue = [{ ox, oy, dx, dy, bounces: 0, dmg: baseDmg, isPrimary: !isMiniW8 }];
    let totalSegs = 0;
    const MAX_SEGS = isMiniW8 ? 2 : 6;
    const hitOnce = new Map();
    const primarySegs = [];
    const fusion = owner && !isMiniW8 ? getPlayerFusion(owner) : null;
    const fs = owner ? getFS(owner.id) : null;
    let w9LenLeft = SYS.CFG.W9.maxLenU * U;
    let w9HitTicks = new Map();
    let sweepDone = false;
    let crossfireUsed = false;

    while (queue.length > 0 && totalSegs < MAX_SEGS) {
      const q = queue.shift();
      const seg = castRailSegment(q.ox, q.oy, q.dx, q.dy, isMiniW8 ? SYS.CFG.W8.rangeU * U : 1400, !isMiniW8);
      totalSegs++;
      const color = isGold ? '#ffcb2b' : q.bounces > 0 ? '#0095ff' : '#00bfff';
      const w = (hasMod('bounce_surge') ? 7 : isMiniW8 ? 3.5 : 5) + q.bounces * 2;
      beams.push({ x1: seg.x1, y1: seg.y1, x2: seg.x2, y2: seg.y2, life: 0.24, maxLife: 0.24, width: w, color });
      if (cfg.mode === 'online_host') queueEvt({ t: 'bm', x1: Math.round(seg.x1), y1: Math.round(seg.y1), x2: Math.round(seg.x2), y2: Math.round(seg.y2), w, c: color });

      if (q.isPrimary && owner) {
        primarySegs.push(seg);
        // W9 高压走廊: first 12U of primary beam leaves electric line 3s (latest 1 per player, shared hitTicks across bends)
        if (fusion && fusion.id === 'W9' && w9LenLeft > 4) {
          const take = Math.min(w9LenLeft, seg.len);
          if (q.bounces === 0) railLines = railLines.filter((l) => l.ownerId !== owner.id);
          railLines.push({
            ownerId: owner.id,
            x1: seg.x1, y1: seg.y1,
            x2: seg.x1 + q.dx * take, y2: seg.y1 + q.dy * take,
            life: SYS.CFG.W9.dur, tick: SYS.CFG.W9.interval,
            hitTicks: w9HitTicks,
          });
          w9LenLeft -= take;
        }
        // K4 交叉火力: intersect with another player's recent primary rail segment (0.18s, >=25 deg)
        if (!crossfireUsed) {
          const nowSeg = { ownerId: owner.id, x1: seg.x1, y1: seg.y1, x2: seg.x2, y2: seg.y2, t: battleTime, used: false };
          let bestCross = null;
          for (const prev of railHistory) {
            if (prev.ownerId === owner.id || prev.used || battleTime - prev.t > SYS.CFG.K4.window) continue;
            const pk = prev.ownerId < owner.id ? `${prev.ownerId}-${owner.id}` : `${owner.id}-${prev.ownerId}`;
            if ((crossfirePairCd[pk] || 0) > battleTime) continue;
            const hit = SYS.segIntersection(seg.x1, seg.y1, seg.x2, seg.y2, prev.x1, prev.y1, prev.x2, prev.y2);
            if (!hit || hit.angleDeg < SYS.CFG.K4.minAngDeg) continue;
            if (dist(hit.x, hit.y, seg.x1, seg.y1) < SYS.CFG.K4.minMuzzleU * U) continue;
            if (!bestCross || hit.t < bestCross.hit.t) bestCross = { hit, prev, pk };
          }
          if (bestCross) {
            crossfireUsed = true;
            bestCross.prev.used = true;
            crossfirePairCd[bestCross.pk] = battleTime + SYS.CFG.K4.cd;
            const H = getWaveH();
            const pt = bestCross.hit;
            addRing(pt.x, pt.y, SYS.CFG.K4.radiusU * U, '#38d6ff', 0.25);
            addPopup(pt.x, pt.y - 22, '交叉火力！', '#38d6ff', 17);
            playSfx('railBounce', 4);
            for (const e of enemies) {
              if (!e.dead && dist(pt.x, pt.y, e.x, e.y) <= SYS.CFG.K4.radiusU * U + e.r) {
                damageEnemy(e, H * SYS.CFG.K4.dmgH, 0, null, 0, { src: 'K4', isExtra: true });
                if (e.type !== 'boss') stunEnemy(e, SYS.CFG.K4.stun);
              }
            }
          }
          railHistory.push(nowSeg);
        }
      }

      let railKills = 0, miniHits = 0;
      for (const e of enemies) {
        if (e.dead) continue;
        if (hitOnce.has(e) && hitOnce.get(e) === q.bounces) continue;
        if (rayCircleDist(seg.x1, seg.y1, q.dx, q.dy, e.x, e.y, e.r + 5, seg.len)) {
          hitOnce.set(e, q.bounces);
          const before = e.dead;
          damageEnemy(e, q.dmg, 0, Math.atan2(q.dy, q.dx), 190, {
            src: isMiniW8 ? 'W8' : 'rail',
            isDirect: !isMiniW8,
            isExtra: isMiniW8,
            directPlayer: isMiniW8 ? null : owner,
            baseDmg: D.WEAPONS.railgun.dmg,
            srcX: seg.x1, srcY: seg.y1,
          });
          if (!before && e.dead) railKills++;
          if (isMiniW8 && ++miniHits >= SYS.CFG.W8.pierce) break;
        }
      }
      if (!isMiniW8 && q.bounces >= 2 && railKills >= 2) addPopup(seg.x2, seg.y2 - 20, `折墙×${q.bounces}!`, '#0095ff', 17);

      if (!isMiniW8) {
        for (const b of barrels) {
          if (b.dead) continue;
          if (rayCircleDist(seg.x1, seg.y1, q.dx, q.dy, b.x, b.y, b.r + 4, seg.len)) {
            if (!b.tesla && !b.fused) {
              igniteBarrel(b, 0.55, false, 0, 0, true);
              addPopup(b.x, b.y - 20, '超载充能！', '#9b26ff', 14);
            }
          }
        }
        if (arena.junction && junctionCd <= 0 &&
            rayCircleDist(seg.x1, seg.y1, q.dx, q.dy, arena.junction.x, arena.junction.y, arena.junction.r + 6, seg.len)) {
          triggerJunction();
        }
      }

      if (seg.hit && q.bounces < maxBounces && totalSegs < MAX_SEGS) {
        const { nx, ny, x, y, kind, wall } = seg.hit;
        const dot = q.dx * nx + q.dy * ny;
        const rx = q.dx - 2 * dot * nx;
        const ry = q.dy - 2 * dot * ny;
        const bounceGain = isMiniW8 ? 1.0 : (hasMod('bounce_surge') ? 1.55 : 1.35);
        playSfx('railBounce', q.bounces + 1);
        spawnParticles(x, y, '#00bfff', 8, 180, 3, 0.22);

        // E5 车身反射: direct primary beam hitting subway train side appends 0.30s sweep
        if (kind === 'train' && q.isPrimary && q.bounces === 0 && !sweepDone && Math.abs(ny) > 0.5) {
          sweepDone = true;
          railSweeps.push({
            ox: x, oy: y, dir: 1, left: SYS.CFG.E5.dur,
            sampleTick: 0, samplesDone: 0,
            hitDmg: new Map(),
          });
          addPopup(x, y - 22, '车身扫射！', '#00bfff', 15);
        }

        // W2 定位跳射: bounce point within 7U + LOS to marked enemy fires thin bonus beam
        if (q.isPrimary && fusion && fusion.id === 'W2' && fs && fs.w2TargetId && fs.w2Exp > battleTime && fs.w2Cd <= 0 && totalSegs < MAX_SEGS) {
          const mt = enemies.find((e) => !e.dead && e.eid === fs.w2TargetId);
          if (mt && dist(x, y, mt.x, mt.y) <= SYS.CFG.W2.maxDistU * U && SYS.hasLOS(x, y, mt.x, mt.y, arena.pillars)) {
            fs.w2TargetId = 0; fs.w2Cd = SYS.CFG.W2.cd;
            pushBeam(x, y, mt.x, mt.y, 3.5, '#ffcb2b', 0.2);
            damageEnemy(mt, getWaveH() * SYS.CFG.W2.dmgH, 0, Math.atan2(mt.y - y, mt.x - x), 120, { src: 'W2', isExtra: true });
            addPopup(mt.x, mt.y - 24, '定位跳射！', '#ffcb2b', 14);
          }
        }

        if (!isMiniW8 && kind === 'wall' && wall.prism && totalSegs + 1 < MAX_SEGS) {
          const baseAng = Math.atan2(ry, rx);
          for (const off of [-0.28, 0.28]) {
            queue.push({ ox: x + nx * 3, oy: y + ny * 3, dx: Math.cos(baseAng + off), dy: Math.sin(baseAng + off), bounces: q.bounces + 1, dmg: q.dmg * 0.7 * bounceGain, isPrimary: false });
          }
        } else {
          queue.push({ ox: x + nx * 3, oy: y + ny * 3, dx: rx, dy: ry, bounces: q.bounces + 1, dmg: q.dmg * bounceGain, isPrimary: q.isPrimary });
        }
      }
    }
  }

  function fireArc(owner, ox, oy, angle, dmg, range, isGold) {
    const col = isGold ? '#ffcb2b' : '#00bfff';
    const fusion = owner ? getPlayerFusion(owner) : null;
    const fs = owner ? getFS(owner.id) : null;

    // E1 特斯拉桶: Arc primary directly hits unlit normal red barrel (no wall occlusion) -> 2.4s Tesla charge!
    for (const b of barrels) {
      if (b.dead || b.fused || b.overcharged || b.tesla || b.bossThrown) continue;
      if (dist(ox, oy, b.x, b.y) <= range) {
        const ba = Math.atan2(b.y - oy, b.x - ox);
        if (SYS.angleDiff(ba, angle) <= 0.42 && SYS.hasLOS(ox, oy, b.x, b.y, arena.pillars)) {
          b.tesla = true;
          b.teslaTimer = SYS.CFG.E1.dur;
          b.teslaRounds = 0;
          b.teslaTick = SYS.CFG.E1.interval;
          pushArc(ox, oy, b.x, b.y, '#00c8ff', 0.18);
          addPopup(b.x, b.y - 24, '特斯拉桶！', '#00bfff', 14);
          playSfx('zap');
          break;
        }
      }
    }

    // E7 带电工程车: Arc primary hitting active train body marks this pass!
    if (arena.hasTrain && trainState === 'pass' && !trainElectric.marked) {
      const tr = { x: trainX, y: arena.trackY - arena.trackH / 2 + 8, w: 280, h: arena.trackH - 16 };
      if (SYS.segIntersectsRect(ox, oy, ox + Math.cos(angle) * range, oy + Math.sin(angle) * range, tr)) {
        trainElectric.marked = true;
        addPopup(trainX + 140, arena.trackY - 40, '工程车已带电！', '#00c8ff', 16);
        playSfx('zap');
      }
    }

    let targets = enemies.filter((e) => !e.dead && dist(ox, oy, e.x, e.y) <= range && SYS.hasLOS(ox, oy, e.x, e.y, arena.pillars));
    targets.sort((a, b) => {
      const da = Math.abs(((Math.atan2(a.y - oy, a.x - ox) - angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      const db = Math.abs(((Math.atan2(b.y - oy, b.x - ox) - angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      return (da * 180 + dist(ox, oy, a.x, a.y)) - (db * 180 + dist(ox, oy, b.x, b.y));
    });

    for (const w of walls) {
      const cx = w.x + w.w / 2, cy = w.y + w.h / 2;
      if (dist(ox, oy, cx, cy) <= range) {
        const wa = Math.atan2(cy - oy, cx - ox);
        const diff = Math.abs(((wa - angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        if (diff <= 0.55) {
          w.charged = Math.max(w.charged, 5.5);
          w.chargedBy = owner ? owner.id : 0;
          w.chargedAt = battleTime;
          arcs.push({ x1: ox, y1: oy, x2: cx, y2: cy, life: 0.16, color: col });
          if (cfg.mode === 'online_host') queueEvt({ t: 'arc', x1: Math.round(ox), y1: Math.round(oy), x2: Math.round(cx), y2: Math.round(cy), c: col });
          playSfx('zap');
        }
      }
    }
    if (arena.junction && junctionCd <= 0 && dist(ox, oy, arena.junction.x, arena.junction.y) <= range) {
      const ja = Math.atan2(arena.junction.y - oy, arena.junction.x - ox);
      if (Math.abs(((ja - angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI) <= 0.6) {
        arcs.push({ x1: ox, y1: oy, x2: arena.junction.x, y2: arena.junction.y, life: 0.18, color: col });
        if (cfg.mode === 'online_host') queueEvt({ t: 'arc', x1: Math.round(ox), y1: Math.round(oy), x2: Math.round(arena.junction.x), y2: Math.round(arena.junction.y), c: col });
        triggerJunction();
      }
    }

    let curX = ox, curY = oy;
    const hit = targets.slice(0, 3);
    if (hit.length === 0) {
      const tx = ox + Math.cos(angle) * Math.min(range, 210);
      const ty = oy + Math.sin(angle) * Math.min(range, 210);
      arcs.push({ x1: ox, y1: oy, x2: tx, y2: ty, life: 0.12, color: col });
      if (cfg.mode === 'online_host') queueEvt({ t: 'arc', x1: Math.round(ox), y1: Math.round(oy), x2: Math.round(tx), y2: Math.round(ty), c: col });
      return;
    }
    for (const e of hit) {
      arcs.push({ x1: curX, y1: curY, x2: e.x, y2: e.y, life: 0.15, color: col });
      if (cfg.mode === 'online_host') queueEvt({ t: 'arc', x1: Math.round(curX), y1: Math.round(curY), x2: Math.round(e.x), y2: Math.round(e.y), c: col });
      damageEnemy(e, dmg, 0, null, 0, {
        src: 'arc', isDirect: true, directPlayer: owner, baseDmg: D.WEAPONS.arc.dmg, srcX: ox, srcY: oy,
      });
      if (e.type !== 'boss') stunEnemy(e, 0.22);

      // W4 断路器: mark conductive 3s (FIFO max 4)
      if (fusion && fusion.id === 'W4' && fs) {
        fs.w4Marks = fs.w4Marks.filter((m) => m.eid !== e.eid && m.exp > battleTime);
        if (fs.w4Marks.length >= SYS.CFG.W4.maxMarks) fs.w4Marks.shift();
        fs.w4Marks.push({ eid: e.eid, exp: battleTime + SYS.CFG.W4.markDur });
      }
      // W10 静电仓: Arc primary triggers early discharge of existing Uzi stacks (scaled by n/6, target + 4 nearest in 3U)
      if (fusion && fusion.id === 'W10' && fs && fs.w10Map[e.eid] && fs.w10Map[e.eid].n > 0) {
        const rec = fs.w10Map[e.eid];
        if (battleTime >= (rec.cd || 0)) {
          const ratio = Math.min(1, rec.n / SYS.CFG.W10.maxStacks);
          rec.n = 0; rec.cd = battleTime + SYS.CFG.W10.cd;
          const waveH = getWaveH();
          const sd = waveH * SYS.CFG.W10.dmgH * ratio;
          damageEnemy(e, sd, 0, null, 0, { src: 'W10', isExtra: true });
          const near = enemies
            .filter((oe) => !oe.dead && oe !== e && dist(e.x, e.y, oe.x, oe.y) <= SYS.CFG.W10.radiusU * U && SYS.hasLOS(e.x, e.y, oe.x, oe.y, arena.pillars))
            .sort((a, c) => dist(e.x, e.y, a.x, a.y) - dist(e.x, e.y, c.x, c.y))
            .slice(0, SYS.CFG.W10.extraTargets);
          for (const oe of near) {
            pushArc(e.x, e.y, oe.x, oe.y, '#00c8ff', 0.16);
            damageEnemy(oe, sd, 0, null, 0, { src: 'W10', isExtra: true });
          }
          addPopup(e.x, e.y - 22, '静电放电！', '#00c8ff', 14);
        }
      }
      curX = e.x; curY = e.y;
    }
  }

  function dashAndKick(p, dirX, dirY, aimAngle) {
    // M2 双滑: 2 charges, serial regen, 0.20s min gap
    if (p.dashCharges < 1 || battleTime - p.lastDashAt < SYS.CFG.M2.dashGap) return;
    p.dashCharges--;
    p.lastDashAt = battleTime;
    if (p.dashCd <= 0) p.dashCd = 0.62;
    const len = Math.hypot(dirX, dirY);
    const dx = len > 0.1 ? dirX / len : Math.cos(aimAngle);
    const dy = len > 0.1 ? dirY / len : Math.sin(aimAngle);
    p.dashT = 0.17;
    p.dashVx = dx * 690;
    p.dashVy = dy * 690;
    p.invuln = Math.max(p.invuln, 0.24);
    playSfx('dash');
    spawnParticles(p.x, p.y, '#f4efe3', 8, 130, 4, 0.22);

    // K6 极限救援: A dashes within +-35 deg touching actively-escaping low-HP/crowded B
    if (cfg.ff !== 'off') {
      const dashAng = Math.atan2(dy, dx);
      for (const b of players) {
        if (b === p || b.dead || b.k6Cd > 0) continue;
        if (battleTime - (b.lastCoopMoveAt ?? -99) < 2.0) continue;
        if (dist(p.x, p.y, b.x, b.y) > 74) continue;
        const lowHp = b.hp <= b.maxHp * SYS.CFG.K6.lowHpRatio;
        let crowd = 0;
        let nearE = null, nearD = 9999;
        for (const e of enemies) {
          if (e.dead) continue;
          const d = dist(b.x, b.y, e.x, e.y);
          if (d < nearD) { nearD = d; nearE = e; }
          if (d <= SYS.CFG.K6.crowdU * U) crowd++;
        }
        if (!nearE || (!lowHp && crowd < SYS.CFG.K6.crowdCount)) continue;
        // Avg input over last 0.4s
        const recent = b.inputHist.filter((h) => battleTime - h.t <= SYS.CFG.K6.inputWindow);
        let ax = 0, ay = 0;
        for (const h of recent) { ax += h.ix; ay += h.iy; }
        if (Math.hypot(ax, ay) < 0.1) continue;
        const bMoveAng = Math.atan2(ay, ax);
        const awayAng = Math.atan2(b.y - nearE.y, b.x - nearE.x);
        if (SYS.angleDiff(bMoveAng, awayAng) > SYS.CFG.K6.maxAngDeg * Math.PI / 180) continue;
        if (SYS.angleDiff(dashAng, bMoveAng) > SYS.CFG.K6.dashAngDeg * Math.PI / 180) continue;
        const moved = safeShiftPlayer(b, Math.cos(bMoveAng), Math.sin(bMoveAng), SYS.CFG.K6.shiftU * U);
        if (moved > 0) {
          b.k6Immune = SYS.CFG.K6.immuneDur;
          b.k6Cd = SYS.CFG.K6.cd;
          b.lastCoopMoveAt = battleTime;
          addPopup(b.x, b.y - 28, '极限救援！', '#4de07c', 17);
          playSfx('parry');
          break;
        }
      }
    }

    // Priority: kick barrel before wall!
    let kicked = false;
    for (const b of barrels) {
      if (b.dead || b.bossThrown) continue;
      if (dist(p.x, p.y, b.x, b.y) <= 68) {
        const kickAng = aimAngle;
        const spd = hasMod('long_fuse') ? 900 : 620;
        b.vx = Math.cos(kickAng) * spd;
        b.vy = Math.sin(kickAng) * spd;
        b.attachedWall = null;
        b.kicked = true;
        b.kickedByDevil = b.devilIgnited || b.kickedByDevil;
        // K3 接力足球: different teammate within 2s adds stack (max 3, ABAB allowed) & +0.12s fuse (max +0.36s)
        if (b.lastKicker && b.lastKicker !== p.id && battleTime <= b.relayExp && b.relayStacks < SYS.CFG.K3.maxStacks) {
          b.relayStacks++;
          if (b.fused && b.fuseAdded < SYS.CFG.K3.fuseMaxAdd) {
            const add = Math.min(SYS.CFG.K3.fuseAdd, SYS.CFG.K3.fuseMaxAdd - b.fuseAdded);
            b.fuseTimer += add;
            b.fuseMax = Math.max(b.fuseMax, b.fuseTimer);
            b.fuseAdded += add;
          }
          addPopup(b.x, b.y - 32, `接力×${b.relayStacks}!`, '#ffcb2b', 16);
        } else if (b.lastKicker !== p.id) {
          b.relayStacks = 0;
        }
        if (b.lastKicker !== p.id) {
          b.lastKicker = p.id;
          b.relayExp = battleTime + SYS.CFG.K3.window;
        }
        b.dashKickStamp = p.lastDashAt;
        addPopup(b.x, b.y - 20, b.devilIgnited ? '踢回反杀!' : 'KICK!', b.devilIgnited ? '#ffcb2b' : '#f26419', 15);
        playSfx('kick');
        addHitstop(0.03);
        kicked = true;
        break;
      }
    }
    if (!kicked) {
      for (const wall of walls) {
        const cx = wall.x + wall.w / 2, cy = wall.y + wall.h / 2;
        if (dist(p.x, p.y, cx, cy) <= 78) {
          const boost = hasMod('ram_wall') ? 1.65 : 1;
          pushWallWithPlayer(wall, p, dx * 680 * boost, dy * 680 * boost);
          playSfx('wallSlide');
          addHitstop(0.025);
          break;
        }
      }
    }
  }

  function placeBarrelFor(p, tx, ty) {
    if (p.barrelCd > 0) return;
    const bx = dist(p.x, p.y, tx, ty) <= 175 ? tx : p.x + Math.cos(p.angle) * 72;
    const by = dist(p.x, p.y, tx, ty) <= 175 ? ty : p.y + Math.sin(p.angle) * 72;
    let attach = null;
    for (const w of walls) {
      if (dist(bx, by, w.x + w.w / 2, w.y + w.h / 2) < 58) { attach = w; break; }
    }
    spawnBarrel(bx, by, attach);
    p.barrelCd = 0.28;
    playSfx('placeBarrel');
    if (attach) addPopup(bx, by - 18, '贴桶战车！', '#d99a00', 13);
  }

  function placeWallFor(p, tx, ty) {
    if (p.wallCd > 0) return;
    const wx = dist(p.x, p.y, tx, ty) <= 215 ? tx : p.x + Math.cos(p.angle) * 86;
    const wy = dist(p.x, p.y, tx, ty) <= 215 ? ty : p.y + Math.sin(p.angle) * 86;
    spawnWall(p, wx, wy);
    p.wallCd = 0.28;
  }

  function detonateAll() {
    const cg = chainGroupCounter++;
    chainStats[cg] = 0;
    let count = 0;
    for (const b of barrels) {
      if (b.dead) continue;
      igniteBarrel(b, 0.08 + count * 0.04, false, cg, count, b.overcharged);
      count++;
    }
    if (count > 0) showToast(`引爆 ${count} 只油桶！`, 1.0);
  }

  // Heat Terminal (supports online team card voting!)
  function finishMutationPick(mutId, reason = '') {
    if (mutId) {
      activeMut = mutId;
      lastMutId = mutId;
      mutExpireWave = waveIdx + 3; // covers next 2 waves (e.g. waveIdx=1 -> waves 2,3 i.e. WAVE 3 & 4)
      const m = SYS.MUTATIONS.find((x) => x.id === mutId);
      if (mutId === 'M2') players.forEach((pl) => { pl.dashCharges = 2; });
      showToast(`变异生效（2波）：${m ? m.name : mutId}${reason ? ' · ' + reason : ''}`, 2.5);
    } else {
      activeMut = null;
      mutExpireWave = -1;
      showToast(`维持原状${reason ? ' · ' + reason : ''}`, 1.8);
    }
    mutPhase = false;
    mutPending = false;
    termOv.classList.add('hidden');
    terminal = null;
    for (const p of players) {
      if (p.dead) { p.dead = false; p.hp = 65; p.shield = p.maxShield; p.x = W / 2 + rand(-40, 40); p.y = H / 2; }
    }
    state = 'play';
    startWave(waveIdx + 1);
    if (cfg.mode === 'online_host') NET.sendTermClose(activeMut ? `变异：${activeMut}` : '维持原状', waveIdx, activeMods);
    updateHUD();
  }

  function resolveMutationVotes(reason = '') {
    const counts = [0, 0, 0];
    for (const p of players) {
      const v = termVotes[p.id];
      if (v === 0 || v === 1 || v === 2) counts[v]++;
    }
    const maxV = Math.max(...counts);
    const winners = [0, 1, 2].filter((i) => counts[i] === maxV);
    const pickIdx = (maxV === 0 || winners.length > 1) ? 2 : winners[0];
    const card = currentTermChoices[pickIdx];
    finishMutationPick(card && card.mutId && !card.disabled ? card.mutId : null, reason);
  }

  function openMutationPhase() {
    state = 'terminal';
    mutPhase = true;
    mouse.down = false;
    termVotes = {};
    mutTimer = (cfg.mode === 'online_host' || cfg.mode === 'online_guest') ? SYS.CFG.mutVoteSec : 0;
    const nw1 = D.WAVES[Math.min(waveIdx + 1, D.WAVES.length - 1)];
    const nw2 = D.WAVES[Math.min(waveIdx + 2, D.WAVES.length - 1)];
    const choices = SYS.pickMutationChoices({
      lastMutId,
      nextHasDevil: endless || nw1.devil > 0 || nw2.devil > 0 || nw1.boss || nw2.boss,
      nextHasBrute: endless || nw1.brute > 0 || nw2.brute > 0,
      hasFourDirs: arena.spawns.length >= 4,
    });
    currentTermChoices = choices;
    termOv.classList.remove('hidden');
    $('term-kicker').textContent = 'S2 · 尸潮进化（整队押注 · 2波生效）';
    $('term-title').textContent = mutTimer > 0 ? `投票选择变异（${Math.ceil(mutTimer)}s）` : '选择一项变异或维持原状';
    $('term-heat-val').textContent = '免费';
    $('btn-cashout').classList.add('hidden');
    $('btn-hold').classList.add('hidden');
    $('term-guest-note').classList.toggle('hidden', cfg.mode !== 'online_host');
    renderTerminalCards(choices, false, true);
    if (cfg.mode === 'online_host') {
      NET.sendTermOpen(choices.map((c) => ({ ...c, mutPhase: true })), Math.floor(SYS.CFG.mutVoteSec));
    }
  }

  function renderTerminalCards(choices, isGuestView, isMut = false) {
    const cardsEl = $('term-cards');
    cardsEl.innerHTML = '';
    choices.forEach((c, idx) => {
      const btn = document.createElement('button');
      const cantAfford = (!isGuestView && !isMut && c.cost > 0 && heat < c.cost) || !!c.disabled;
      btn.className = `t-card ${c.tier} ${cantAfford ? 'disabled' : ''}`;
      const voters = Object.entries(termVotes).filter(([, v]) => v === idx).map(([s]) => {
        const hero = D.HEROES[(Number(s) - 1) % D.HEROES.length];
        return `<span class="vote-dot" style="background:${hero.head}">P${s}</span>`;
      }).join('');
      btn.innerHTML = `
        <div class="t-votes">${voters}</div>
        <span class="t-tag">${c.tag}</span>
        <div class="t-name">${c.name}</div>
        <div class="t-desc">${c.desc.replace(/\n/g, '<br/>')}</div>
        <div class="t-cost">${isMut ? (c.disabled ? '不可选' : '免费投票') : (c.cost > 0 ? `需消耗 ${c.cost} HEAT` : '免费获取（保热度）')}</div>
      `;
      if (isMut) {
        if (!c.disabled) {
          btn.onclick = () => {
            if (isGuestView) { NET.sendVote(idx); playSfx('pick'); return; }
            if (cfg.mode === 'online_host') {
              termVotes[mySlotNum()] = idx;
              renderTerminalCards(choices, false, true);
              if (players.every((pl) => termVotes[pl.id] !== undefined)) resolveMutationVotes('全员已投');
            } else {
              playSfx('pick');
              finishMutationPick(c.mutId || null);
            }
          };
        }
      } else if (isGuestView) {
        btn.onclick = () => {
          NET.sendVote(idx);
          playSfx('pick');
        };
      } else if (!cantAfford) {
        btn.onclick = () => {
          if (c.cost > 0) heat = Math.max(0, heat - c.cost);
          if (c.kind === 'weapon') {
            players.forEach((pl) => {
              pl.slots[pl.activeSlot] = c.weaponId;
              pl.ammo[c.weaponId] = D.WEAPONS[c.weaponId].mag;
              syncPlayerFusion(pl);
            });
            showToast(`全队解锁 ${D.WEAPONS[c.weaponId].name}`, 1.8);
          } else {
            activeMods.push(c.mod.id);
            modSet.add(c.mod.id);
            showToast(`全队获得改装：${c.mod.name}`, 2.0);
          }
          playSfx('pick');
          closeTerminalAndNextWave(`获得：${c.name}`);
        };
      }
      cardsEl.appendChild(btn);
    });
  }

  function openTerminal() {
    state = 'terminal';
    mutPhase = false;
    mouse.down = false;
    keys['KeyE'] = false;
    termVotes = {};
    termOv.classList.remove('hidden');
    $('term-kicker').textContent = 'WAVE CLEAR · 热能终端';
    $('term-title').textContent = '选择一项规则改造';
    $('term-heat-val').textContent = Math.floor(heat);
    $('term-guest-note').classList.toggle('hidden', cfg.mode !== 'online_host');

    const availableMods = D.MODS.filter((m) => !modSet.has(m.id));
    const choices = [];
    const localP = players.find((pl) => pl.id === mySlotNum()) || players[0];
    const unownedWeapons = Object.keys(D.WEAPONS).filter((id) => !localP.slots.includes(id));
    if (unownedWeapons.length > 0 && (waveIdx <= 3 || Math.random() < 0.65)) {
      const wid = unownedWeapons[Math.floor(Math.random() * unownedWeapons.length)];
      const w = D.WEAPONS[wid];
      choices.push({
        kind: 'weapon', weaponId: wid,
        name: `武器：${w.name}`, tag: `蓝图 · ${w.tag}`, cost: 0, tier: 'weapon',
        desc: `将全队当前手持槽位替换为【${w.name}】。`,
      });
    }

    const shuffled = [...availableMods].sort(() => Math.random() - 0.5);
    shuffled.sort((a, b) => {
      if (heat >= 120) {
        const ra = a.tier === 'gold' ? 0 : a.tier === 'contra' ? 1 : 2;
        const rb = b.tier === 'gold' ? 0 : b.tier === 'contra' ? 1 : 2;
        return ra - rb;
      }
      return (a.cost === 0 ? 0 : 1) - (b.cost === 0 ? 0 : 1);
    });

    while (choices.length < 3 && shuffled.length > 0) {
      const m = shuffled.shift();
      choices.push({ kind: 'mod', mod: m, name: m.name, tag: m.tag, cost: m.cost, tier: m.tier, desc: m.desc });
    }

    currentTermChoices = choices;
    renderTerminalCards(choices, false, false);

    if (cfg.mode === 'online_host') {
      NET.sendTermOpen(choices, Math.floor(heat));
    }

    const cashBtn = $('btn-cashout');
    const holdBtn = $('btn-hold');
    cashBtn.classList.remove('hidden');
    holdBtn.classList.remove('hidden');
    cashBtn.disabled = heat < 80;
    cashBtn.style.opacity = heat < 80 ? '0.45' : '1';
    cashBtn.onclick = () => {
      if (heat < 80) return;
      heat -= 80;
      for (const p of players) {
        p.dead = false;
        p.hp = Math.min(p.maxHp, p.hp + 45);
        p.shield = p.maxShield;
        for (const k of Object.keys(p.ammo)) p.ammo[k] = D.WEAPONS[k].mag;
      }
      playSfx('cashout');
      closeTerminalAndNextWave('急救兑现完成！(-80 HEAT)');
    };
    holdBtn.onclick = () => {
      playSfx('pick');
      closeTerminalAndNextWave('保留 HEAT · 冲刺更高档！');
    };
  }

  function closeTerminalAndNextWave(toastMsg = '') {
    // S3 unlocks fusion automatically after Wave 1 clears!
    if (!fusionUnlocked && waveIdx >= 0) {
      fusionUnlocked = true;
      players.forEach(syncPlayerFusion);
    }
    // S2: Wave 2 (idx=1), Wave 4 (idx=3), Endless every 2 waves -> Mutation vote phase!
    const needMut = mutPending || waveIdx === 1 || waveIdx === 3 || (endless && waveIdx >= 6 && (waveIdx - 6) % 2 === 1);
    if (needMut && !mutPhase) {
      openMutationPhase();
      return;
    }
    termOv.classList.add('hidden');
    terminal = null;
    for (const p of players) {
      if (p.dead) {
        p.dead = false;
        p.hp = 65;
        p.shield = p.maxShield;
        p.x = W / 2 + rand(-40, 40);
        p.y = H / 2;
      }
    }
    state = 'play';
    startWave(waveIdx + 1);
    if (cfg.mode === 'online_host') {
      NET.sendTermClose(toastMsg, waveIdx, activeMods);
    }
    updateHUD();
  }

  function endRun(victory, netData = null) {
    state = 'end';
    toastTimer = 0;
    toastEl.classList.add('hidden');
    endOv.classList.remove('hidden');
    hudEl.classList.add('hidden');
    ctrlHintEl.classList.add('hidden');

    const d = netData || {
      victory, score, maxHeat, kills, bestBlastKills, hijackCount, parryCount, pinKillCount, activeMods,
    };

    if (cfg.mode === 'online_host' && !netData) NET.sendRunEnd(d);

    const isOnline = cfg.mode === 'online_host' || cfg.mode === 'online_guest';
    $('btn-end-lobby').classList.toggle('hidden', !isOnline);
    $('btn-retry').classList.toggle('hidden', cfg.mode === 'online_guest');
    $('btn-endless').classList.toggle('hidden', !(d.victory && isHostSide()));

    if (d.victory) {
      playSfx('victory');
      $('end-kicker').textContent = 'STAGE CLEARED · 街区清剿完成';
      $('end-title').textContent = '完美通关！';
      $('end-tip').textContent = '你可以继续【无尽加班】挑战 HEAT 999，或换一张地图再战！';
    } else {
      $('end-kicker').textContent = 'RUN OVER';
      $('end-title').textContent = '街头阵亡';
      $('end-tip').textContent = d.hijackCount === 0
        ? '小提示：恶魔火球点着油桶后的 0.45 秒内，按 Space 滑步可以把着火油桶踢回恶魔脸上！'
        : d.parryCount === 0
        ? '小提示：近距离用重型霰弹枪对着火球开火，可以直接把火球反弹回去！'
        : '配合很棒！试试【棱镜铁皮】或【高能电容】打出更疯狂的连锁反应。';
    }

    $('end-stats').innerHTML = `
      <div class="stat-box"><div class="k">总分</div><div class="v">${d.score}</div></div>
      <div class="stat-box"><div class="k">最高 HEAT</div><div class="v">${d.maxHeat}</div></div>
      <div class="stat-box"><div class="k">总击杀</div><div class="v">${d.kills}</div></div>
      <div class="stat-box"><div class="k">最佳单次连锁</div><div class="v">${d.bestBlastKills}</div></div>
      <div class="stat-box"><div class="k">踢桶反杀 / 弹火球</div><div class="v">${d.hijackCount} / ${d.parryCount}</div></div>
      <div class="stat-box"><div class="k">推墙夹击击杀</div><div class="v">${d.pinKillCount}</div></div>
    `;

    const mEl = $('end-mods');
    mEl.innerHTML = '';
    (d.activeMods || []).forEach((id) => {
      const m = D.MODS.find((x) => x.id === id);
      if (!m) return;
      const s = document.createElement('span');
      s.className = `mod-badge ${m.tier}`;
      s.textContent = m.name;
      mEl.appendChild(s);
    });
  }

  // Host Authoritative Simulation
  function updateHost(dt) {
    worldTime += dt;
    battleTime += dt;
    if (toastTimer > 0) {
      toastTimer -= dt;
      if (toastTimer <= 0) toastEl.classList.add('hidden');
    }
    if (hitstop > 0) { hitstop -= dt; return; }

    // Cooldown ticks for S3/S5/M1
    for (const pid of Object.keys(fusionState)) {
      const fs = fusionState[pid];
      fs.w1Cd = Math.max(0, fs.w1Cd - dt);
      fs.w2Cd = Math.max(0, fs.w2Cd - dt);
      fs.w3Cd = Math.max(0, fs.w3Cd - dt);
      fs.w4Cd = Math.max(0, fs.w4Cd - dt);
      fs.w6Cd = Math.max(0, fs.w6Cd - dt);
      fs.w7Cd = Math.max(0, fs.w7Cd - dt);
      fs.m1RicoCd = Math.max(0, fs.m1RicoCd - dt);
      fs.w4Marks = fs.w4Marks.filter((m) => m.exp > battleTime);
      for (const eid of Object.keys(fs.w10Map)) {
        if (battleTime - fs.w10Map[eid].last > SYS.CFG.W10.decay) delete fs.w10Map[eid];
      }
    }
    railHistory = railHistory.filter((s) => battleTime - s.t <= SYS.CFG.K4.window + 0.05);

    // M1 delayed mini spawns (capped at 12 alive)
    for (let i = splitSpawns.length - 1; i >= 0; i--) {
      splitSpawns[i].t -= dt;
      if (splitSpawns[i].t <= 0) {
        const sp = splitSpawns.splice(i, 1)[0];
        const miniAlive = enemies.filter((e) => !e.dead && e.isMini).length;
        const toSpawn = Math.min(SYS.CFG.M1.count, SYS.CFG.M1.maxAlive - miniAlive);
        const H = getWaveH();
        for (let k = 0; k < toSpawn; k++) {
          spawnEnemy('zombie', sp.x + rand(-14, 14), sp.y + rand(-14, 14), { isMini: true });
          const m = enemies[enemies.length - 1];
          m.r = 10;
          m.hp = H * SYS.CFG.M1.hpH; m.maxHp = m.hp;
          m.speed *= SYS.CFG.M1.speedMult;
          m.dmg *= SYS.CFG.M1.dmgMult;
          m.splitMark = false; m.rushMark = false;
        }
      }
    }

    // E3 oil puddle burn ticks
    if (oilState.dur > 0) {
      oilState.dur -= dt;
      if (oilState.dur <= 0 && oilState.burn <= 0) oilState.dur = 0;
    }
    if (oilState.burn > 0) {
      oilState.burn -= dt;
      oilState.tick -= dt;
      if (oilState.tick <= 0) {
        oilState.tick = SYS.CFG.E3.tickInterval;
        const H = getWaveH();
        for (const pz of arena.puddles) {
          for (const e of enemies) {
            if (!e.dead && e.x > pz.x && e.x < pz.x + pz.w && e.y > pz.y && e.y < pz.y + pz.h) {
              damageEnemy(e, H * SYS.CFG.E3.dmgH, 0, null, 0, { src: 'E3', isExtra: true });
            }
          }
          for (const p of players) {
            if (!p.dead && cfg.ff !== 'off' && p.x > pz.x && p.x < pz.x + pz.w && p.y > pz.y && p.y < pz.y + pz.h) {
              damagePlayer(p, SYS.CFG.E3.playerDmg, true);
            }
          }
        }
      }
    }

    // E5 train reflection short sweeps (3 samples over 0.30s, max 0.65H per enemy)
    for (let i = railSweeps.length - 1; i >= 0; i--) {
      const sw = railSweeps[i];
      sw.left -= dt;
      sw.sampleTick -= dt;
      if (trainState !== 'pass') { railSweeps.splice(i, 1); continue; }
      if (sw.sampleTick <= 0 && sw.samplesDone < SYS.CFG.E5.samples) {
        sw.sampleTick = SYS.CFG.E5.dur / SYS.CFG.E5.samples;
        sw.samplesDone++;
        const H = getWaveH();
        const segLen = SYS.CFG.E5.sweepLenU * U;
        let tx = clamp(sw.ox + segLen * sw.dir, PAD, W - PAD);
        // Clamp sweep segment at first concrete pillar
        for (const pr of arena.pillars) {
          if (sw.oy >= pr.y && sw.oy <= pr.y + pr.h && pr.x >= sw.ox && pr.x < tx) tx = pr.x;
        }
        pushBeam(sw.ox, sw.oy, tx, sw.oy, 4, '#00bfff', 0.12);
        for (const e of enemies) {
          if (e.dead) continue;
          if (SYS.pointToSegDist(e.x, e.y, sw.ox, sw.oy, tx, sw.oy) <= e.r + 6 && SYS.hasLOS(sw.ox, sw.oy, e.x, e.y, arena.pillars)) {
            const prev = sw.hitDmg.get(e) || 0;
            const add = Math.min(H * SYS.CFG.E5.maxDmgH - prev, (H * SYS.CFG.E5.maxDmgH) / SYS.CFG.E5.samples);
            if (add > 0) { sw.hitDmg.set(e, prev + add); damageEnemy(e, add, 0, null, 0, { src: 'E5', isExtra: true }); }
          }
        }
      }
      if (sw.left <= 0 || sw.samplesDone >= SYS.CFG.E5.samples) railSweeps.splice(i, 1);
    }

    // W9 high-voltage rail corridors (3s, 0.5s tick, max 6 ticks = 0.84H)
    for (let i = railLines.length - 1; i >= 0; i--) {
      const l = railLines[i];
      l.life -= dt; l.tick -= dt;
      if (l.tick <= 0) {
        l.tick = SYS.CFG.W9.interval;
        const H = getWaveH();
        const halfW = (SYS.CFG.W9.widthU * U) / 2;
        for (const e of enemies) {
          if (e.dead) continue;
          const cnt = l.hitTicks.get(e.eid) || 0;
          if (cnt >= SYS.CFG.W9.maxTicks) continue;
          if (SYS.pointToSegDist(e.x, e.y, l.x1, l.y1, l.x2, l.y2) <= halfW + e.r) {
            l.hitTicks.set(e.eid, cnt + 1);
            damageEnemy(e, H * SYS.CFG.W9.dmgH, 0, null, 0, { src: 'W9', isExtra: true });
          }
        }
      }
      if (l.life <= 0) railLines.splice(i, 1);
    }

    // E7 electrified subway track after train exits
    if (trainElectric.warn > 0) {
      trainElectric.warn -= dt;
      if (trainElectric.warn <= 0) { trainElectric.dur = SYS.CFG.E7.dur; trainElectric.tick = 0.01; }
    } else if (trainElectric.dur > 0) {
      trainElectric.dur -= dt;
      trainElectric.tick -= dt;
      while (trainElectric.tick <= 0 && trainElectric.ticksLeft > 0) {
        trainElectric.tick += SYS.CFG.E7.interval;
        trainElectric.ticksLeft--;
        const H = getWaveH();
        const top = arena.trackY - arena.trackH / 2 + 4;
        const bot = arena.trackY + arena.trackH / 2 - 4;
        for (const e of enemies) {
          if (!e.dead && e.y > top && e.y < bot) {
            damageEnemy(e, H * SYS.CFG.E7.dmgH, 0, null, 0, { src: 'E7', isExtra: true });
            if (!e.eleHitOnce && e.type !== 'boss') { e.eleHitOnce = true; stunEnemy(e, SYS.CFG.E7.stunDur); }
          }
        }
        for (const p of players) {
          if (!p.dead && cfg.ff !== 'off' && p.y > top && p.y < bot && p.invuln <= 0) damagePlayer(p, 8, true);
        }
      }
    }

    // M5 双哨: bind up to 2 earliest stationary (>=0.6s) kinetic walls
    if (activeMut === 'M5') {
      sentryRebindCd = Math.max(0, sentryRebindCd - dt);
      const stillWalls = walls.filter((w) => w.stillT >= SYS.CFG.M5.stillDur);
      for (let i = 0; i < SYS.CFG.M5.maxSentries; i++) {
        const s = sentryState[i];
        let w = walls.find((x) => x.wid === s.wallId);
        if (!w) {
          if (s.wallId !== 0) { s.wallId = 0; sentryRebindCd = SYS.CFG.M5.rebindCd; }
          if (sentryRebindCd <= 0) {
            const pick = stillWalls.find((sw) => !sentryState.some((os) => os.wallId === sw.wid));
            if (pick) s.wallId = pick.wid;
          }
          continue;
        }
        if (Math.hypot(w.vx, w.vy) > 15) continue;
        s.cd -= dt;
        if (s.cd <= 0) {
          const cx = w.x + w.w / 2, cy = w.y + w.h / 2;
          let near = null, bd = SYS.CFG.M5.rangeU * U;
          for (const e of enemies) {
            if (e.dead) continue;
            const d = dist(cx, cy, e.x, e.y);
            if (d <= bd && SYS.hasLOS(cx, cy, e.x, e.y, arena.pillars)) { bd = d; near = e; }
          }
          if (near) {
            s.cd = SYS.CFG.M5.fireInterval;
            const a = Math.atan2(near.y - cy, near.x - cx);
            bullets.push({
              x: cx, y: cy, vx: Math.cos(a) * 780, vy: Math.sin(a) * 780,
              dmg: getWaveH() * SYS.CFG.M5.dmgH, knock: 60, color: '#ffcb2b',
              pierce: 0, hitSet: new Set(), life: 0.45,
              src: 'M5', isExtra: true, noBarrel: true,
            });
            spawnParticles(cx, cy, '#ffcb2b', 3, 100, 3, 0.12);
          }
        }
      }
    }

    if (bossThrowIndicator) {
      bossThrowIndicator.t -= dt;
      if (bossThrowIndicator.t <= 0) bossThrowIndicator = null;
    }

    shakeMag = Math.max(0, shakeMag - dt * 36);
    shakeX *= 0.8; shakeY *= 0.8;

    if (heat > 0) {
      const decayRate = 1.6 + (heat / 100) * 3.1;
      heat = Math.max(0, heat - decayRate * dt);
    }

    if (spawnRemain > 0) {
      spawnTimer -= dt;
      const maxAlive = 44 + players.length * 6;
      if (spawnTimer <= 0 && enemies.length < maxAlive) {
        const wc = getWaveCfg();
        spawnTimer = wc.interval;
        spawnRemain--;
        const r = Math.random();
        const devilChance = Math.min(0.5, wc.devil * (hasMod('devil_pact') ? 1.85 : 1));
        const et = r < devilChance ? 'devil' : r < devilChance + wc.brute ? 'brute' : r < devilChance + wc.brute + wc.runner ? 'runner' : 'zombie';
        if (activeMut === 'M5' && arena.spawns.length >= 4) {
          // Rotate N/E/S/W groups >=4U from players
          let chosen = null;
          for (let t = 0; t < arena.spawns.length; t++) {
            const sp = arena.spawns[(spawnDirIdx + t) % arena.spawns.length];
            if (players.every((pl) => pl.dead || dist(pl.x, pl.y, sp.x, sp.y) >= SYS.CFG.M5.minPlayerU * U)) {
              chosen = sp; spawnDirIdx = (spawnDirIdx + t + 1) % arena.spawns.length; break;
            }
          }
          if (chosen) spawnEnemy(et, chosen.x, chosen.y);
          else spawnEnemy(et);
        } else {
          spawnEnemy(et);
        }
      }
    } else if (enemies.length === 0 && splitSpawns.length === 0) {
      if (!endless && waveIdx === D.WAVES.length - 1) {
        waveClearDelay += dt;
        if (waveClearDelay >= 1.2) endRun(true);
      } else if (!terminal) {
        waveClearDelay += dt;
        if (waveClearDelay >= 0.7) {
          terminal = { x: W / 2, y: H / 2, r: 34, pulse: 0 };
          spawnParticles(W / 2, H / 2, '#ffcb2b', 22, 240, 5, 0.5);
          showToast('热能终端已降落中央 · 靠近或按 E 开启！', 3.0);
        }
      }
    }

    if (terminal) {
      terminal.pulse += dt * 4;
      for (const p of players) {
        const rq = remoteQueue[p.id];
        const eHit = (p.id === mySlotNum() && keys['KeyE']) || (rq && rq.pressE);
        if (!p.dead && (dist(p.x, p.y, terminal.x, terminal.y) <= 56 || eHit)) {
          openTerminal();
          return;
        }
      }
    }

    if (puddleCharge > 0) puddleCharge -= dt;
    if (junctionCd > 0) junctionCd -= dt;
    if (arena.hasTrain) updateTrain(dt);

    updatePlayers(dt);
    updateWalls(dt);
    updateBarrels(dt);
    updateMiniMines(dt);
    updateBullets(dt);
    updateFireballs(dt);
    updateFireZones(dt);
    updatePickups(dt);
    updateEnemies(dt);
    updateVfx(dt);

    // Host broadcasts snapshot at 20 Hz
    if (cfg.mode === 'online_host') {
      snapshotTimer -= dt;
      if (snapshotTimer <= 0) {
        snapshotTimer = 0.05;
        sendSnapshot();
      }
    }

    updateHUD();
  }

  function updateGuest(dt) {
    worldTime += dt;
    if (toastTimer > 0) {
      toastTimer -= dt;
      if (toastTimer <= 0) toastEl.classList.add('hidden');
    }
    shakeMag = Math.max(0, shakeMag - dt * 36);
    shakeX *= 0.8; shakeY *= 0.8;

    // Immediate client-side local player movement & aim prediction!
    const me = players.find((p) => p.id === NET.slot);
    const mv = getLocalMoveInput();
    if (me && !me.dead) {
      const ix = mv.ix;
      const iy = mv.iy;
      const len = Math.hypot(ix, iy);
      if (len > 0) {
        me.x = clamp(me.x + (ix / len) * me.speed * dt, PAD + me.r, W - PAD - me.r);
        me.y = clamp(me.y + (iy / len) * me.speed * dt, PAD + me.r, H - PAD - me.r);
        for (const r of arena.pillars) resolveCircleRect(me, me.r, r);
        for (const wall of walls) resolveCircleRect(me, me.r, wall);
        me.bob += dt * 13;
      }
      if (touchUI.aimActive) {
        me.angle = touchUI.aimAngle;
        mouse.x = me.x + Math.cos(me.angle) * 140;
        mouse.y = me.y + Math.sin(me.angle) * 140;
      } else {
        me.angle = Math.atan2(mouse.y - me.y, mouse.x - me.x);
      }
    }

    // Stream input at ~30 Hz
    inputTimer -= dt;
    if (inputTimer <= 0) {
      inputTimer = 0.033;
      NET.sendInput({
        ix: +mv.ix.toFixed(2),
        iy: +mv.iy.toFixed(2),
        mx: Math.round(mouse.x),
        my: Math.round(mouse.y),
        fire: !!(mouse.down || touchUI.firing),
        slot: me ? me.activeSlot : 0,
        dash: pendingActions.dash,
        barrel: pendingActions.barrel,
        wall: pendingActions.wall,
        detonate: pendingActions.detonate,
        pressE: pendingActions.pressE,
      });
      pendingActions = { dash: false, barrel: false, wall: false, detonate: false, pressE: false };
    }

    updateVfx(dt);
    updateHUD();
  }

  function sendSnapshot() {
    NET.sendState({
      w: waveIdx,
      en: endless ? 1 : 0,
      h: Math.floor(heat),
      mh: maxHeat,
      sc: score,
      pc: +puddleCharge.toFixed(1),
      jc: +junctionCd.toFixed(1),
      ts: trainState,
      tw: +trainWarnT.toFixed(1),
      tx: Math.round(trainX),
      tm: terminal ? { x: terminal.x, y: terminal.y, r: terminal.r } : null,
      md: activeMods,
      mut: activeMut,
      oil: oilState.burn > 0 ? 1 : (oilState.dur > 0 ? 2 : 0),
      te: trainElectric.dur > 0 ? 1 : (trainElectric.warn > 0 ? 2 : 0),
      rl: railLines.map((l) => [Math.round(l.x1), Math.round(l.y1), Math.round(l.x2), Math.round(l.y2)]),
      bti: bossThrowIndicator ? [Math.round(bossThrowIndicator.x), Math.round(bossThrowIndicator.y), bossThrowIndicator.r] : null,
      p: players.map((p) => ({
        i: p.id, n: p.name, x: Math.round(p.x), y: Math.round(p.y), a: +p.angle.toFixed(2),
        hp: Math.ceil(p.hp), sh: Math.ceil(p.shield), d: p.dead ? 1 : 0, fl: p.flash > 0 ? 1 : 0,
        sl: p.slots, as: p.activeSlot, am: p.ammo[p.slots[p.activeSlot]], amAll: p.ammo,
      })),
      e: enemies.map((e) => e.type === 'boss'
        ? [e.type, Math.round(e.x), Math.round(e.y), e.r, Math.ceil(e.hp), Math.ceil(e.maxHp), e.hitFlash > 0 ? 1 : 0, e.stun > 0 ? 1 : 0, e.bossPhase || 1, Math.ceil(e.bossArmL || 0), Math.ceil(e.bossArmR || 0), e.bossAction || '', +(e.bossChargeAng || 0).toFixed(2)]
        : [e.type, Math.round(e.x), Math.round(e.y), e.r, Math.ceil(e.hp), Math.ceil(e.maxHp), e.hitFlash > 0 ? 1 : 0, e.stun > 0 ? 1 : 0]),
      b: barrels.map((b) => [Math.round(b.x), Math.round(b.y), b.fused ? 1 : 0, +b.fuseTimer.toFixed(2), +b.fuseMax.toFixed(2), b.overcharged ? 1 : 0, b.devilIgnited ? 1 : 0, b.tesla ? 1 : 0]),
      wl: walls.map((w) => [Math.round(w.x), Math.round(w.y), w.w, w.h, w.charged > 0 ? 1 : 0, w.prism ? 1 : 0, w.flash > 0 ? 1 : 0, w.storedFire > 0 ? 1 : 0]),
      bu: bullets.slice(0, 70).map((b) => [Math.round(b.x), Math.round(b.y), b.color]),
      fb: fireballs.slice(0, 40).map((f) => [Math.round(f.x), Math.round(f.y), f.r, f.color]),
      fz: fireZones.slice(0, 24).map((z) => [Math.round(z.x), Math.round(z.y), z.r, +z.life.toFixed(1)]),
      mm: miniMines.map((m) => [Math.round(m.x), Math.round(m.y)]),
      pk: pickups.map((k) => [Math.round(k.x), Math.round(k.y)]),
      ev: netEvents,
    });
    netEvents = [];
  }

  function applySnapshot(d) {
    if (cfg.mode !== 'online_guest') return;
    waveIdx = d.w;
    endless = !!d.en;
    heat = d.h;
    maxHeat = d.mh;
    score = d.sc;
    puddleCharge = d.pc;
    junctionCd = d.jc;
    trainState = d.ts;
    trainWarnT = d.tw;
    trainX = d.tx;
    terminal = d.tm ? { ...d.tm, pulse: worldTime * 4 } : null;
    if (Array.isArray(d.md)) {
      activeMods = d.md;
      modSet = new Set(d.md);
    }
    if (d.mut !== undefined) activeMut = d.mut;
    if (d.oil !== undefined) {
      oilState.burn = d.oil === 1 ? 1 : 0;
      oilState.dur = d.oil === 2 ? 1 : 0;
    }
    if (d.te !== undefined) {
      trainElectric.dur = d.te === 1 ? 1 : 0;
      trainElectric.warn = d.te === 2 ? 1 : 0;
    }
    if (Array.isArray(d.rl)) railLines = d.rl.map(([x1, y1, x2, y2]) => ({ x1, y1, x2, y2 }));
    bossThrowIndicator = Array.isArray(d.bti) ? { x: d.bti[0], y: d.bti[1], r: d.bti[2] } : null;

    // Reconcile players smoothly (keep local prediction snappy!)
    const nextPlayers = [];
    for (const sp of d.p) {
      let existing = players.find((pl) => pl.id === sp.i);
      const hero = D.HEROES[(sp.i - 1) % D.HEROES.length];
      if (!existing) {
        existing = makePlayer(sp.i, sp.n, sp.x, sp.y);
      }
      if (sp.i === NET.slot) {
        // Gentle correction only if drifted > 26px
        if (dist(existing.x, existing.y, sp.x, sp.y) > 26) {
          existing.x += (sp.x - existing.x) * 0.45;
          existing.y += (sp.y - existing.y) * 0.45;
        }
      } else {
        existing.x += (sp.x - existing.x) * 0.65;
        existing.y += (sp.y - existing.y) * 0.65;
        existing.angle = sp.a;
      }
      existing.name = sp.n;
      existing.hp = sp.hp;
      existing.shield = sp.sh;
      existing.dead = !!sp.d;
      existing.flash = sp.fl ? 0.1 : 0;
      existing.slots = sp.sl;
      existing.activeSlot = sp.as;
      if (sp.amAll) existing.ammo = sp.amAll;
      existing.colorHead = hero.head;
      existing.colorBody = hero.body;
      existing.colorPants = hero.pants;
      existing.skin = hero.skin;
      existing.hair = hero.hair;
      existing.visor = hero.visor;
      existing.vest = hero.vest;
      nextPlayers.push(existing);
    }
    players = nextPlayers;

    enemies = d.e.map((arr) => {
      const [type, x, y, r, hp, maxHp, fl, st, bp, al, ar, ba, bc] = arr;
      const colMap = {
        zombie: ['#e6ecf0', '#a6c4d8'],
        runner: ['#9e1919', '#b5cede'],
        brute: ['#d8cfb8', '#e6dec8'],
        devil: ['#c91f1f', '#e02822'],
        boss: ['#8a1010', '#e62420'],
      };
      const pair = colMap[type] || colMap.zombie;
      return { type, x, y, r, hp, maxHp, hitFlash: fl ? 0.1 : 0, stun: st ? 0.2 : 0, bob: worldTime * 6 + x * 0.05, color: pair[0], head: pair[1], bossPhase: bp || 1, bossArmL: al || 0, bossArmR: ar || 0, bossAction: ba || '', bossChargeAng: bc || 0 };
    });
    barrels = d.b.map(([x, y, fused, ft, fm, over, dev, tes]) => ({ x, y, r: 14, fused: !!fused, fuseTimer: ft, fuseMax: fm, overcharged: !!over, devilIgnited: !!dev, tesla: !!tes }));
    walls = d.wl.map(([x, y, w, h, ch, pr, fl, sf]) => ({ x, y, w, h, charged: ch ? 1 : 0, prism: !!pr, flash: fl ? 0.1 : 0, storedFire: sf ? 1 : 0 }));
    bullets = d.bu.map(([x, y, color]) => ({ x, y, color }));
    fireballs = d.fb.map(([x, y, r, color]) => ({ x, y, r, color }));
    fireZones = d.fz.map(([x, y, r, life]) => ({ x, y, r, life }));
    miniMines = d.mm.map(([x, y]) => ({ x, y }));
    pickups = d.pk.map(([x, y]) => ({ x, y }));

    // Process one-shot events
    for (const ev of (d.ev || [])) {
      if (ev.t === 'bld') decalBlood(ev.x, ev.y, ev.r, ev.c, true);
      else if (ev.t === 'scr') decalScorch(ev.x, ev.y, ev.r, true);
      else if (ev.t === 'crp') decalCorpse(ev.x, ev.y, ev.a, ev.c, ev.s, true);
      else if (ev.t === 'pop') addPopup(ev.x, ev.y, ev.s, ev.c, ev.z, true);
      else if (ev.t === 'pt') spawnParticles(ev.x, ev.y, ev.c, ev.n, ev.sp, ev.sz, ev.l, true);
      else if (ev.t === 'ring') addRing(ev.x, ev.y, ev.r, ev.c, ev.l, true);
      else if (ev.t === 'bm') beams.push({ x1: ev.x1, y1: ev.y1, x2: ev.x2, y2: ev.y2, width: ev.w, color: ev.c, life: 0.24, maxLife: 0.24 });
      else if (ev.t === 'arc') arcs.push({ x1: ev.x1, y1: ev.y1, x2: ev.x2, y2: ev.y2, color: ev.c, life: 0.16 });
      else if (ev.t === 'shake') shakeMag = Math.min(22, Math.max(shakeMag, ev.m));
      else if (ev.t === 'toast') showToast(ev.m, ev.d, false);
      else if (ev.t === 'sfx' && window.SFX[ev.n]) window.SFX[ev.n](ev.a);
    }
  }

  function updateTrain(dt) {
    if (trainState === 'idle') {
      trainTimer -= dt;
      if (trainTimer <= 0) { trainState = 'warn'; trainWarnT = 2.2; playSfx('trainWarn'); }
    } else if (trainState === 'warn') {
      trainWarnT -= dt;
      if (trainWarnT <= 0) { trainState = 'pass'; trainX = -320; trainHitSet.clear(); playSfx('trainPass'); addShake(10); }
    } else if (trainState === 'pass') {
      trainX += 1550 * dt;
      const top = arena.trackY - arena.trackH / 2 + 8;
      const bot = arena.trackY + arena.trackH / 2 - 8;
      for (const e of enemies) {
        if (!e.dead && !trainHitSet.has(e) && e.x > trainX && e.x < trainX + 280 && e.y > top && e.y < bot) {
          trainHitSet.add(e);
          if (e.type === 'boss') {
            // B4 fair train hit: 0.15M + 2.5s knockdown (max 2x/fight, then 0.025M no stun)
            if (e.bossTrainHits < SYS.CFG.boss.B4.trainMax) {
              e.bossTrainHits++;
              damageEnemy(e, e.maxHp * SYS.CFG.boss.B4.trainDmgM, 0, null, 0, { src: 'boss_special', bypassCap: true });
              stunEnemy(e, SYS.CFG.boss.B4.trainStun);
              addPopup(e.x, e.y - 40, '列车重创！倒地2.5s', '#ffcb2b', 18);
            } else {
              damageEnemy(e, e.maxHp * SYS.CFG.boss.B4.trainLateM, 0, null, 0, { src: 'boss_special', bypassCap: true });
            }
          } else {
            damageEnemy(e, 999, 0, 0, 600);
            addPopup(e.x, e.y - 20, '轨道碾碎！', '#ffcb2b', 16);
          }
        }
      }
      for (const b of barrels) {
        if (!b.dead && b.x > trainX && b.x < trainX + 280 && b.y > top && b.y < bot) explodeBarrel(b, true);
      }
      for (const p of players) {
        if (!p.dead && p.invuln <= 0 && p.x > trainX && p.x < trainX + 280 && p.y > top && p.y < bot) {
          damagePlayer(p, 35);
          p.vy += (p.y < arena.trackY ? -420 : 420);
        }
      }
      if (trainX > W + 340) {
        trainState = 'idle'; trainTimer = 22;
        if (trainElectric.marked) {
          trainElectric.marked = false;
          trainElectric.warn = SYS.CFG.E7.warnDur;
          trainElectric.ticksLeft = SYS.CFG.E7.ticks;
          for (const e of enemies) e.eleHitOnce = false;
          showToast('轨道带电警示！', 1.4);
        }
      }
    }
  }

  function updatePlayers(dt) {
    for (const p of players) {
      if (p.dead) continue;
      p.invuln = Math.max(0, p.invuln - dt);
      p.flash = Math.max(0, p.flash - dt);
      p.fireCd = Math.max(0, p.fireCd - dt);
      p.barrelCd = Math.max(0, p.barrelCd - dt);
      p.wallCd = Math.max(0, p.wallCd - dt);
      p.k1Cd = Math.max(0, p.k1Cd - dt);
      p.k6Cd = Math.max(0, p.k6Cd - dt);
      p.k6Immune = Math.max(0, p.k6Immune - dt);
      // M2 2-charge serial dash recovery
      const maxCharges = activeMut === 'M2' ? 2 : 1;
      if (p.dashCharges < maxCharges) {
        p.dashCd -= dt;
        if (p.dashCd <= 0) {
          p.dashCharges++;
          p.dashCd = p.dashCharges < maxCharges ? 0.62 : 0;
        }
      } else p.dashCd = 0;

      if (p.shieldDelay > 0) p.shieldDelay -= dt;
      else if (p.shield < p.maxShield) p.shield = Math.min(p.maxShield, p.shield + 10 * dt);

      for (const wid of Object.keys(p.ammo)) {
        const w = D.WEAPONS[wid];
        if (p.ammo[wid] < w.mag) p.ammo[wid] = Math.min(w.mag, p.ammo[wid] + w.regen * dt);
      }

      let ix = 0, iy = 0;
      let aimX = mouse.x, aimY = mouse.y;
      let firing = false;

      if (p.id === mySlotNum()) {
        const mv = getLocalMoveInput();
        ix = mv.ix;
        iy = mv.iy;
        if (touchUI.aimActive) {
          p.angle = touchUI.aimAngle;
          mouse.x = p.x + Math.cos(p.angle) * 140;
          mouse.y = p.y + Math.sin(p.angle) * 140;
        } else {
          p.angle = Math.atan2(mouse.y - p.y, mouse.x - p.x);
        }
        firing = !!(mouse.down || touchUI.firing);
      } else if (cfg.mode === 'online_host' && remoteInputs[p.id]) {
        const ri = remoteInputs[p.id];
        ix = ri.ix || 0;
        iy = ri.iy || 0;
        aimX = ri.mx ?? p.x + 100;
        aimY = ri.my ?? p.y;
        p.angle = Math.atan2(aimY - p.y, aimX - p.x);
        if (ri.slot === 0 || ri.slot === 1) p.activeSlot = ri.slot;
        firing = !!ri.fire;

        const rq = remoteQueue[p.id];
        if (rq) {
          if (rq.dash) dashAndKick(p, ix, iy, p.angle);
          if (rq.barrel) placeBarrelFor(p, aimX, aimY);
          if (rq.wall) placeWallFor(p, aimX, aimY);
          if (rq.detonate) detonateAll();
          remoteQueue[p.id] = null;
        }
      } else if (cfg.mode === 'coop') {
        if (keys['ArrowUp']) iy -= 1;
        if (keys['ArrowDown']) iy += 1;
        if (keys['ArrowLeft']) ix -= 1;
        if (keys['ArrowRight']) ix += 1;
        let near = null, bd = 480;
        for (const e of enemies) {
          if (e.dead) continue;
          const d = dist(p.x, p.y, e.x, e.y);
          if (d < bd) { bd = d; near = e; }
        }
        if (near) p.angle = Math.atan2(near.y - p.y, near.x - p.x);
        else if (ix || iy) p.angle = Math.atan2(iy, ix);
        firing = enemies.length > 0;
        if (keys['Enter']) placeBarrelFor(p, p.x + Math.cos(p.angle) * 38, p.y + Math.sin(p.angle) * 38);
      }

      // Record recent 0.4s input history for K6 极限救援
      p.inputHist.push({ t: battleTime, ix, iy });
      while (p.inputHist.length > 0 && battleTime - p.inputHist[0].t > SYS.CFG.K6.inputWindow + 0.05) p.inputHist.shift();

      if (p.cannonT > 0) {
        // K1 人体炮弹 launch
        p.cannonT -= dt;
        const stepX = p.cannonVx * dt, stepY = p.cannonVy * dt;
        const nx = clamp(p.x + stepX, PAD + p.r, W - PAD - p.r);
        const ny = clamp(p.y + stepY, PAD + p.r, H - PAD - p.r);
        let hitWall = nx !== p.x + stepX || ny !== p.y + stepY;
        const probe = { x: nx, y: ny };
        for (const r of arena.pillars) if (resolveCircleRect(probe, p.r, r)) hitWall = true;
        if (hitWall) p.cannonT = 0;
        else { p.x = nx; p.y = ny; }
        for (const e of enemies) {
          if (e.dead || p.cannonHits.has(e) || p.cannonHits.size >= SYS.CFG.K1.maxHits) continue;
          if (dist(p.x, p.y, e.x, e.y) <= e.r + (SYS.CFG.K1.widthU * U) / 2) {
            p.cannonHits.add(e);
            damageEnemy(e, getWaveH() * SYS.CFG.K1.dmgH, 0, Math.atan2(p.cannonVy, p.cannonVx), 380, { src: 'K1', isExtra: true });
          }
        }
      } else if (p.dashT > 0) {
        p.dashT -= dt;
        p.x += p.dashVx * dt;
        p.y += p.dashVy * dt;
        if (hasMod('afterburn')) {
          fireZones.push({ x: p.x, y: p.y, r: 22, life: 1.1, tick: 0 });
          for (const b of barrels) if (!b.fused && dist(p.x, p.y, b.x, b.y) <= 34) igniteBarrel(b, 0.5, false);
        }
        if (hasMod('wide_parry')) {
          for (const fb of fireballs) if (!fb.friendly && dist(p.x, p.y, fb.x, fb.y) <= 44) reflectFireball(fb, p, p.angle);
        }
        for (const b of barrels) {
          if (b.dead || b.bossThrown) continue;
          if (dist(p.x, p.y, b.x, b.y) <= p.r + b.r + 12) {
            const spd = hasMod('long_fuse') ? 860 : 560;
            b.vx = Math.cos(p.angle) * spd;
            b.vy = Math.sin(p.angle) * spd;
            b.kicked = true;
            b.kickedByDevil = b.devilIgnited || b.kickedByDevil;
            b.attachedWall = null;
            if (b.dashKickStamp !== p.lastDashAt) {
              b.dashKickStamp = p.lastDashAt;
              if (b.lastKicker && b.lastKicker !== p.id && battleTime <= b.relayExp && b.relayStacks < SYS.CFG.K3.maxStacks) {
                b.relayStacks++;
                if (b.fused && b.fuseAdded < SYS.CFG.K3.fuseMaxAdd) {
                  const add = Math.min(SYS.CFG.K3.fuseAdd, SYS.CFG.K3.fuseMaxAdd - b.fuseAdded);
                  b.fuseTimer += add; b.fuseMax = Math.max(b.fuseMax, b.fuseTimer); b.fuseAdded += add;
                }
                addPopup(b.x, b.y - 32, `接力×${b.relayStacks}!`, '#ffcb2b', 16);
              } else if (b.lastKicker !== p.id) {
                b.relayStacks = 0;
              }
              if (b.lastKicker !== p.id) {
                b.lastKicker = p.id; b.relayExp = battleTime + SYS.CFG.K3.window;
              }
            }
          }
        }
      } else {
        const len = Math.hypot(ix, iy);
        if (len > 0) { ix /= len; iy /= len; p.bob += dt * 13; }
        p.x += (ix * p.speed + p.vx) * dt;
        p.y += (iy * p.speed + p.vy) * dt;
        p.vx *= 0.85; p.vy *= 0.85;
      }

      p.x = clamp(p.x, PAD + p.r, W - PAD - p.r);
      p.y = clamp(p.y, PAD + p.r, H - PAD - p.r);
      for (const r of arena.pillars) resolveCircleRect(p, p.r, r);
      for (const wall of walls) {
        if (resolveCircleRect(p, p.r, wall) && hasMod('live_wire') && wall.charged > 0 && p.invuln <= 0) {
          const ang = Math.atan2(p.y - (wall.y + wall.h / 2), p.x - (wall.x + wall.w / 2));
          p.vx += Math.cos(ang) * 280; p.vy += Math.sin(ang) * 280;
          damagePlayer(p, 5, true);
        }
      }

      if (firing && p.fireCd <= 0) {
        fireWeapon(p, p.slots[p.activeSlot], p.angle);
      }
    }
  }

  function updateWalls(dt) {
    // E2 / K5 Dual-wall pinch check (must separate & pass 0.6s CD before re-triggering)
    for (let i = 0; i < walls.length; i++) {
      for (let j = i + 1; j < walls.length; j++) {
        const a = walls[i], b = walls[j];
        const pk = a.wid < b.wid ? `${a.wid}-${b.wid}` : `${b.wid}-${a.wid}`;
        const ax = a.x + a.w / 2, ay = a.y + a.h / 2;
        const bx = b.x + b.w / 2, by = b.y + b.h / 2;
        const ox = Math.abs(ax - bx) - (a.w + b.w) / 2;
        const oy = Math.abs(ay - by) - (a.h + b.h) / 2;
        if (ox >= 18 || oy >= 18) {
          pinchLocked.delete(pk);
          continue;
        }
        if (pinchLocked.has(pk) || (pinchPairCd[pk] || 0) > battleTime) continue;
        // Contact normal pointing from a to b
        let nx = 0, ny = 0;
        if (ox > oy) nx = bx >= ax ? 1 : -1;
        else ny = by >= ay ? 1 : -1;
        const va = a.vx * nx + a.vy * ny;
        const vb = -(b.vx * nx + b.vy * ny);
        if (va >= SYS.CFG.E2.minEachV * V && vb >= SYS.CFG.E2.minEachV * V && (va + vb) >= SYS.CFG.E2.minCloseV * V) {
          pinchPairCd[pk] = battleTime + SYS.CFG.E2.cd;
          pinchLocked.add(pk);
          const coop = !a.lastPushEnemy && !b.lastPushEnemy && a.lastPusher && b.lastPusher && a.lastPusher !== b.lastPusher &&
                       (battleTime - a.lastPushAt <= SYS.CFG.K5.window) && (battleTime - b.lastPushAt <= SYS.CFG.K5.window);
          const midX = (ax + bx) / 2, midY = (ay + by) / 2;
          const H = getWaveH();
          const rad = (coop ? SYS.CFG.K5.radiusU : SYS.CFG.E2.waveRadiusU) * U;
          const wDmg = (coop ? SYS.CFG.K5.dmgH : SYS.CFG.E2.waveDmgH) * H;
          const brutePct = coop ? SYS.CFG.K5.brutePct : SYS.CFG.E2.brutePct;
          const knock = (coop ? SYS.CFG.K5.knockU : SYS.CFG.E2.waveKnockU) * 260;
          addRing(midX, midY, rad, coop ? '#ffcb2b' : '#ff991a', 0.25);
          addPopup(midX, midY - 26, coop ? '双人夹击！' : '双墙合拢！', '#ffcb2b', 18);
          playSfx('crush');
          addHitstop(0.04);
          addShake(11);
          for (const e of enemies) {
            if (e.dead || e.type === 'boss') continue;
            const inGap = Math.abs(e.x - midX) <= Math.max(a.w, b.w) * 0.65 && Math.abs(e.y - midY) <= Math.max(a.h, b.h) * 0.65;
            const d = dist(midX, midY, e.x, e.y);
            if (inGap) {
              if (e.type === 'brute') damageEnemy(e, e.maxHp * brutePct, 0, null, 0, { src: coop ? 'K5' : 'E2', isExtra: true });
              else {
                damageEnemy(e, Math.max(e.hp + 10, wDmg), 0, null, 0, { src: coop ? 'K5' : 'E2', isExtra: true });
                if (e.dead && coop) { pinKillCount++; addHeat(8); }
              }
            } else if (d <= rad + e.r) {
              damageEnemy(e, wDmg, 0, Math.atan2(e.y - midY, e.x - midX), knock, { src: coop ? 'K5' : 'E2', isExtra: true });
            }
          }
          a.vx = 0; a.vy = 0; b.vx = 0; b.vy = 0;
        }
      }
    }

    for (const wall of walls) {
      if (wall.charged > 0) wall.charged -= dt;
      if (wall.storedFire > 0) wall.storedFire -= dt;
      if (wall.k2Cd > 0) wall.k2Cd -= dt;
      if (wall.k2T > 0) wall.k2T -= dt;
      if (wall.flash > 0) wall.flash -= dt;
      const spd = Math.hypot(wall.vx, wall.vy);
      if (spd > 15) {
        wall.stillT = 0;
        wall.x += wall.vx * dt; wall.y += wall.vy * dt;
        wall.vx *= 0.94; wall.vy *= 0.94;
        if (spd > 160) decalSkid(wall.x + wall.w / 2, wall.y + wall.h / 2, wall.w * 0.85, wall.h * 0.85);
        // K2 side arc strip during EM boost
        if (wall.k2T > 0) {
          const pad = SYS.CFG.K2.widthU * U;
          for (const e of enemies) {
            if (e.dead || wall.k2Hits.has(e)) continue;
            if (e.x > wall.x - pad && e.x < wall.x + wall.w + pad && e.y > wall.y - pad && e.y < wall.y + wall.h + pad) {
              wall.k2Hits.add(e);
              damageEnemy(e, getWaveH() * SYS.CFG.K2.dmgH, 0, null, 0, { src: 'K2', isExtra: true });
              if (e.type !== 'boss') stunEnemy(e, SYS.CFG.K2.stun);
            }
          }
        }
        let hitSolid = false;
        if (wall.x < PAD + 4) { wall.x = PAD + 4; wall.vx *= -0.25; hitSolid = true; }
        if (wall.x + wall.w > W - PAD - 4) { wall.x = W - PAD - 4 - wall.w; wall.vx *= -0.25; hitSolid = true; }
        if (wall.y < PAD + 4) { wall.y = PAD + 4; wall.vy *= -0.25; hitSolid = true; }
        if (wall.y + wall.h > H - PAD - 4) { wall.y = H - PAD - 4 - wall.h; wall.vy *= -0.25; hitSolid = true; }
        for (const r of arena.pillars) {
          if (rectOverlap(wall, r)) {
            const ox = (wall.x + wall.w / 2) - (r.x + r.w / 2);
            const oy = (wall.y + wall.h / 2) - (r.y + r.h / 2);
            if (Math.abs(ox) / (r.w + wall.w) > Math.abs(oy) / (r.h + wall.h)) {
              wall.x = ox > 0 ? r.x + r.w : r.x - wall.w; wall.vx *= -0.25;
            } else {
              wall.y = oy > 0 ? r.y + r.h : r.y - wall.h; wall.vy *= -0.25;
            }
            hitSolid = true;
          }
        }
        if (hitSolid && spd > 220) {
          addShake(6); playSfx('crush');
          spawnParticles(wall.x + wall.w / 2, wall.y + wall.h / 2, '#d9d3c3', 10, 200, 4, 0.3);
          if (wall.charged > 0 && hasMod('live_wire')) {
            for (const e of enemies) {
              if (!e.dead && dist(wall.x + wall.w / 2, wall.y + wall.h / 2, e.x, e.y) <= 165) {
                pushArc(wall.x + wall.w / 2, wall.y + wall.h / 2, e.x, e.y, '#00c8ff', 0.18);
                damageEnemy(e, 95, 0, null, 0, { src: 'wall' }); stunEnemy(e, 0.7);
              }
            }
          }
        }
        for (const e of enemies) {
          if (e.dead) continue;
          const prevX = e.x, prevY = e.y;
          if (resolveCircleRect(e, e.r, wall) && spd > 140) {
            // B2 Boss armor break on player-pushed wall >= 1.2V!
            if (e.type === 'boss' && !wall.lastPushEnemy && spd >= SYS.CFG.boss.B2.wallPushMinV * V && !wall.pushHitSet.has(e)) {
              wall.pushHitSet.add(e);
              breakOneBossPlate(e, wall.x + wall.w / 2, wall.y + wall.h / 2);
              continue;
            }
            if (!wall.hitCooldown.has(e) || battleTime - wall.hitCooldown.get(e) > 0.25) {
              wall.hitCooldown.set(e, battleTime);
              const pinned = e.type !== 'boss' && (e.x <= PAD + e.r + 6 || e.x >= W - PAD - e.r - 6 ||
                             e.y <= PAD + e.r + 6 || e.y >= H - PAD - e.r - 6 ||
                             arena.pillars.some((pr) => e.x > pr.x - e.r - 4 && e.x < pr.x + pr.w + e.r + 4 && e.y > pr.y - e.r - 4 && e.y < pr.y + pr.h + e.r + 4));
              let ramDmg = (pinned ? 220 : 75) + (wall.charged > 0 ? 40 : 0);
              if (activeMut === 'M4' && !wall.lastPushEnemy && !pinned && e.type !== 'boss') {
                // Double direct player wall ram damage (75 * 2), do not double charged shock bonus
                ramDmg = 75 * SYS.CFG.M4.ramMult + (wall.charged > 0 ? 40 : 0);
              }
              damageEnemy(e, ramDmg, 0, Math.atan2(wall.vy, wall.vx), 440, { src: 'wall', isExtra: activeMut === 'M4' && !pinned });
              if (pinned && e.dead) {
                pinKillCount++; addHeat(8); addHitstop(0.035);
                addPopup(prevX, prevY - 22, '夹击秒杀!', '#ffcb2b', 17);
                if (hasMod('ram_wall')) {
                  addRing(prevX, prevY, 95, '#ffcb2b', 0.2);
                  for (const oe of enemies) if (!oe.dead && dist(prevX, prevY, oe.x, oe.y) <= 95) damageEnemy(oe, 55, 0, null, 0, { src: 'wall' });
                }
              }
              playSfx('crush');
            }
          }
        }
      } else {
        wall.vx = 0; wall.vy = 0;
        wall.stillT += dt;
      }

      if (wall.charged > 0 && Math.random() < 0.14) {
        for (const e of enemies) {
          if (!e.dead && dist(wall.x + wall.w / 2, wall.y + wall.h / 2, e.x, e.y) <= 68) {
            pushArc(wall.x + wall.w / 2, wall.y + wall.h / 2, e.x, e.y, '#00c8ff', 0.1);
            damageEnemy(e, 10, 0, null, 0, { src: 'wall' }); if (e.type !== 'boss') stunEnemy(e, 0.2); break;
          }
        }
      }
    }
    walls = walls.filter((w) => w.hp > 0);
  }

  function updateBarrels(dt) {
    for (const b of barrels) {
      if (b.dead) continue;
      // B3 Boss thrown barrel flight
      if (b.bossThrown) {
        b.bossThrowT -= dt;
        const p = 1 - clamp(b.bossThrowT / SYS.CFG.boss.B3.flight, 0, 1);
        b.x = b.bossThrowSx + (b.bossThrowTx - b.bossThrowSx) * p;
        b.y = b.bossThrowSy + (b.bossThrowTy - b.bossThrowSy) * p;
        if (b.bossThrowT <= 0) {
          b.bossThrown = false;
          igniteBarrel(b, hasMod('long_fuse') ? 0.95 : 0.45, true);
          addPopup(b.x, b.y - 24, '落地！Space踢回', '#e05800', 14);
        }
        continue;
      }
      if (b.attachedWall && walls.includes(b.attachedWall)) {
        b.x = b.attachedWall.x + b.attachedWall.w / 2 + b.offsetX;
        b.y = b.attachedWall.y + b.attachedWall.h / 2 + b.offsetY;
      } else {
        b.attachedWall = null;
        const spd = Math.hypot(b.vx, b.vy);
        if (spd > 8) {
          b.x += b.vx * dt; b.y += b.vy * dt; b.vx *= 0.945; b.vy *= 0.945;
          if (b.x < PAD + b.r) { b.x = PAD + b.r; b.vx *= -0.45; }
          if (b.x > W - PAD - b.r) { b.x = W - PAD - b.r; b.vx *= -0.45; }
          if (b.y < PAD + b.r) { b.y = PAD + b.r; b.vy *= -0.45; }
          if (b.y > H - PAD - b.r) { b.y = H - PAD - b.r; b.vy *= -0.45; }
          for (const r of arena.pillars) {
            if (resolveCircleRect(b, b.r, r)) {
              if (b.fused && spd > 240) explodeBarrel(b, true);
              else { b.vx *= -0.4; b.vy *= -0.4; }
            }
          }
          if (spd > 200) {
            for (const e of enemies) {
              if (!e.dead && dist(b.x, b.y, e.x, e.y) <= b.r + e.r + 3) {
                if (b.fused && (e.type === 'devil' || e.type === 'boss' || spd > 420)) { explodeBarrel(b, true); break; }
                else damageEnemy(e, 24, 0, Math.atan2(b.vy, b.vx), 260);
              }
            }
          }
        }
      }

      // E3 oil puddle leak (normal barrel contacting puddle continuously for 0.4s)
      if (!b.oilLeaked && arena.puddles.length > 0 && !b.fused) {
        const inPuddle = arena.puddles.some((pz) => b.x > pz.x && b.x < pz.x + pz.w && b.y > pz.y && b.y < pz.y + pz.h);
        if (inPuddle) {
          b.oilContact += dt;
          if (b.oilContact >= SYS.CFG.E3.contactDur) {
            b.oilLeaked = true;
            oilState.dur = Math.max(oilState.dur, SYS.CFG.E3.oilDur);
            addPopup(b.x, b.y - 20, '水洼漏油！', '#3a342e', 13);
          }
        } else b.oilContact = 0;
      }

      // E1 特斯拉桶: 6 rounds every 0.4s (0.12H to 3 nearest distinct enemies in 3U), then explode
      if (b.tesla && !b.fused && !b.dead) {
        b.teslaTick -= dt;
        while (b.teslaTick <= 0 && b.teslaRounds < SYS.CFG.E1.rounds) {
          b.teslaTick += SYS.CFG.E1.interval;
          b.teslaRounds++;
          const H = getWaveH();
          const near = enemies
            .filter((e) => !e.dead && dist(b.x, b.y, e.x, e.y) <= SYS.CFG.E1.radiusU * U && SYS.hasLOS(b.x, b.y, e.x, e.y, arena.pillars))
            .sort((a, c) => dist(b.x, b.y, a.x, a.y) - dist(b.x, b.y, c.x, c.y))
            .slice(0, SYS.CFG.E1.targets);
          for (const e of near) {
            pushArc(b.x, b.y, e.x, e.y, '#00c8ff', 0.14);
            damageEnemy(e, H * SYS.CFG.E1.dmgH, 0, null, 0, { src: 'E1', isExtra: true });
          }
          playSfx('zap');
        }
        if (b.teslaRounds >= SYS.CFG.E1.rounds) {
          b.tesla = false;
          explodeBarrel(b, true);
          continue;
        }
      }

      if (b.fused && !b.dead) {
        b.fuseTimer -= dt; b.tickTimer -= dt;
        // Exact 0.18s magnet pull window, blocked by solid pillars!
        if (hasMod('chain_magnet') && b.fuseTimer <= 0.18) {
          for (const e of enemies) {
            if (e.dead || e.type === 'boss') continue;
            const d = dist(b.x, b.y, e.x, e.y);
            if (d <= 190 && d > 12 && SYS.hasLOS(b.x, b.y, e.x, e.y, arena.pillars)) {
              e.x += ((b.x - e.x) / d) * 280 * dt;
              e.y += ((b.y - e.y) / d) * 280 * dt;
            }
          }
        }
        if (b.tickTimer <= 0) {
          const urgency = 1 - clamp(b.fuseTimer / b.fuseMax, 0, 1);
          playSfx('fuseTick', urgency);
          b.tickTimer = Math.max(0.065, 0.16 - urgency * 0.1);
        }
        if (b.fuseTimer <= 0) explodeBarrel(b, true);
      }
    }
    barrels = barrels.filter((b) => !b.dead);
  }

  function updateMiniMines(dt) {
    for (const m of miniMines) {
      m.x += m.vx * dt; m.y += m.vy * dt; m.vx *= 0.92; m.vy *= 0.92; m.timer -= dt;
      if (m.timer <= 0) {
        m.dead = true;
        spawnParticles(m.x, m.y, '#ff7b1a', 12, 220, 4, 0.35);
        playSfx('explode', 2);
        for (const e of enemies) if (!e.dead && dist(m.x, m.y, e.x, e.y) <= 78 + e.r) damageEnemy(e, 85, m.chainGroup, Math.atan2(e.y - m.y, e.x - m.x), 240);
        addRing(m.x, m.y, 78, '#ff991a', 0.18);
      }
    }
    miniMines = miniMines.filter((m) => !m.dead);
  }

  function reflectBulletIfW5(bt, nx, ny) {
    if (!bt.canReflect || bt.reflected) return false;
    bt.reflected = true;
    const dot = bt.vx * nx + bt.vy * ny;
    bt.vx -= 2 * dot * nx;
    bt.vy -= 2 * dot * ny;
    bt.dmg *= SYS.CFG.W5.dmgKeep;
    const spd = Math.hypot(bt.vx, bt.vy) || 1;
    bt.life = Math.min(bt.life, (SYS.CFG.W5.remRangeU * U) / spd);
    bt.hitSet = new Set();
    return true;
  }

  function updateBullets(dt) {
    const w7Pending = new Map(); // triggerId -> {owner, set}
    for (const bt of bullets) {
      bt.life -= dt; bt.x += bt.vx * dt; bt.y += bt.vy * dt;
      // Arena bounce for W5
      if (bt.x < PAD || bt.x > W - PAD || bt.y < PAD || bt.y > H - PAD) {
        const nx = bt.x < PAD ? 1 : bt.x > W - PAD ? -1 : 0;
        const ny = bt.y < PAD ? 1 : bt.y > H - PAD ? -1 : 0;
        bt.x = clamp(bt.x, PAD + 2, W - PAD - 2); bt.y = clamp(bt.y, PAD + 2, H - PAD - 2);
        if (!reflectBulletIfW5(bt, nx, ny)) bt.dead = true;
        continue;
      }
      let hitPillar = false;
      for (const r of arena.pillars) {
        if (bt.x > r.x && bt.x < r.x + r.w && bt.y > r.y && bt.y < r.y + r.h) {
          const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
          const dx = (bt.x - cx) / r.w, dy = (bt.y - cy) / r.h;
          const nx = Math.abs(dx) > Math.abs(dy) ? Math.sign(dx) : 0;
          const ny = nx === 0 ? Math.sign(dy) : 0;
          if (reflectBulletIfW5(bt, nx, ny)) {
            if (nx < 0) bt.x = r.x - 1;
            else if (nx > 0) bt.x = r.x + r.w + 1;
            else if (ny < 0) bt.y = r.y - 1;
            else bt.y = r.y + r.h + 1;
          } else bt.dead = true;
          hitPillar = true; break;
        }
      }
      if (bt.dead || hitPillar) continue;
      let hitWall = false;
      for (const wall of walls) {
        if (bt.x > wall.x && bt.x < wall.x + wall.w && bt.y > wall.y && bt.y < wall.y + wall.h) {
          wall.flash = 0.08;
          const cx = wall.x + wall.w / 2, cy = wall.y + wall.h / 2;
          const dx = (bt.x - cx) / wall.w, dy = (bt.y - cy) / wall.h;
          const nx = Math.abs(dx) > Math.abs(dy) ? Math.sign(dx) : 0;
          const ny = nx === 0 ? Math.sign(dy) : 0;
          if (reflectBulletIfW5(bt, nx, ny)) {
            if (nx < 0) bt.x = wall.x - 1;
            else if (nx > 0) bt.x = wall.x + wall.w + 1;
            else if (ny < 0) bt.y = wall.y - 1;
            else bt.y = wall.y + wall.h + 1;
          } else bt.dead = true;
          hitWall = true; break;
        }
      }
      if (bt.dead || hitWall) continue;
      if (arena.junction && junctionCd <= 0 && !bt.noBarrel && dist(bt.x, bt.y, arena.junction.x, arena.junction.y) <= arena.junction.r + 4) {
        bt.dead = true; triggerJunction(); continue;
      }
      if (!bt.noBarrel) {
        for (const b of barrels) {
          if (!b.dead && !b.bossThrown && dist(bt.x, bt.y, b.x, b.y) <= b.r + 4) {
            bt.dead = true;
            if (bt.wpnId === 'shotgun' && bt.isDirect && !bt.reflected && b.fused && bt.barrelHitCount && bt.owner && dist(bt.owner.x, bt.owner.y, b.x, b.y) <= SYS.CFG.E6.maxDistU * U) {
              const cnt = (bt.barrelHitCount.get(b.bid) || 0) + 1;
              bt.barrelHitCount.set(b.bid, cnt);
              if (!b.kicked && cnt >= Math.ceil(D.WEAPONS.shotgun.pellets * SYS.CFG.E6.pelletPct)) explodeBarrel(b, true, { angle: bt.barrelAngle });
            } else {
              igniteBarrel(b, 0.09, false);
            }
            break;
          }
        }
      }
      if (bt.dead) continue;
      for (const e of enemies) {
        if (e.dead || bt.hitSet.has(e)) continue;
        if (dist(bt.x, bt.y, e.x, e.y) <= e.r + 4) {
          bt.hitSet.add(e);
          // Group hit cap for E4/E6/W1
          if (bt.groupHitMap) {
            const cnt = bt.groupHitMap.get(e.eid) || 0;
            if (cnt >= bt.maxGroupHits) { bt.dead = true; break; }
            bt.groupHitMap.set(e.eid, cnt + 1);
          }
          // W5 max 3 bounced pellet hits per enemy
          if (bt.reflected && bt.w5HitMap) {
            const cnt = bt.w5HitMap.get(e.eid) || 0;
            if (cnt >= SYS.CFG.W5.maxHitsPerEnemy) { bt.dead = true; break; }
            bt.w5HitMap.set(e.eid, cnt + 1);
          }
          let dmg = bt.dmg;
          if (bt.w3Bonus) {
            dmg += bt.w3HitIdx === 0 ? BASE_P * 2 : BASE_P;
            bt.w3HitIdx++;
          }
          damageEnemy(e, dmg, 0, Math.atan2(bt.vy, bt.vx), bt.knock, {
            src: bt.src || bt.wpnId || 'bullet',
            isDirect: !!bt.isDirect,
            isExtra: !!bt.isExtra || !!bt.reflected,
            directPlayer: bt.isDirect ? bt.owner : null,
            baseDmg: bt.baseDmg || bt.dmg,
            srcX: bt.owner ? bt.owner.x : bt.x,
            srcY: bt.owner ? bt.owner.y : bt.y,
          });

          // Direct hit fusion triggers
          if (bt.isDirect && bt.owner) {
            const fs = getFS(bt.owner.id);
            const fusion = getPlayerFusion(bt.owner);
            if (fusion) {
              if (fusion.id === 'W1' && bt.wpnId === 'pistol' && fs.w1Stacks > 0 && fs.w1Cd <= 0 && dist(bt.owner.x, bt.owner.y, e.x, e.y) <= SYS.CFG.W1.triggerMaxU * U) {
                fs.w1Stacks--; fs.w1Cd = SYS.CFG.W1.cd;
                const H = getWaveH();
                const hitMap = new Map();
                const ang = Math.atan2(bt.vy, bt.vx);
                for (let k = 0; k < SYS.CFG.W1.pellets; k++) {
                  const off = ((k / (SYS.CFG.W1.pellets - 1)) - 0.5) * (SYS.CFG.W1.arcDeg * Math.PI / 180);
                  bullets.push({
                    x: bt.x, y: bt.y, vx: Math.cos(ang + off) * 700, vy: Math.sin(ang + off) * 700,
                    dmg: H * SYS.CFG.W1.dmgH, knock: 120, color: '#ffcb2b',
                    pierce: 0, hitSet: new Set(), life: (SYS.CFG.W1.rangeU * U) / 700,
                    src: 'W1', isExtra: true, noBarrel: true, groupHitMap: hitMap, maxGroupHits: SYS.CFG.W1.maxHits,
                  });
                }
                addPopup(bt.x, bt.y - 22, '口袋霰弹！', '#ffcb2b', 14);
              }
              if (fusion.id === 'W2' && bt.wpnId === 'pistol') {
                fs.w2TargetId = e.eid; fs.w2Exp = battleTime + SYS.CFG.W2.markDur;
              }
              if (fusion.id === 'W3' && bt.wpnId === 'uzi') {
                if (fs.w3TargetId === e.eid && battleTime - fs.w3Last <= SYS.CFG.W3.gapMax) fs.w3Hits++;
                else { fs.w3TargetId = e.eid; fs.w3Hits = 1; }
                fs.w3Last = battleTime;
                if (fs.w3Hits >= SYS.CFG.W3.hitsReq) {
                  fs.w3Hits = 0; fs.w3ReadyExp = battleTime + SYS.CFG.W3.window;
                  addPopup(bt.owner.x, bt.owner.y - 26, '快拔就绪！', '#ffcb2b', 13);
                }
              }
              if (fusion.id === 'W4' && bt.wpnId === 'pistol' && fs.w4Cd <= 0) {
                const idx = fs.w4Marks.findIndex((m) => m.eid === e.eid && m.exp > battleTime);
                if (idx >= 0) {
                  fs.w4Marks.splice(idx, 1); fs.w4Cd = SYS.CFG.W4.cd;
                  const H = getWaveH();
                  const near = enemies
                    .filter((oe) => !oe.dead && oe !== e && dist(e.x, e.y, oe.x, oe.y) <= SYS.CFG.W4.radiusU * U && SYS.hasLOS(e.x, e.y, oe.x, oe.y, arena.pillars))
                    .sort((a, c) => dist(e.x, e.y, a.x, a.y) - dist(e.x, e.y, c.x, c.y))
                    .slice(0, SYS.CFG.W4.chains);
                  for (const oe of near) {
                    pushArc(e.x, e.y, oe.x, oe.y, '#00c8ff', 0.16);
                    damageEnemy(oe, H * SYS.CFG.W4.dmgH, 0, null, 0, { src: 'W4', isExtra: true });
                    if (oe.type !== 'boss') stunEnemy(oe, SYS.CFG.W4.stun);
                  }
                  addPopup(e.x, e.y - 24, '断路器！', '#00c8ff', 14);
                }
              }
              if (fusion.id === 'W6' && bt.wpnId === 'uzi') {
                fs.w6Hits++;
                if (fs.w6Hits >= SYS.CFG.W6.hitsReq) {
                  fs.w6Hits = 0;
                  if (fs.w6Stacks < SYS.CFG.W6.maxStack) fs.w6Stacks++;
                }
              }
              if (fusion.id === 'W7' && bt.w7Set) {
                bt.w7Set.add(e);
                w7Pending.set(bt.triggerId, { owner: bt.owner, set: bt.w7Set });
              }
              if (fusion.id === 'W10' && bt.wpnId === 'uzi') {
                const rec = fs.w10Map[e.eid] || { n: 0, last: battleTime, cd: 0 };
                rec.n++; rec.last = battleTime;
                fs.w10Map[e.eid] = rec;
                if (rec.n >= SYS.CFG.W10.maxStacks && battleTime >= rec.cd) {
                  rec.n = 0; rec.cd = battleTime + SYS.CFG.W10.cd;
                  const H = getWaveH();
                  damageEnemy(e, H * SYS.CFG.W10.dmgH, 0, null, 0, { src: 'W10', isExtra: true });
                  const near = enemies
                    .filter((oe) => !oe.dead && oe !== e && dist(e.x, e.y, oe.x, oe.y) <= SYS.CFG.W10.radiusU * U && SYS.hasLOS(e.x, e.y, oe.x, oe.y, arena.pillars))
                    .sort((a, c) => dist(e.x, e.y, a.x, a.y) - dist(e.x, e.y, c.x, c.y))
                    .slice(0, SYS.CFG.W10.extraTargets);
                  for (const oe of near) {
                    pushArc(e.x, e.y, oe.x, oe.y, '#00c8ff', 0.16);
                    damageEnemy(oe, H * SYS.CFG.W10.dmgH, 0, null, 0, { src: 'W10', isExtra: true });
                  }
                  addPopup(e.x, e.y - 24, '满层静电！', '#00c8ff', 15);
                }
              }
            }
          }

          if (bt.pierce > 0) bt.pierce--; else { bt.dead = true; break; }
        }
      }
    }
    // W7 雷暴 post-pass
    for (const [, info] of w7Pending) {
      const fs = getFS(info.owner.id);
      const list = [...info.set].filter((e) => !e.dead);
      if (list.length >= SYS.CFG.W7.minEnemies && fs.w7Cd <= 0) {
        fs.w7Cd = SYS.CFG.W7.cd;
        list.sort((a, b) => dist(info.owner.x, info.owner.y, a.x, a.y) - dist(info.owner.x, info.owner.y, b.x, b.y));
        const chain = [list[0]];
        const used = new Set([list[0]]);
        while (chain.length < SYS.CFG.W7.maxChain) {
          const last = chain[chain.length - 1];
          let next = null, bd = SYS.CFG.W7.hopU * U;
          for (const cand of list) {
            if (used.has(cand)) continue;
            const d = dist(last.x, last.y, cand.x, cand.y);
            if (d <= bd && SYS.hasLOS(last.x, last.y, cand.x, cand.y, arena.pillars)) { bd = d; next = cand; }
          }
          if (!next) break;
          used.add(next); chain.push(next);
        }
        const H = getWaveH();
        for (let k = 0; k < chain.length; k++) {
          if (k > 0) pushArc(chain[k - 1].x, chain[k - 1].y, chain[k].x, chain[k].y, '#00c8ff', 0.16);
          damageEnemy(chain[k], H * SYS.CFG.W7.dmgH, 0, null, 0, { src: 'W7', isExtra: true });
          if (chain[k].type !== 'boss') stunEnemy(chain[k], SYS.CFG.W7.stun);
        }
        if (chain.length >= 2) addPopup(chain[0].x, chain[0].y - 24, '雷暴串联！', '#00c8ff', 14);
      }
    }
    // W3 miss resets consecutive hit counter when an Uzi bullet expires or dies with zero enemy hits
    for (const bt of bullets) {
      if ((bt.dead || bt.life <= 0) && bt.wpnId === 'uzi' && bt.isDirect && bt.owner && bt.hitSet.size === 0) {
        const fs = getFS(bt.owner.id);
        const fusion = getPlayerFusion(bt.owner);
        if (fusion && fusion.id === 'W3') { fs.w3Hits = 0; fs.w3TargetId = 0; }
      }
    }
    bullets = bullets.filter((bt) => !bt.dead && bt.life > 0);
  }

  function updateFireballs(dt) {
    for (const fb of fireballs) {
      fb.life -= dt; fb.x += fb.vx * dt; fb.y += fb.vy * dt;
      // E3 fireball ignites oil puddle
      if (oilState.dur > 0 && oilState.burn <= 0 && !fb.isSideReturn) {
        for (const pz of arena.puddles) {
          if (fb.x > pz.x && fb.x < pz.x + pz.w && fb.y > pz.y && fb.y < pz.y + pz.h) {
            oilState.burn = SYS.CFG.E3.burnDur; oilState.tick = 0;
            showToast('浮油引燃！', 1.2);
          }
        }
      }
      // M3 弹火: devil 2nd fireball bounces once off first indestructible wall
      if (fb.x < PAD || fb.x > W - PAD || fb.y < PAD || fb.y > H - PAD) {
        if (fb.canBounce && !fb.bounced) {
          fb.bounced = true;
          if (fb.x < PAD || fb.x > W - PAD) fb.vx *= -SYS.CFG.M3.speedKeep;
          if (fb.y < PAD || fb.y > H - PAD) fb.vy *= -SYS.CFG.M3.speedKeep;
          fb.x = clamp(fb.x, PAD + 3, W - PAD - 3); fb.y = clamp(fb.y, PAD + 3, H - PAD - 3);
          fb.life = Math.min(fb.life, SYS.CFG.M3.maxLife);
        } else fb.dead = true;
        continue;
      }
      let hitPillar = false;
      for (const r of arena.pillars) {
        if (fb.x > r.x && fb.x < r.x + r.w && fb.y > r.y && fb.y < r.y + r.h) {
          if (fb.canBounce && !fb.bounced) {
            fb.bounced = true;
            const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
            const rx = (fb.x - cx) / r.w, ry = (fb.y - cy) / r.h;
            if (Math.abs(rx) > Math.abs(ry)) {
              fb.vx *= -SYS.CFG.M3.speedKeep;
              fb.x = rx > 0 ? r.x + r.w + 2 : r.x - 2;
            } else {
              fb.vy *= -SYS.CFG.M3.speedKeep;
              fb.y = ry > 0 ? r.y + r.h + 2 : r.y - 2;
            }
            fb.life = Math.min(fb.life, SYS.CFG.M3.maxLife);
          } else fb.dead = true;
          hitPillar = true; break;
        }
      }
      if (fb.dead || hitPillar) continue;
      for (const wall of walls) {
        if (fb.x > wall.x && fb.x < wall.x + wall.w && fb.y > wall.y && fb.y < wall.y + wall.h) {
          fb.dead = true;
          // E4 蓄火铁皮: charged wall stores 1 normal devil fireball for 4s
          if (!fb.friendly && !fb.isBossBall && wall.charged > 0 && wall.storedFire <= 0) {
            wall.storedFire = SYS.CFG.E4.dur;
            addPopup(wall.x + wall.w / 2, wall.y - 14, '蓄火！推墙喷射', '#ff6a00', 13);
          } else {
            wall.hp -= 28; wall.flash = 0.15;
          }
          break;
        }
      }
      if (fb.dead) continue;
      if (!fb.isSideReturn) {
        for (const b of barrels) {
          if (!b.dead && !b.bossThrown && dist(fb.x, fb.y, b.x, b.y) <= b.r + fb.r) {
            fb.dead = true;
            if (fb.friendly) igniteBarrel(b, 0.08, false, 0, 0, true);
            else {
              igniteBarrel(b, hasMod('long_fuse') ? 0.95 : 0.45, true);
              addPopup(b.x, b.y - 24, '火球点桶！Space踢回', '#e05800', 13);
            }
            break;
          }
        }
      }
      if (fb.dead) continue;
      if (fb.friendly) {
        for (const e of enemies) {
          if (!e.dead && dist(fb.x, fb.y, e.x, e.y) <= e.r + fb.r + 4) {
            if (fb.isSideReturn && fb.sideHitSet.has(e.eid)) continue;
            if (fb.isSideReturn) fb.sideHitSet.add(e.eid);
            fb.dead = true;
            // B2 Boss PARRY main fireball breaks 1 armor plate!
            if (fb.isParriedMain && e.type === 'boss') breakOneBossPlate(e, fb.x, fb.y);
            const dmg = fb.isSideReturn ? fb.dmg : (e.type === 'boss' || e.type === 'devil' ? 210 : 120);
            damageEnemy(e, dmg, 0, Math.atan2(fb.vy, fb.vx), 360, { src: fb.isSideReturn ? 'M3' : 'parry', isExtra: !!fb.isSideReturn });
            spawnParticles(fb.x, fb.y, '#00c8ff', 12, 220, 5, 0.3);
            addShake(6);
            break;
          }
        }
      } else {
        for (const p of players) {
          if (!p.dead && dist(fb.x, fb.y, p.x, p.y) <= p.r + fb.r - 2) {
            fb.dead = true;
            // Boss volley dedup 0.35s
            if (fb.isBossBall) {
              if (battleTime - (bossHitVolley[p.id] ?? -99) < SYS.CFG.boss.volleyDedup) break;
              bossHitVolley[p.id] = battleTime;
            }
            damagePlayer(p, fb.dmg);
            break;
          }
        }
      }
    }
    fireballs = fireballs.filter((fb) => !fb.dead && fb.life > 0);
  }

  function updateFireZones(dt) {
    for (const fz of fireZones) {
      fz.life -= dt; fz.tick -= dt;
      // E3: fire line touching oil puddle ignites it once (no extend on re-ignite)
      if (oilState.dur > 0 && oilState.burn <= 0) {
        for (const pz of arena.puddles) {
          if (fz.x > pz.x - fz.r && fz.x < pz.x + pz.w + fz.r && fz.y > pz.y - fz.r && fz.y < pz.y + pz.h + fz.r) {
            oilState.burn = SYS.CFG.E3.burnDur; oilState.tick = 0;
            showToast('浮油引燃！', 1.2);
          }
        }
      }
      if (fz.tick <= 0) {
        fz.tick = 0.25;
        for (const e of enemies) if (!e.dead && dist(fz.x, fz.y, e.x, e.y) <= fz.r + e.r) damageEnemy(e, 18);
      }
    }
    fireZones = fireZones.filter((f) => f.life > 0);
  }

  function updatePickups(dt) {
    for (const pk of pickups) {
      pk.life -= dt;
      for (const p of players) {
        if (!p.dead && dist(p.x, p.y, pk.x, pk.y) <= 28) {
          pk.dead = true;
          p.hp = Math.min(p.maxHp, p.hp + 18);
          p.shield = Math.min(p.maxShield, p.shield + 12);
          addPopup(p.x, p.y - 22, '+18 HP', '#2c8f47', 15);
          playSfx('pick');
        }
      }
    }
    pickups = pickups.filter((pk) => !pk.dead && pk.life > 0);
  }

  function updateEnemies(dt) {
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.dead) continue;
      e.hitFlash = Math.max(0, e.hitFlash - dt);
      e.atkCd = Math.max(0, e.atkCd - dt);
      e.bob = (e.bob || 0) + dt * (e.type === 'runner' ? 14 : 7.5);

      if (puddleCharge > 0 && e.type !== 'boss') {
        for (const pz of arena.puddles) {
          if (e.x > pz.x && e.x < pz.x + pz.w && e.y > pz.y && e.y < pz.y + pz.h && Math.random() < 0.08) {
            damageEnemy(e, 14); e.stun = Math.max(e.stun, 0.35);
            pushArc(e.x - 10, e.y - 10, e.x + 10, e.y + 10, '#00c8ff', 0.08);
          }
        }
      }

      let target = null, bestD = 9999;
      for (const p of players) {
        if (p.dead) continue;
        const d = dist(e.x, e.y, p.x, p.y);
        if (d < bestD) { bestD = d; target = p; }
      }
      if (!target) continue;

      // M2 zombie rush / M4 brute wall push / S4 full 3-phase Butcher Devil Boss!
      if (e.type === 'boss') {
        e.bossStunImmune = Math.max(0, (e.bossStunImmune || 0) - dt);
        const wasStun = e.stun > 0;
        if (wasStun) {
          e.stun -= dt;
          if (e.stun <= 0) e.bossStunImmune = SYS.CFG.boss.stunImmuneAfter;
        } else {
          // B4 fair puddle continuous 1s tick (max 2x/fight)
          if (puddleCharge > 0 && arena.puddles.some((pz) => e.x > pz.x && e.x < pz.x + pz.w && e.y > pz.y && e.y < pz.y + pz.h)) {
            bossPuddleSec += dt;
            if (bossPuddleSec >= SYS.CFG.boss.B4.puddleSec && e.bossPuddleHits < SYS.CFG.boss.B4.puddleMax) {
              bossPuddleSec = 0; e.bossPuddleHits++;
              damageEnemy(e, e.maxHp * SYS.CFG.boss.B4.puddleDmgM, 0, null, 0, { src: 'boss_special', bypassCap: true });
              stunEnemy(e, SYS.CFG.boss.B4.puddleStun);
              addPopup(e.x, e.y - 46, '电击僵直！', '#00c8ff', 17);
            }
          } else bossPuddleSec = 0;

          const ang = Math.atan2(target.y - e.y, target.x - e.x);
          e.bossTimer -= dt;
          const ph = e.bossPhase;
          if (e.bossAction === 'transition') {
            if (e.bossTimer <= 0) { e.bossAction = 'chase'; e.bossTimer = ph === 2 ? SYS.CFG.boss.B2.chase : ph === 3 ? 0.4 : SYS.CFG.boss.B1.chase; }
          } else if (e.bossAction === 'chase') {
            e.bossAngle = ang;
            e.x += Math.cos(ang) * e.speed * dt;
            e.y += Math.sin(ang) * e.speed * dt;
            if (e.bossTimer <= 0) {
              if (ph === 1) { e.bossAction = 'cwarn'; e.bossTimer = SYS.CFG.boss.B1.warn; e.bossChargeAng = ang; e.bossChargeHit = new Set(); }
              else if (ph === 2) { e.bossAction = 'fbwarn'; e.bossTimer = SYS.CFG.boss.B2.fbWarn; e.bossChargeAng = ang; }
              else {
                // Phase 3 grabs nearest idle barrel within 8U!
                const b = barrels.filter((x) => !x.dead && !x.fused && !x.attachedWall && !x.tesla && !x.overcharged && !x.bossThrown && dist(e.x, e.y, x.x, x.y) <= SYS.CFG.boss.B3.grabU * U)
                  .sort((a, c) => dist(e.x, e.y, a.x, a.y) - dist(e.x, e.y, c.x, c.y))[0];
                if (b) { e.bossGrabBarrel = b; e.bossAction = 'grablock'; e.bossTimer = SYS.CFG.boss.B3.lock; e.bossThrowTx = target.x; e.bossThrowTy = target.y; addPopup(b.x, b.y - 24, 'Boss锁桶！', '#ff3b3b', 15); }
                else { e.bossAction = 'fbwarn3'; e.bossTimer = 0.55; e.bossChargeAng = ang; }
              }
            }
          } else if (e.bossAction === 'grablock') {
            if (!e.bossGrabBarrel || e.bossGrabBarrel.dead || e.bossGrabBarrel.kicked || e.bossGrabBarrel.fused) {
              e.bossGrabBarrel = null; e.bossAction = 'fbwarn3'; e.bossSingleBall = true; e.bossTimer = 0.4; e.bossChargeAng = ang;
            } else if (e.bossTimer <= 0) {
              const b = e.bossGrabBarrel; e.bossGrabBarrel = null;
              b.bossThrown = true; b.wasBossThrown = true; b.bossThrowT = SYS.CFG.boss.B3.flight;
              b.bossThrowSx = b.x; b.bossThrowSy = b.y;
              b.bossThrowTx = clamp(target.x, PAD + 30, W - PAD - 30);
              b.bossThrowTy = clamp(target.y, PAD + 30, H - PAD - 30);
              bossThrowIndicator = { x: b.bossThrowTx, y: b.bossThrowTy, t: SYS.CFG.boss.B3.flight, r: BASE_R * 0.72 };
              e.bossAction = 'cwarn'; e.bossTimer = SYS.CFG.boss.B3.w1; e.bossChargeAng = Math.atan2(target.y - e.y, target.x - e.x); e.bossChargeIdx = 0; e.bossChargeHit = new Set();
            }
          } else if (e.bossAction === 'cwarn') {
            e.bossAngle = e.bossChargeAng;
            if (e.bossTimer <= 0) {
              const spd = (ph === 3 ? SYS.CFG.boss.B3.speedV : SYS.CFG.boss.B1.speedV) * V;
              const maxD = (ph === 1 ? SYS.CFG.boss.B1.maxU : ph === 2 ? SYS.CFG.boss.B2.maxU : SYS.CFG.boss.B3.maxU) * U;
              e.bossAction = 'charge'; e.bossTimer = maxD / spd;
              e.chargeVx = Math.cos(e.bossChargeAng) * spd; e.chargeVy = Math.sin(e.bossChargeAng) * spd;
            }
          } else if (e.bossAction === 'charge') {
            const nx = e.x + e.chargeVx * dt, ny = e.y + e.chargeVy * dt;
            let hitSolid = nx < PAD + e.r || nx > W - PAD - e.r || ny < PAD + e.r || ny > H - PAD - e.r;
            const probe = { x: clamp(nx, PAD + e.r, W - PAD - e.r), y: clamp(ny, PAD + e.r, H - PAD - e.r) };
            for (const r of arena.pillars) if (resolveCircleRect(probe, e.r, r)) hitSolid = true;
            e.x = probe.x; e.y = probe.y;
            for (const w of walls) {
              if (resolveCircleRect(e, e.r, w)) { w.vx += e.chargeVx * 0.85; w.vy += e.chargeVy * 0.85; w.lastPushEnemy = true; }
            }
            for (const b of barrels) if (!b.dead && !b.bossThrown && dist(e.x, e.y, b.x, b.y) <= e.r + b.r) explodeBarrel(b, true);
            for (const p of players) {
              if (!p.dead && !e.bossChargeHit.has(p.id) && dist(e.x, e.y, p.x, p.y) <= e.r + p.r) {
                e.bossChargeHit.add(p.id);
                damagePlayer(p, ph === 3 ? e.dmg * SYS.CFG.boss.B3.chargeMult : e.dmg);
              }
            }
            if (hitSolid) {
              const sDur = ph === 1 ? SYS.CFG.boss.B1.wallStun : ph === 2 ? SYS.CFG.boss.B2.wallStun : SYS.CFG.boss.B3.wallStun;
              stunEnemy(e, sDur);
              addShake(10); playSfx('crush');
              addPopup(e.x, e.y - 44, `撞墙硬直 ${sDur}s!`, '#ffcb2b', 18);
              e.bossAction = ph === 1 ? 'fbwarn' : 'rest';
              e.bossTimer = ph === 1 ? SYS.CFG.boss.B1.fbWarn : (ph === 2 ? SYS.CFG.boss.B2.rest : SYS.CFG.boss.B3.rest);
              e.bossChargeAng = ang;
            } else if (e.bossTimer <= 0) {
              if (ph === 3 && e.bossChargeIdx === 0) {
                e.bossChargeIdx = 1; e.bossAction = 'cwarn'; e.bossTimer = SYS.CFG.boss.B3.turn + SYS.CFG.boss.B3.w2; e.bossChargeAng = ang; e.bossChargeHit = new Set();
              } else {
                e.bossAction = ph === 1 ? 'pause' : 'rest';
                e.bossTimer = ph === 1 ? SYS.CFG.boss.B1.missPause : (ph === 2 ? SYS.CFG.boss.B2.rest : SYS.CFG.boss.B3.rest);
              }
            }
          } else if (e.bossAction === 'pause') {
            if (e.bossTimer <= 0) { e.bossAction = 'fbwarn'; e.bossTimer = SYS.CFG.boss.B1.fbWarn; e.bossChargeAng = ang; }
          } else if (e.bossAction === 'fbwarn' || e.bossAction === 'fbwarn3') {
            e.bossAngle = ang;
            if (e.bossTimer <= 0) {
              if (e.bossSingleBall) {
                e.bossSingleBall = false;
                fireballs.push({ x: e.x + Math.cos(e.bossChargeAng) * 30, y: e.y + Math.sin(e.bossChargeAng) * 30, vx: Math.cos(e.bossChargeAng) * 310, vy: Math.sin(e.bossChargeAng) * 310, r: 11, dmg: 22, life: 3.2, color: '#ff3614', friendly: false, isBossBall: true });
              } else {
                const spread = (ph === 2 ? SYS.CFG.boss.B2.fbDeg : SYS.CFG.boss.B1.fbDeg) * Math.PI / 180;
                for (const off of [-spread, 0, spread]) {
                  fireballs.push({ x: e.x + Math.cos(e.bossChargeAng + off) * 30, y: e.y + Math.sin(e.bossChargeAng + off) * 30, vx: Math.cos(e.bossChargeAng + off) * 310, vy: Math.sin(e.bossChargeAng + off) * 310, r: 11, dmg: 22, life: 3.2, color: '#ff3614', friendly: false, isBossBall: true });
                }
              }
              playSfx('devilFire');
              if (ph === 2) { e.bossAction = 'gap'; e.bossTimer = SYS.CFG.boss.B2.gap; }
              else if (ph === 3) { e.bossAction = 'cwarn'; e.bossTimer = SYS.CFG.boss.B3.w1; e.bossChargeAng = ang; e.bossChargeIdx = 0; e.bossChargeHit = new Set(); }
              else { e.bossAction = 'rest'; e.bossTimer = SYS.CFG.boss.B1.rest; }
            }
          } else if (e.bossAction === 'gap') {
            if (e.bossTimer <= 0) { e.bossAction = 'cwarn'; e.bossTimer = SYS.CFG.boss.B2.chargeWarn; e.bossChargeAng = ang; e.bossChargeHit = new Set(); }
          } else { // rest
            if (e.bossTimer <= 0) { e.bossAction = 'chase'; e.bossTimer = ph === 2 ? SYS.CFG.boss.B2.chase : ph === 3 ? 0.4 : SYS.CFG.boss.B1.chase; }
          }
        }
      } else if (e.stun > 0) e.stun -= dt;
      else if (e.rushMark && activeMut === 'M2' && e.rushState !== 'idle') {
        e.rushT -= dt;
        if (e.rushState === 'charge') {
          const spd = e.speed * SYS.CFG.M2.speedMult;
          const nx = e.x + e.rushDirX * spd * dt, ny = e.y + e.rushDirY * spd * dt;
          let hit = nx < PAD + e.r || nx > W - PAD - e.r || ny < PAD + e.r || ny > H - PAD - e.r;
          const probe = { x: clamp(nx, PAD + e.r, W - PAD - e.r), y: clamp(ny, PAD + e.r, H - PAD - e.r) };
          for (const pr of arena.pillars) if (resolveCircleRect(probe, e.r, pr)) hit = true;
          e.x = probe.x; e.y = probe.y;
          if (!e.rushHitDone && dist(e.x, e.y, target.x, target.y) <= e.r + target.r + 3) {
            e.rushHitDone = true; damagePlayer(target, e.dmg);
          }
          if (hit || e.rushT <= 0) { e.rushState = 'recover'; e.rushT = SYS.CFG.M2.recover; }
        } else if (e.rushState === 'windup') {
          if (e.rushT <= 0) { e.rushState = 'charge'; e.rushT = SYS.CFG.M2.dur; e.rushHitDone = false; }
        } else if (e.rushState === 'recover') {
          if (e.rushT <= 0) { e.rushState = 'idle'; e.rushCd = SYS.CFG.M2.cd; }
        }
      } else if (e.type === 'brute' && activeMut === 'M4' && e.brutePushT > 0) {
        e.brutePushT -= dt;
        if (e.brutePushT <= 0) {
          const w = walls.find((x) => x.wid === e.bruteWallId);
          if (w) {
            const a = Math.atan2(target.y - (w.y + w.h / 2), target.x - (w.x + w.w / 2));
            w.vx += Math.cos(a) * SYS.CFG.M4.pushV * V; w.vy += Math.sin(a) * SYS.CFG.M4.pushV * V;
            w.lastPushEnemy = true; w.lastPusher = 0; playSfx('wallSlide');
          }
          e.brutePushCd = SYS.CFG.M4.cd;
        }
      } else {
        const ang = Math.atan2(target.y - e.y, target.x - e.x);
        const speedMult = e.type === 'devil' && bestD < 260 ? 0.45 : 1;
        e.x += (Math.cos(ang) * e.speed * speedMult + e.vx) * dt;
        e.y += (Math.sin(ang) * e.speed * speedMult + e.vy) * dt;

        // M2 trigger rush
        if (e.rushMark && activeMut === 'M2') {
          e.rushCd = Math.max(0, e.rushCd - dt);
          if (e.rushCd <= 0 && bestD >= SYS.CFG.M2.minU * U && bestD <= SYS.CFG.M2.maxU * U) {
            e.rushState = 'windup'; e.rushT = SYS.CFG.M2.windup;
            e.rushDirX = Math.cos(ang); e.rushDirY = Math.sin(ang);
            addPopup(e.x, e.y - 20, '!', '#ff5252', 14);
          }
        }
        // M4 brute trigger wall push
        if (e.type === 'brute' && activeMut === 'M4') {
          e.brutePushCd = Math.max(0, e.brutePushCd - dt);
          if (e.brutePushCd <= 0) {
            const nw = walls.find((w) => dist(e.x, e.y, w.x + w.w / 2, w.y + w.h / 2) <= SYS.CFG.M4.distU * U + 24);
            if (nw) { e.brutePushT = SYS.CFG.M4.windup; e.bruteWallId = nw.wid; addPopup(e.x, e.y - 28, '推墙预警', '#ffcb2b', 12); }
          }
        }

        if (e.type === 'devil') {
          e.fireCd -= dt;
          if (e.fireCd <= 0) {
            e.fireCd = rand(2.3, 3.2);
            e.devilShotN++;
            const canBounce = activeMut === 'M3' && e.devilShotN % SYS.CFG.M3.everyN === 0;
            fireballs.push({ x: e.x + Math.cos(ang) * 20, y: e.y + Math.sin(ang) * 20, vx: Math.cos(ang) * 290, vy: Math.sin(ang) * 290, r: 9, dmg: 18, life: 3.0, color: '#ff5114', friendly: false, canBounce });
            playSfx('devilFire');
          }
        }
      }

      e.vx *= 0.85; e.vy *= 0.85;
      for (let j = i + 1; j < enemies.length; j++) {
        const o = enemies[j];
        if (o.dead) continue;
        const dx = o.x - e.x, dy = o.y - e.y;
        const minD = e.r + o.r;
        const d2 = dx * dx + dy * dy;
        if (d2 > 0.01 && d2 < minD * minD) {
          const d = Math.sqrt(d2); const push = (minD - d) * 0.45;
          e.x -= (dx / d) * push; e.y -= (dy / d) * push;
          o.x += (dx / d) * push; o.y += (dy / d) * push;
        }
      }
      e.x = clamp(e.x, PAD + e.r, W - PAD - e.r);
      e.y = clamp(e.y, PAD + e.r, H - PAD - e.r);
      for (const r of arena.pillars) resolveCircleRect(e, e.r, r);
      for (const wall of walls) if (resolveCircleRect(e, e.r, wall)) wall.hp -= (e.type === 'boss' ? 40 : 12) * dt;

      if (e.atkCd <= 0 && dist(e.x, e.y, target.x, target.y) <= e.r + target.r + 3) {
        e.atkCd = 0.72;
        damagePlayer(target, e.dmg);
        const a = Math.atan2(target.y - e.y, target.x - e.x);
        target.vx += Math.cos(a) * 180; target.vy += Math.sin(a) * 180;
      }
    }
    enemies = enemies.filter((e) => !e.dead);
  }

  function updateVfx(dt) {
    beams.forEach((b) => (b.life -= dt));
    beams = beams.filter((b) => b.life > 0);
    arcs.forEach((a) => (a.life -= dt));
    arcs = arcs.filter((a) => a.life > 0);
    for (const pt of particles) {
      pt.life -= dt;
      if (pt.ring) pt.r = pt.maxR * (1 - pt.life / pt.maxLife);
      else { pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vx *= pt.drag; pt.vy *= pt.drag; }
    }
    particles = particles.filter((pt) => pt.life > 0);
    for (const pop of popups) { pop.life -= dt; pop.y += pop.vy * dt; pop.vy *= 0.94; }
    popups = popups.filter((pop) => pop.life > 0);
  }

  // ---------------- Classic Boxhead 3D Oblique Ink-Outlined Helpers ----------------
  function drawBoxPillar(r) {
    // Classic diagonal soft black shadow toward bottom-left (439.png style!)
    ctx.fillStyle = 'rgba(28,24,18,0.22)';
    ctx.beginPath();
    ctx.moveTo(r.x, r.y + r.h);
    ctx.lineTo(r.x - 16, r.y + r.h + 18);
    ctx.lineTo(r.x + r.w - 16, r.y + r.h + 18);
    ctx.lineTo(r.x + r.w, r.y + r.h);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(r.x, r.y);
    ctx.lineTo(r.x - 16, r.y + 18);
    ctx.lineTo(r.x - 16, r.y + r.h + 18);
    ctx.lineTo(r.x, r.y + r.h);
    ctx.closePath();
    ctx.fill();

    // Extruded shaded front face
    ctx.fillStyle = arena.pillarSide;
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.fillStyle = arena.pillarSideDark;
    ctx.fillRect(r.x, r.y + r.h - 20, r.w, 20);
    // Crisp bright white/light top face
    ctx.fillStyle = arena.pillarTop;
    ctx.fillRect(r.x, r.y, r.w, r.h - 22);
    ctx.strokeStyle = '#171513';
    ctx.lineWidth = 3;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.beginPath();
    ctx.moveTo(r.x, r.y + r.h - 22);
    ctx.lineTo(r.x + r.w, r.y + r.h - 22);
    ctx.stroke();
  }

  function drawCylinderBarrel(b, scale = 1) {
    const r = (b.r || 14) * scale;
    const h = 16 * scale;
    if (b.fused) {
      const prog = 1 - clamp(b.fuseTimer / b.fuseMax, 0, 1);
      ctx.save();
      ctx.strokeStyle = b.overcharged ? '#9b26ff' : b.devilIgnited ? '#ff6a00' : '#d92f24';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(b.x, b.y, r + 5 + prog * 30, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    ctx.translate(b.x, b.y);
    // Cast shadow bottom-left
    ctx.fillStyle = 'rgba(25,22,18,0.28)';
    ctx.beginPath(); ctx.ellipse(-4 * scale, 7 * scale, r * 1.05, r * 0.56, 0, 0, Math.PI * 2); ctx.fill();

    const flash = b.fused && Math.floor(worldTime * 22) % 2 === 0;
    const bodyCol = flash ? '#ffffff' : b.overcharged ? '#8f24e6' : '#c92828';
    const topCol = flash ? '#ffffff' : b.overcharged ? '#bd6bff' : '#e03c3c';
    const bandCol = flash ? '#ffcb2b' : '#d9d5cc';

    // Cylinder side
    ctx.fillStyle = bodyCol;
    ctx.strokeStyle = '#171513';
    ctx.lineWidth = 2.6 * Math.min(scale, 1.3);
    ctx.beginPath();
    ctx.rect(-r, -h * 0.6, r * 2, h);
    ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, h * 0.4, r, r * 0.52, 0, 0, Math.PI); ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r, -h * 0.6); ctx.lineTo(-r, h * 0.4);
    ctx.moveTo(r, -h * 0.6); ctx.lineTo(r, h * 0.4);
    ctx.stroke();

    // Two metallic rim bands (classic Boxhead SheetBarrel style!)
    ctx.strokeStyle = bandCol;
    ctx.lineWidth = 2.2 * Math.min(scale, 1.3);
    ctx.beginPath(); ctx.ellipse(0, -h * 0.1, r - 1, r * 0.46, 0, 0.1, Math.PI - 0.1); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, h * 0.18, r - 1, r * 0.46, 0, 0.1, Math.PI - 0.1); ctx.stroke();

    // Flat elliptical top + cap dot
    ctx.fillStyle = topCol;
    ctx.strokeStyle = '#171513';
    ctx.lineWidth = 2.6 * Math.min(scale, 1.3);
    ctx.beginPath(); ctx.ellipse(0, -h * 0.6, r, r * 0.52, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ffcb2b';
    ctx.beginPath(); ctx.arc(r * 0.36, -h * 0.6, 2.6 * scale, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function drawBoxHero(p, scale = 1, showName = false) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(scale, scale);

    // Classic diagonal cast shadow
    ctx.fillStyle = 'rgba(20,18,14,0.28)';
    ctx.beginPath(); ctx.ellipse(-4, 15, 13, 6.5, 0, 0, Math.PI * 2); ctx.fill();

    const step = Math.sin(p.bob || 0);
    const bobY = Math.abs(step) * -2.2;
    const facingRight = Math.cos(p.angle) >= 0;
    const dir = facingRight ? 1 : -1;

    ctx.strokeStyle = '#141414';
    ctx.lineWidth = 2.4;

    // Two distinct blocky legs (black combat boots/pants)
    ctx.fillStyle = p.flash > 0 ? '#fff' : (p.colorPants || '#181a1f');
    ctx.fillRect(-9, 6 + step * 3, 7, 11); ctx.strokeRect(-9, 6 + step * 3, 7, 11);
    ctx.fillRect(2, 6 - step * 3, 7, 11); ctx.strokeRect(2, 6 - step * 3, 7, 11);

    // Torso — sleeveless dark vest with tan muscular shoulder side!
    ctx.fillStyle = p.flash > 0 ? '#fff' : (p.vest || '#1f2228');
    ctx.fillRect(-10, -8 + bobY, 20, 16);
    ctx.strokeRect(-10, -8 + bobY, 20, 16);
    // Side skin strip / trim
    ctx.fillStyle = p.flash > 0 ? '#fff' : (p.skin || '#e8c99e');
    ctx.fillRect(dir > 0 ? -10 : 5, -8 + bobY, 5, 12);
    ctx.fillStyle = p.visor || '#e02822';
    ctx.fillRect(-10, 4 + bobY, 20, 3);

    // Iconic 3D Oblique Box Head (peach skin + black flat-top hair + bold visor band!)
    const hy = -27 + bobY;
    ctx.fillStyle = p.flash > 0 ? '#fff' : (p.skin || '#e8c99e');
    ctx.fillRect(-10, hy, 20, 19);
    ctx.strokeRect(-10, hy, 20, 19);
    // Black flat-top hair block on crown
    ctx.fillStyle = p.flash > 0 ? '#fff' : (p.hair || '#181615');
    ctx.fillRect(-11, hy - 4, 22, 9);
    ctx.strokeRect(-11, hy - 4, 22, 9);
    // Classic bright red/color visor headband across face!
    const ex = Math.cos(p.angle) * 2.5;
    ctx.fillStyle = p.visor || '#e02822';
    ctx.fillRect(-8 + ex, hy + 7, 16, 4.5);
    ctx.strokeStyle = '#141414';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(-8 + ex, hy + 7, 16, 4.5);

    // Nameplate in co-op / online
    if (showName) {
      ctx.font = '900 10.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#141414';
      ctx.strokeText(p.name, 0, hy - 11);
      ctx.fillStyle = '#fff9ec';
      ctx.fillText(p.name, 0, hy - 11);
    }

    // Gun + holding blocky arm
    ctx.translate(0, -1 + bobY);
    ctx.rotate(p.angle);
    ctx.fillStyle = p.skin || '#e8c99e';
    ctx.strokeStyle = '#141414';
    ctx.lineWidth = 2;
    ctx.fillRect(2, -4, 9, 8); ctx.strokeRect(2, -4, 9, 8);

    const wId = (p.slots && p.slots[p.activeSlot]) || 'pistol';
    const len = wId === 'railgun' ? 28 : wId === 'shotgun' ? 24 : 18;
    const hGun = wId === 'railgun' ? 9 : wId === 'shotgun' ? 7.5 : 6.5;
    ctx.fillStyle = '#252830';
    ctx.fillRect(8, -hGun / 2, len, hGun);
    ctx.strokeRect(8, -hGun / 2, len, hGun);
    ctx.fillStyle = (D.WEAPONS[wId] || D.WEAPONS.pistol).color;
    ctx.fillRect(11, -1.8, len - 8, 3.2);

    ctx.restore();
  }

  function drawBoxEnemy(e) {
    ctx.save();
    ctx.translate(e.x, e.y);
    const s = e.r / 14;
    ctx.scale(s, s);
    const step = Math.sin(e.bob || 0);
    const bobY = Math.abs(step) * -1.8;

    // Shadow
    ctx.fillStyle = 'rgba(20,18,14,0.24)';
    ctx.beginPath(); ctx.ellipse(-3, 14, 13, 6, 0, 0, Math.PI * 2); ctx.fill();

    ctx.strokeStyle = '#141414';
    ctx.lineWidth = 2.3;

    // Legs
    ctx.fillStyle = e.hitFlash > 0 ? '#fff' : e.stun > 0 ? '#5ce1ff' : e.type === 'devil' || e.type === 'boss' ? '#9e1919' : e.type === 'brute' ? '#cfc6b0' : '#262b30';
    ctx.fillRect(-8, 6 + step * 2.5, 6, 10); ctx.strokeRect(-8, 6 + step * 2.5, 6, 10);
    ctx.fillRect(2, 6 - step * 2.5, 6, 10); ctx.strokeRect(2, 6 - step * 2.5, 6, 10);
    if (e.type === 'brute') {
      // Classic Mummy red toe wrap
      ctx.fillStyle = '#b82525';
      ctx.fillRect(-8, 13 + step * 2.5, 6, 3);
      ctx.fillRect(2, 13 - step * 2.5, 6, 3);
    }

    // Body
    ctx.fillStyle = e.hitFlash > 0 ? '#fff' : e.stun > 0 ? '#7ef0ff' : e.color;
    ctx.fillRect(-10, -8 + bobY, 20, 16);
    ctx.strokeRect(-10, -8 + bobY, 20, 16);

    // Classic distinctive shirt/bandage details!
    if (e.hitFlash <= 0 && e.stun <= 0) {
      if (e.type === 'zombie') {
        // White lab coat lapel / blood smudge
        ctx.fillStyle = '#8aa8bd';
        ctx.fillRect(-3, -6 + bobY, 6, 11);
      } else if (e.type === 'runner') {
        // Iconic white V-stripe on crimson jacket!
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(-2, -6 + bobY, 4, 12);
        ctx.fillRect(-6, -7 + bobY, 12, 3);
      } else if (e.type === 'brute') {
        // Mummy bandage lines
        ctx.strokeStyle = 'rgba(60,52,40,0.65)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-10, -2 + bobY); ctx.lineTo(10, -2 + bobY);
        ctx.moveTo(-10, 3 + bobY); ctx.lineTo(10, 3 + bobY);
        ctx.stroke();
        ctx.strokeStyle = '#141414';
        ctx.lineWidth = 2.3;
      }
    }

    // Reaching blocky arms
    ctx.fillStyle = e.hitFlash > 0 ? '#fff' : e.head;
    ctx.fillRect(-14, -5 + bobY + step * 2, 5, 9); ctx.strokeRect(-14, -5 + bobY + step * 2, 5, 9);
    ctx.fillRect(9, -5 + bobY - step * 2, 5, 9); ctx.strokeRect(9, -5 + bobY - step * 2, 5, 9);

    // Head
    const hy = -25 + bobY;
    ctx.fillStyle = e.hitFlash > 0 ? '#fff' : e.stun > 0 ? '#8ef5ff' : e.head;
    ctx.fillRect(-9.5, hy, 19, 17);
    ctx.strokeRect(-9.5, hy, 19, 17);

    if (e.type === 'devil' || e.type === 'boss') {
      // Black crown + iconic tall ivory curved horns!
      ctx.fillStyle = '#141414';
      ctx.fillRect(-10, hy - 4, 20, 7);
      ctx.fillStyle = '#fff9ec';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-8, hy - 2); ctx.lineTo(-14, hy - 16); ctx.lineTo(-3, hy - 4); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(8, hy - 2); ctx.lineTo(14, hy - 16); ctx.lineTo(3, hy - 4); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffdf38';
      ctx.fillRect(-6, hy + 6, 4, 3.5);
      ctx.fillRect(2, hy + 6, 4, 3.5);
    } else if (e.type === 'brute') {
      ctx.fillStyle = '#332e27';
      ctx.fillRect(-5, hy + 6, 3.5, 3);
      ctx.fillRect(1.5, hy + 6, 3.5, 3);
    } else {
      // Black flat-top hair cap
      ctx.fillStyle = '#181a1f';
      ctx.fillRect(-10, hy - 4, 20, 7);
      ctx.fillStyle = '#141414';
      ctx.fillRect(-5, hy + 6, 3.5, 3);
      ctx.fillRect(1.5, hy + 6, 3.5, 3);
    }

    ctx.restore();

    if (e.type === 'boss') {
      const bw = 96;
      ctx.fillStyle = '#171513';
      ctx.fillRect(e.x - bw / 2 - 2, e.y - e.r - 48, bw + 4, 12);
      ctx.fillStyle = '#e02424';
      ctx.fillRect(e.x - bw / 2, e.y - e.r - 46, bw * clamp(e.hp / e.maxHp, 0, 1), 8);
      if (e.bossPhase === 2) {
        const am = e.maxHp * SYS.CFG.boss.B2.armorEachM;
        ctx.fillStyle = '#8aa8bd';
        if (e.bossArmL > 0) ctx.fillRect(e.x - bw / 2, e.y - e.r - 52, (bw / 2 - 2) * clamp(e.bossArmL / am, 0, 1), 3);
        if (e.bossArmR > 0) ctx.fillRect(e.x + 2, e.y - e.r - 52, (bw / 2 - 2) * clamp(e.bossArmR / am, 0, 1), 3);
      }
    } else if (e.hp < e.maxHp && (e.type === 'brute' || e.type === 'devil')) {
      const bw = 34;
      ctx.fillStyle = '#171513';
      ctx.fillRect(e.x - bw / 2 - 1, e.y - e.r - 36, bw + 2, 6);
      ctx.fillStyle = e.type === 'devil' ? '#ff3b3b' : '#ffcb2b';
      ctx.fillRect(e.x - bw / 2, e.y - e.r - 35, bw * clamp(e.hp / e.maxHp, 0, 1), 4);
    }
  }

  // Live Overwatch-style Animated Hero Squad Showcase Stage on Menu & Lobby!
  function drawShowcaseScene() {
    worldTime += 0.016;
    // Warm sunlit floor
    const tile = 64;
    for (let y = 0; y < H; y += tile) {
      for (let x = 0; x < W; x += tile) {
        ctx.fillStyle = ((x / tile + y / tile) | 0) % 2 === 0 ? arena.floorA : arena.floorB;
        ctx.fillRect(x, y, tile, tile);
      }
    }

    // Subtle classic diagonal hero spotlight wedge (Overwatch vibe!)
    ctx.save();
    ctx.fillStyle = 'rgba(249, 158, 26, 0.14)';
    ctx.beginPath();
    ctx.moveTo(560, 0); ctx.lineTo(1080, 0); ctx.lineTo(910, H); ctx.lineTo(390, H);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Background classic Boxhead pillars & decorative blood marks
    drawBoxPillar({ x: 930, y: 200, w: 92, h: 92 });
    drawBoxPillar({ x: 470, y: 495, w: 86, h: 86 });
    drawCylinderBarrel({ x: 540, y: 245, r: 16 }, 1.5);
    drawCylinderBarrel({ x: 1030, y: 485, r: 16 }, 1.45);
    drawCylinderBarrel({ x: 1068, y: 455, r: 15 }, 1.35);

    // Classic patrolling background zombies & devil on far edge
    drawBoxEnemy({ type: 'zombie', x: 1095, y: 270 + Math.sin(worldTime * 1.4) * 18, r: 22, hp: 100, maxHp: 100, bob: worldTime * 5, color: '#e6ecf0', head: '#a6c4d8' });
    drawBoxEnemy({ type: 'runner', x: 1125, y: 345 + Math.cos(worldTime * 1.8) * 16, r: 20, hp: 100, maxHp: 100, bob: worldTime * 8, color: '#9e1919', head: '#b5cede' });
    drawBoxEnemy({ type: 'devil', x: 1070, y: 585 + Math.sin(worldTime * 1.2) * 10, r: 26, hp: 100, maxHp: 100, bob: worldTime * 4, color: '#c91f1f', head: '#e02822' });

    // Subtle platform ring under the squad
    ctx.save();
    ctx.fillStyle = 'rgba(20,18,14,0.12)';
    ctx.beginPath(); ctx.ellipse(760, 445, 210, 56, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#f99e1a';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.ellipse(760, 440, 198, 50, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();

    // Display joined squad members (or show P1 big + 3 faint ghost buddies in solo!)
    const activeSlots = latestRoom ? latestRoom.players : null;
    const spots = [
      { x: 760, y: 398, scale: 3.1, wpn: 'shotgun' },
      { x: 642, y: 368, scale: 2.35, wpn: 'railgun' },
      { x: 878, y: 368, scale: 2.35, wpn: 'uzi' },
      { x: 760, y: 318, scale: 1.95, wpn: 'arc' },
    ];
    // Draw back-to-front for crisp depth!
    [3, 1, 2, 0].forEach((i) => {
      const hero = D.HEROES[i];
      const sp = spots[i];
      const occupied = activeSlots ? !!activeSlots[i] : (i === 0);
      const ang = Math.atan2(mouse.y - sp.y, mouse.x - sp.x);
      ctx.save();
      if (!occupied) ctx.globalAlpha = 0.24;
      drawBoxHero({
        x: sp.x,
        y: sp.y + Math.sin(worldTime * 2.2 + i) * 3,
        angle: ang,
        bob: worldTime * 1.4 + i,
        flash: 0,
        skin: hero.skin, hair: hero.hair, visor: hero.visor, vest: hero.vest, colorPants: hero.pants,
        slots: [sp.wpn], activeSlot: 0,
      }, sp.scale, false);
      ctx.restore();
    });
  }

  // ---------------- Main Arena Renderer ----------------
  function render() {
    if (state === 'menu') {
      drawShowcaseScene();
      return;
    }

    ctx.save();
    const ox = (Math.random() - 0.5) * shakeMag * 1.3 + shakeX;
    const oy = (Math.random() - 0.5) * shakeMag * 1.3 + shakeY;
    ctx.translate(ox, oy);

    // Warm clean classic Boxhead stone floor (low noise so action pops!)
    const tile = 64;
    for (let y = PAD; y < H - PAD; y += tile) {
      for (let x = PAD; x < W - PAD; x += tile) {
        const even = ((x / tile + y / tile) | 0) % 2 === 0;
        ctx.fillStyle = even ? arena.floorA : arena.floorB;
        ctx.fillRect(x, y, Math.min(tile, W - PAD - x), Math.min(tile, H - PAD - y));
      }
    }
    ctx.strokeStyle = arena.grid;
    ctx.lineWidth = 1;
    for (let x = PAD; x <= W - PAD; x += tile) {
      ctx.beginPath(); ctx.moveTo(x, PAD); ctx.lineTo(x, H - PAD); ctx.stroke();
    }
    for (let y = PAD; y <= H - PAD; y += tile) {
      ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(W - PAD, y); ctx.stroke();
    }

    // Water puddles
    for (const pz of arena.puddles) {
      ctx.fillStyle = puddleCharge > 0 ? 'rgba(0,198,255,0.52)' : 'rgba(62,148,196,0.42)';
      ctx.strokeStyle = puddleCharge > 0 ? '#007ea8' : 'rgba(30,80,110,0.42)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(pz.x, pz.y, pz.w, pz.h, 24);
      ctx.fill(); ctx.stroke();
    }

    // Oil puddle burn / E7 electrified track / W9 electric corridor / Boss cues (reusing existing styles!)
    if (oilState.burn > 0 || oilState.dur > 0) {
      for (const pz of arena.puddles) {
        ctx.fillStyle = oilState.burn > 0 ? 'rgba(255,95,20,0.42)' : 'rgba(30,26,22,0.28)';
        ctx.beginPath(); ctx.roundRect(pz.x, pz.y, pz.w, pz.h, 24); ctx.fill();
      }
    }
    if (arena.hasTrain && (trainElectric.warn > 0 || trainElectric.dur > 0)) {
      const ty = arena.trackY - arena.trackH / 2;
      ctx.fillStyle = trainElectric.dur > 0 ? 'rgba(0,198,255,0.38)' : 'rgba(255,203,43,0.35)';
      ctx.fillRect(PAD, ty, W - PAD * 2, arena.trackH);
    }
    for (const l of railLines) {
      ctx.save(); ctx.strokeStyle = '#00c8ff'; ctx.lineWidth = SYS.CFG.W9.widthU * U * 0.4; ctx.globalAlpha = 0.55;
      ctx.beginPath(); ctx.moveTo(l.x1, l.y1); ctx.lineTo(l.x2, l.y2); ctx.stroke(); ctx.restore();
    }
    if (bossThrowIndicator) {
      ctx.save(); ctx.strokeStyle = '#d92f24'; ctx.lineWidth = 3; ctx.setLineDash([8, 6]);
      ctx.beginPath(); ctx.arc(bossThrowIndicator.x, bossThrowIndicator.y, bossThrowIndicator.r, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
    for (const e of enemies) {
      if (e.type === 'boss' && e.bossAction === 'cwarn') {
        ctx.save(); ctx.strokeStyle = 'rgba(217,47,36,0.75)'; ctx.lineWidth = 4; ctx.setLineDash([10, 6]);
        ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.x + Math.cos(e.bossChargeAng) * 320, e.y + Math.sin(e.bossChargeAng) * 320); ctx.stroke(); ctx.restore();
      }
    }
    // Persistent blood / scorch / corpses
    ctx.drawImage(decalCanvas, 0, 0);

    // Subway train hazard
    if (arena.hasTrain) {
      const ty = arena.trackY - arena.trackH / 2;
      if (trainState === 'warn') {
        const blink = 0.3 + 0.38 * Math.abs(Math.sin(worldTime * 16));
        ctx.fillStyle = `rgba(255,190,25,${blink})`;
        ctx.fillRect(PAD, ty, W - PAD * 2, arena.trackH);
        ctx.fillStyle = '#171513';
        ctx.font = '900 24px "Arial Black", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`⚠ 失控工程车 ${trainWarnT.toFixed(1)}s ⚠`, W / 2, arena.trackY + 8);
      }
      if (trainState === 'pass') {
        ctx.fillStyle = '#e08b1b';
        ctx.strokeStyle = '#171513'; ctx.lineWidth = 3;
        ctx.fillRect(trainX, ty + 8, 280, arena.trackH - 16);
        ctx.strokeRect(trainX, ty + 8, 280, arena.trackH - 16);
        ctx.fillStyle = '#2b3038';
        ctx.fillRect(trainX + 18, ty + 18, 244, arena.trackH - 36);
        ctx.fillStyle = '#ffcb2b';
        ctx.fillRect(trainX + 258, ty + 8, 22, arena.trackH - 16);
      }
    }

    for (const fz of fireZones) {
      ctx.fillStyle = `rgba(255,95,20,${clamp(fz.life * 0.42, 0, 0.45)})`;
      ctx.beginPath(); ctx.arc(fz.x, fz.y, fz.r, 0, Math.PI * 2); ctx.fill();
    }

    // Outer perimeter border
    ctx.fillStyle = arena.borderOuter;
    ctx.fillRect(0, 0, W, PAD); ctx.fillRect(0, H - PAD, W, PAD);
    ctx.fillRect(0, 0, PAD, H); ctx.fillRect(W - PAD, 0, PAD, H);
    ctx.fillStyle = arena.borderTop;
    ctx.fillRect(0, 0, W, PAD - 10); ctx.fillRect(0, H - PAD, W, PAD - 10);
    ctx.fillRect(0, 0, PAD - 8, H); ctx.fillRect(W - PAD + 8, 0, PAD - 8, H);
    ctx.strokeStyle = '#171513'; ctx.lineWidth = 4;
    ctx.strokeRect(PAD, PAD, W - PAD * 2, H - PAD * 2);

    // Classic 3D white-top pillars
    for (const r of arena.pillars) drawBoxPillar(r);

    // Junction box
    if (arena.junction) {
      const j = arena.junction;
      ctx.fillStyle = junctionCd > 0 ? '#738b94' : '#ffcb2b';
      ctx.strokeStyle = '#171513'; ctx.lineWidth = 3;
      ctx.fillRect(j.x - j.r, j.y - j.r, j.r * 2, j.r * 2);
      ctx.strokeRect(j.x - j.r, j.y - j.r, j.r * 2, j.r * 2);
      ctx.fillStyle = '#171513'; ctx.font = '900 17px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('⚡', j.x, j.y + 6);
    }

    // Heat Terminal
    if (terminal) {
      const pulse = 1 + Math.sin(terminal.pulse) * 0.12;
      ctx.save();
      ctx.strokeStyle = '#171513'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(terminal.x, terminal.y, terminal.r * 1.45 * pulse, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#f99e1a'; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.arc(terminal.x, terminal.y, terminal.r * 1.45 * pulse, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = 'rgba(249,158,26,0.22)'; ctx.fill();
      ctx.fillStyle = '#ffcb2b'; ctx.strokeStyle = '#171513'; ctx.lineWidth = 3;
      ctx.fillRect(terminal.x - 21, terminal.y - 21, 42, 42);
      ctx.strokeRect(terminal.x - 21, terminal.y - 21, 42, 42);
      ctx.fillStyle = '#171513'; ctx.font = '900 13px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('终端', terminal.x, terminal.y + 5);
      ctx.restore();
    }

    // Medkits
    for (const pk of pickups) {
      const bob = Math.sin(worldTime * 6 + pk.x) * 2.5;
      ctx.fillStyle = 'rgba(0,0,0,0.24)';
      ctx.fillRect(pk.x - 9, pk.y + 6, 20, 7);
      ctx.fillStyle = '#fffdf7'; ctx.strokeStyle = '#171513'; ctx.lineWidth = 2.5;
      ctx.fillRect(pk.x - 11, pk.y - 11 + bob, 22, 22);
      ctx.strokeRect(pk.x - 11, pk.y - 11 + bob, 22, 22);
      ctx.fillStyle = '#d92f24';
      ctx.fillRect(pk.x - 3, pk.y - 7.5 + bob, 6, 15);
      ctx.fillRect(pk.x - 7.5, pk.y - 3 + bob, 15, 6);
    }

    // Sliding Kinetic Walls
    for (const wall of walls) {
      ctx.fillStyle = 'rgba(20,18,14,0.25)';
      ctx.fillRect(wall.x - 5, wall.y + 7, wall.w, wall.h);
      ctx.fillStyle = wall.flash > 0 ? '#fff' : wall.charged > 0 ? '#3fd9ff' : wall.prism ? '#85d4ff' : '#7b8491';
      ctx.fillRect(wall.x, wall.y, wall.w, wall.h);
      ctx.fillStyle = wall.flash > 0 ? '#fff' : wall.charged > 0 ? '#9ef0ff' : '#b2bac7';
      ctx.fillRect(wall.x, wall.y, wall.w, Math.max(8, wall.h - 10));
      ctx.strokeStyle = wall.storedFire > 0 ? '#ff6a00' : '#171513'; ctx.lineWidth = wall.storedFire > 0 ? 4 : 3;
      ctx.strokeRect(wall.x, wall.y, wall.w, wall.h);
      ctx.fillStyle = wall.storedFire > 0 ? '#ff6a00' : '#f99e1a';
      if (wall.w > wall.h) ctx.fillRect(wall.x + 8, wall.y + 4, wall.w - 16, 4);
      else ctx.fillRect(wall.x + 4, wall.y + 8, 4, wall.h - 16);
    }

    // Barrels (3D cylindrical!) + E1 Tesla ring cue
    for (const b of barrels) {
      drawCylinderBarrel(b, 1);
      if (b.tesla) {
        ctx.save(); ctx.strokeStyle = '#00c8ff'; ctx.lineWidth = 3; ctx.setLineDash([5, 5]);
        ctx.beginPath(); ctx.arc(b.x, b.y, b.r + 10, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
      }
    }

    for (const m of miniMines) {
      ctx.fillStyle = Math.floor(worldTime * 20) % 2 ? '#ffcb2b' : '#e02828';
      ctx.strokeStyle = '#171513'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(m.x, m.y, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }

    // Enemies sorted by Y for crisp 3/4 depth!
    const sortedEnemies = [...enemies].sort((a, b) => a.y - b.y);
    for (const e of sortedEnemies) drawBoxEnemy(e);

    // Railgun preview line
    const me = players.find((pl) => pl.id === mySlotNum()) || players[0];
    if (me && !me.dead && me.slots[me.activeSlot] === 'railgun' && state === 'play') {
      const dx = Math.cos(me.angle), dy = Math.sin(me.angle);
      const s1 = castRailSegment(me.x + dx * 20, me.y + dy * 20, dx, dy);
      ctx.save();
      ctx.setLineDash([7, 7]);
      ctx.strokeStyle = 'rgba(0,149,255,0.62)';
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(s1.x1, s1.y1); ctx.lineTo(s1.x2, s1.y2); ctx.stroke();
      if (s1.hit) {
        const dot = dx * s1.hit.nx + dy * s1.hit.ny;
        const rx = dx - 2 * dot * s1.hit.nx, ry = dy - 2 * dot * s1.hit.ny;
        const s2 = castRailSegment(s1.x2 + s1.hit.nx * 3, s1.y2 + s1.hit.ny * 3, rx, ry, 240);
        ctx.strokeStyle = 'rgba(217,47,36,0.68)';
        ctx.beginPath(); ctx.moveTo(s2.x1, s2.y1); ctx.lineTo(s2.x2, s2.y2); ctx.stroke();
      }
      ctx.restore();
    }

    // Players sorted by Y
    const sortedPlayers = players.filter((p) => !p.dead).sort((a, b) => a.y - b.y);
    for (const p of sortedPlayers) drawBoxHero(p, 1, players.length > 1);

    // Bullets
    for (const bt of bullets) {
      ctx.fillStyle = '#171513';
      ctx.beginPath(); ctx.arc(bt.x, bt.y, 5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = bt.color;
      ctx.beginPath(); ctx.arc(bt.x, bt.y, 3.3, 0, Math.PI * 2); ctx.fill();
    }

    // Fireballs
    for (const fb of fireballs) {
      ctx.fillStyle = '#171513';
      ctx.beginPath(); ctx.arc(fb.x, fb.y, fb.r + 2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = fb.color;
      ctx.beginPath(); ctx.arc(fb.x, fb.y, fb.r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff4b8';
      ctx.beginPath(); ctx.arc(fb.x, fb.y, fb.r * 0.45, 0, Math.PI * 2); ctx.fill();
    }

    // Beams
    for (const bm of beams) {
      const a = bm.life / bm.maxLife;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.strokeStyle = '#171513'; ctx.lineWidth = bm.width + 4; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(bm.x1, bm.y1); ctx.lineTo(bm.x2, bm.y2); ctx.stroke();
      ctx.strokeStyle = bm.color; ctx.lineWidth = bm.width; ctx.stroke();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = bm.width * 0.4; ctx.stroke();
      ctx.restore();
    }

    // Arcs
    for (const ar of arcs) {
      ctx.save();
      ctx.strokeStyle = ar.color; ctx.lineWidth = 3; ctx.globalAlpha = clamp(ar.life * 7, 0, 1);
      ctx.beginPath();
      ctx.moveTo(ar.x1, ar.y1);
      ctx.lineTo((ar.x1 + ar.x2) / 2 + rand(-14, 14), (ar.y1 + ar.y2) / 2 + rand(-14, 14));
      ctx.lineTo(ar.x2, ar.y2);
      ctx.stroke();
      ctx.restore();
    }

    // Particles
    for (const pt of particles) {
      const a = clamp(pt.life / pt.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = a;
      if (pt.ring) {
        ctx.strokeStyle = pt.color; ctx.lineWidth = 5.5 * a;
        ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2); ctx.stroke();
      } else {
        ctx.fillStyle = pt.color;
        ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
      }
      ctx.restore();
    }

    // Popups
    for (const pop of popups) {
      ctx.save();
      ctx.globalAlpha = clamp(pop.life / pop.maxLife * 1.4, 0, 1);
      ctx.font = `900 ${pop.size}px "Arial Black", "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4.5; ctx.strokeStyle = '#171513';
      ctx.strokeText(pop.text, pop.x, pop.y);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
      ctx.restore();
    }

    ctx.restore();
  }

  let hudWpnKey = '', hudModKey = '', hudSquadKey = '';
  function updateHUD() {
    const me = players.find((p) => p.id === mySlotNum()) || players[0];
    if (!me) return;
    $('hp-fill').style.width = `${(me.hp / me.maxHp) * 100}%`;
    $('hp-text').textContent = Math.ceil(me.hp);
    $('shd-fill').style.width = `${(me.shield / me.maxShield) * 100}%`;
    $('shd-text').textContent = Math.ceil(me.shield);

    const wKey = me.slots.map((id, i) => `${id}:${Math.floor(me.ammo[id])}:${i === me.activeSlot ? 1 : 0}`).join('|');
    if (wKey !== hudWpnKey) {
      hudWpnKey = wKey;
      $('weapon-row').innerHTML = me.slots.map((id, i) => {
        const w = D.WEAPONS[id];
        return `<div class="wpn-slot ${i === me.activeSlot ? 'active' : ''}">
          <div class="wpn-top"><span><kbd>${i + 1}</kbd> ${w.short}</span><span class="wpn-ammo">${Math.floor(me.ammo[id])}/${w.mag}</span></div>
        </div>`;
      }).join('');
    }

    const sqEl = $('squad-row');
    if (players.length > 1) {
      sqEl.classList.remove('hidden');
      const sk = players.map((p) => `${p.id}:${p.name}:${Math.ceil(p.hp)}:${p.dead ? 1 : 0}`).join('|');
      if (sk !== hudSquadKey) {
        hudSquadKey = sk;
        sqEl.innerHTML = players.map((p) => `<div class="squad-chip ${p.dead ? 'dead' : ''}"><span class="dot" style="background:${p.colorBody}"></span>${p.name} ${Math.ceil(p.hp)}</div>`).join('');
      }
    } else sqEl.classList.add('hidden');

    $('heat-val').textContent = Math.floor(heat);
    $('heat-fill').style.width = `${clamp(heat / 600, 0, 1) * 100}%`;
    const hb = $('heat-box');
    hb.classList.toggle('hot', heat >= 120 && heat < 350);
    hb.classList.toggle('overheat', heat >= 350);
    $('heat-sub').textContent = heat >= 300 ? '高热状态！下波刷黄金改装' : heat >= 120 ? '保持进攻 · 终端可花 HEAT 换装' : '连杀维持热度 · 终端可兑现';

    $('wave-text').textContent = endless ? `无尽 W${waveIdx + 1}` : `WAVE ${Math.min(waveIdx + 1, D.WAVES.length)}/${D.WAVES.length}`;
    $('score-text').textContent = score;
    $('wall-count').textContent = `${walls.length}/6`;
    $('armed-count').textContent = barrels.length;
    $('tac-q').classList.toggle('ready', barrels.length > 0);

    const nb = $('net-badge');
    if (cfg.mode === 'online_host' || cfg.mode === 'online_guest') {
      nb.classList.remove('hidden');
      nb.textContent = `${NET.roomCode} · ${myPing}ms`;
    } else nb.classList.add('hidden');

    const mKey = `${activeMods.join(',')}|${activeMut || ''}`;
    if (mKey !== hudModKey) {
      hudModKey = mKey;
      const modHtml = activeMods.map((id) => {
        const m = D.MODS.find((x) => x.id === id);
        return m ? `<span class="mod-badge ${m.tier}">${m.name}</span>` : '';
      }).join('');
      const mutHtml = activeMut ? `<span class="mod-badge contra">变异·${activeMut}</span>` : '';
      $('mod-strip').innerHTML = mutHtml + modHtml;
    }
  }

  function loop(ts) {
    if (!lastTime) lastTime = ts;
    const dt = Math.min(0.05, (ts - lastTime) / 1000);
    lastTime = ts;
    syncMobileControlsUI();
    if (state === 'terminal' && mutPhase && mutTimer > 0) {
      if (cfg.mode === 'online_host') {
        mutTimer -= dt;
        $('term-title').textContent = `投票选择变异（${Math.max(0, Math.ceil(mutTimer))}s）`;
        if (mutTimer <= 0) resolveMutationVotes('投票超时');
      } else if (cfg.mode === 'online_guest') {
        mutTimer = Math.max(0, mutTimer - dt);
        $('term-title').textContent = `投票选择变异（${Math.max(0, Math.ceil(mutTimer))}s）`;
      }
    }
    if (state === 'play') {
      if (cfg.mode === 'online_guest') updateGuest(dt);
      else updateHost(dt);
    } else if (state === 'menu') {
      arena = D.ARENAS[cfg.map];
    }
    render();
    requestAnimationFrame(loop);
  }

  // ---------------- Mobile Virtual Twin-Sticks & Touch Controls ----------------
  const mobileControlsEl = $('mobile-controls');
  const mbtnQ = $('mbtn-detonate');
  const mbtnQCnt = $('mbtn-q-cnt');
  const mbtnUse = $('mbtn-use');
  const mbtnPause = $('mbtn-pause');

  const touchUI = {
    enabled: false,
    moveId: null,
    aimId: null,
    ix: 0,
    iy: 0,
    aimActive: false,
    aimAngle: -0.6,
    firing: false,
  };

  function enableTouchUI() {
    if (touchUI.enabled) return;
    touchUI.enabled = true;
    document.body.classList.add('touch-ui');
    syncUIStageScale();
  }

  function getLocalMoveInput() {
    let ix = (keys['KeyD'] ? 1 : 0) - (keys['KeyA'] ? 1 : 0);
    let iy = (keys['KeyS'] ? 1 : 0) - (keys['KeyW'] ? 1 : 0);
    if (ix === 0 && iy === 0 && (touchUI.ix !== 0 || touchUI.iy !== 0)) {
      ix = touchUI.ix;
      iy = touchUI.iy;
    }
    return { ix, iy };
  }

  function syncMobileControlsUI() {
    const inPlay = state === 'play';
    document.body.classList.toggle('in-play', inPlay);
    if (!mobileControlsEl) return;
    mobileControlsEl.classList.toggle('hidden', !(touchUI.enabled && inPlay));
    if (!touchUI.enabled || !inPlay) {
      resetTouchSticks();
      return;
    }
    mbtnQ.classList.toggle('ready', barrels.length > 0);
    mbtnQCnt.textContent = barrels.length > 0 ? `(${barrels.length})` : '';
    mbtnUse.classList.toggle('hidden', !terminal);
    const isOnline = cfg.mode === 'online_host' || cfg.mode === 'online_guest';
    mbtnPause.classList.toggle('hidden', isOnline);
  }

  function resetTouchSticks() {
    touchUI.moveId = null;
    touchUI.aimId = null;
    touchUI.ix = 0;
    touchUI.iy = 0;
    touchUI.aimActive = false;
    touchUI.firing = false;
    const km = $('knob-move');
    const ka = $('knob-aim');
    if (km) km.style.transform = 'translate(0px, 0px)';
    if (ka) ka.style.transform = 'translate(0px, 0px)';
  }

  function bindVirtualStick(stickEl, knobEl, isAim) {
    if (!stickEl || !knobEl) return;
    const updateFromPoint = (clientX, clientY) => {
      const rect = stickEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const maxR = rect.width * 0.36;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const len = Math.hypot(dx, dy);
      const cl = Math.min(len, maxR);
      const nx = len > 0.001 ? dx / len : 0;
      const ny = len > 0.001 ? dy / len : 0;
      knobEl.style.transform = `translate(${nx * cl}px, ${ny * cl}px)`;
      const dead = maxR * 0.2;
      if (isAim) {
        if (len >= dead) {
          touchUI.aimActive = true;
          touchUI.aimAngle = Math.atan2(ny, nx);
          touchUI.firing = true;
        } else {
          touchUI.firing = false;
        }
      } else {
        if (len >= dead) {
          const mag = Math.min(1, len / maxR);
          touchUI.ix = nx * mag;
          touchUI.iy = ny * mag;
        } else {
          touchUI.ix = 0;
          touchUI.iy = 0;
        }
      }
    };

    const onEnd = (ev) => {
      const idKey = isAim ? 'aimId' : 'moveId';
      if (touchUI[idKey] === null) return;
      for (const t of ev.changedTouches) {
        if (t.identifier === touchUI[idKey]) {
          touchUI[idKey] = null;
          knobEl.style.transform = 'translate(0px, 0px)';
          if (isAim) { touchUI.firing = false; }
          else { touchUI.ix = 0; touchUI.iy = 0; }
        }
      }
    };

    stickEl.addEventListener('touchstart', (ev) => {
      ev.preventDefault();
      window.SFX.unlock();
      enableTouchUI();
      const idKey = isAim ? 'aimId' : 'moveId';
      if (touchUI[idKey] !== null) return;
      const t = ev.changedTouches[0];
      if (!t) return;
      touchUI[idKey] = t.identifier;
      updateFromPoint(t.clientX, t.clientY);
    }, { passive: false });

    stickEl.addEventListener('touchmove', (ev) => {
      const idKey = isAim ? 'aimId' : 'moveId';
      if (touchUI[idKey] === null) return;
      ev.preventDefault();
      for (const t of ev.changedTouches) {
        if (t.identifier === touchUI[idKey]) {
          updateFromPoint(t.clientX, t.clientY);
          break;
        }
      }
    }, { passive: false });

    stickEl.addEventListener('touchend', onEnd, { passive: false });
    stickEl.addEventListener('touchcancel', onEnd, { passive: false });
  }

  function bindTouchAction(btnEl, fn) {
    if (!btnEl) return;
    const trigger = (ev) => {
      ev.preventDefault();
      window.SFX.unlock();
      enableTouchUI();
      btnEl.classList.add('pressed');
      if (state === 'play') fn();
      setTimeout(() => btnEl.classList.remove('pressed'), 110);
    };
    btnEl.addEventListener('touchstart', trigger, { passive: false });
    btnEl.addEventListener('click', (ev) => {
      if (ev.detail === 0 || !touchUI.enabled) return;
      ev.preventDefault();
      if (state === 'play') fn();
    });
  }

  bindVirtualStick($('stick-move'), $('knob-move'), false);
  bindVirtualStick($('stick-aim'), $('knob-aim'), true);

  bindTouchAction($('mbtn-barrel'), () => {
    if (cfg.mode === 'online_guest') { pendingActions.barrel = true; return; }
    const p = players.find((pl) => pl.id === mySlotNum()) || players[0];
    if (p && !p.dead) placeBarrelFor(p, p.x + Math.cos(p.angle) * 76, p.y + Math.sin(p.angle) * 76);
  });
  bindTouchAction($('mbtn-wall'), () => {
    if (cfg.mode === 'online_guest') { pendingActions.wall = true; return; }
    const p = players.find((pl) => pl.id === mySlotNum()) || players[0];
    if (p && !p.dead) placeWallFor(p, p.x + Math.cos(p.angle) * 86, p.y + Math.sin(p.angle) * 86);
  });
  bindTouchAction($('mbtn-dash'), () => {
    if (cfg.mode === 'online_guest') { pendingActions.dash = true; return; }
    const p = players.find((pl) => pl.id === mySlotNum()) || players[0];
    if (p && !p.dead) {
      const mv = getLocalMoveInput();
      dashAndKick(p, mv.ix, mv.iy, p.angle);
    }
  });
  bindTouchAction($('mbtn-detonate'), () => {
    if (cfg.mode === 'online_guest') { pendingActions.detonate = true; return; }
    detonateAll();
  });
  bindTouchAction($('mbtn-swap'), () => {
    const p = players.find((pl) => pl.id === mySlotNum());
    if (p) { getFS(p.id).w8Count = 0; p.activeSlot = p.activeSlot === 0 ? 1 : 0; updateHUD(); }
  });
  bindTouchAction($('mbtn-use'), () => {
    if (cfg.mode === 'online_guest') { pendingActions.pressE = true; return; }
    if (terminal) openTerminal();
  });
  bindTouchAction($('mbtn-pause'), () => {
    if (cfg.mode !== 'online_host' && cfg.mode !== 'online_guest') {
      state = 'pause';
      pauseOv.classList.remove('hidden');
      syncMobileControlsUI();
    }
  });

  // Auto-enable on touch devices or ?touch=1 preview flag
  if (
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    'ontouchstart' in window ||
    new URLSearchParams(location.search).get('touch') === '1'
  ) {
    enableTouchUI();
  }
  window.addEventListener('touchstart', () => enableTouchUI(), { once: true, passive: true });
  window.addEventListener('blur', resetTouchSticks);

  // ---------------- Controls ----------------
  function getMouseCoords(e) {
    const rect = canvas.getBoundingClientRect();
    mouse.x = ((e.clientX - rect.left) / rect.width) * W;
    mouse.y = ((e.clientY - rect.top) / rect.height) * H;
  }

  canvas.addEventListener('mousemove', getMouseCoords);
  canvas.addEventListener('mousedown', (e) => {
    window.SFX.unlock();
    getMouseCoords(e);
    if (state !== 'play') return;
    if (cfg.mode === 'online_guest') {
      if (e.button === 0) mouse.down = true;
      if (e.button === 2) pendingActions.barrel = true;
      return;
    }
    const localP = players.find((pl) => pl.id === mySlotNum()) || players[0];
    if (e.button === 0) {
      mouse.down = true;
      if (localP && !localP.dead && localP.fireCd <= 0) {
        localP.angle = Math.atan2(mouse.y - localP.y, mouse.x - localP.x);
        fireWeapon(localP, localP.slots[localP.activeSlot], localP.angle);
      }
    }
    if (e.button === 2 && localP && !localP.dead) placeBarrelFor(localP, mouse.x, mouse.y);
  });
  window.addEventListener('mouseup', (e) => { if (e.button === 0) mouse.down = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', () => {
    if (state !== 'play') return;
    const me = players.find((p) => p.id === mySlotNum());
    if (me) { getFS(me.id).w8Count = 0; me.activeSlot = me.activeSlot === 0 ? 1 : 0; updateHUD(); }
  }, { passive: true });

  window.addEventListener('keydown', (e) => {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    window.SFX.unlock();
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    keys[e.code] = true;

    if ((e.code === 'KeyP' || e.code === 'Escape') && cfg.mode !== 'online_guest' && cfg.mode !== 'online_host') {
      if (state === 'play') { state = 'pause'; pauseOv.classList.remove('hidden'); }
      else if (state === 'pause') { state = 'play'; pauseOv.classList.add('hidden'); }
      return;
    }
    if (state !== 'play') return;

    const me = players.find((p) => p.id === mySlotNum());
    if (me && !me.dead) {
      if (e.code === 'Digit1') { if (me.activeSlot !== 0) getFS(me.id).w8Count = 0; me.activeSlot = 0; updateHUD(); }
      if (e.code === 'Digit2') { if (me.activeSlot !== 1) getFS(me.id).w8Count = 0; me.activeSlot = 1; updateHUD(); }
      if (e.code === 'KeyR') { getFS(me.id).w8Count = 0; me.activeSlot = me.activeSlot === 0 ? 1 : 0; updateHUD(); }
      if (e.code === 'KeyF') {
        if (cfg.mode === 'online_guest') pendingActions.wall = true;
        else placeWallFor(me, mouse.x, mouse.y);
      }
      if (e.code === 'KeyQ') {
        if (cfg.mode === 'online_guest') pendingActions.detonate = true;
        else detonateAll();
      }
      if (e.code === 'KeyE' && cfg.mode === 'online_guest') pendingActions.pressE = true;
      if (e.code === 'Space') {
        if (cfg.mode === 'online_guest') pendingActions.dash = true;
        else {
          const ix = (keys['KeyD'] ? 1 : 0) - (keys['KeyA'] ? 1 : 0);
          const iy = (keys['KeyS'] ? 1 : 0) - (keys['KeyW'] ? 1 : 0);
          dashAndKick(me, ix, iy, me.angle);
        }
      }
    }
    if (cfg.mode === 'coop' && players[1] && !players[1].dead && e.code === 'ShiftRight') {
      const ix = (keys['ArrowRight'] ? 1 : 0) - (keys['ArrowLeft'] ? 1 : 0);
      const iy = (keys['ArrowDown'] ? 1 : 0) - (keys['ArrowUp'] ? 1 : 0);
      dashAndKick(players[1], ix, iy, players[1].angle);
    }
  });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });

  // ---------------- Overwatch-Style Unified Menu & 4P Lobby Wiring ----------------
  const FF_LABELS = { bounce: '搞笑弹飞', off: '关闭', hard: '硬核全伤' };
  const FF_ORDER = ['bounce', 'off', 'hard'];

  function showOnlineErr(msg) {
    const el = $('online-err');
    el.textContent = msg;
    el.classList.remove('hidden');
    drawerEl.classList.remove('hidden');
  }
  function hideOnlineErr() { $('online-err').classList.add('hidden'); }

  function renderMenuState() {
    const ar = D.ARENAS[cfg.map];
    $('ow-map-tag').textContent = ar.name;
    $('ow-map-name').textContent = ar.name;
    $('ow-map-sub').textContent = ar.sub;
    $('ow-ff-tag').textContent = FF_LABELS[cfg.ff];
    $('ow-mode-tag').textContent = cfg.mode === 'coop' ? '本地双人' : '单人游玩';
    $('coop-hint').classList.toggle('hidden', cfg.mode !== 'coop' || NET.inRoom);

    const playBtn = $('btn-play-main');
    const modeBtn = $('btn-cycle-mode');
    const leaveBtn = $('btn-leave-room');
    const roomPill = $('ow-room-pill');
    const mapBtn = $('btn-cycle-map');
    const ffBtn = $('btn-cycle-ff');

    if (NET.inRoom && latestRoom) {
      roomPill.classList.remove('hidden');
      $('ow-room-code').textContent = latestRoom.code;
      $('ow-online-tag').textContent = `房间 ${latestRoom.code} (${latestRoom.players.filter(Boolean).length}/4)`;
      leaveBtn.classList.remove('hidden');
      modeBtn.classList.add('hidden');
      mapBtn.disabled = !NET.isHost;
      ffBtn.disabled = !NET.isHost;
      if (NET.isHost) {
        playBtn.disabled = false;
        $('ow-play-label').textContent = '开始 4 人联机';
        $('ow-play-hint').textContent = `HOST · 房间 ${latestRoom.code}`;
      } else {
        playBtn.disabled = true;
        $('ow-play-label').textContent = '等待房主开始';
        $('ow-play-hint').textContent = `GUEST · 已在房间 ${latestRoom.code}`;
      }
      $('ow-status-line').textContent = `联机小队已就绪 · 房间码 ${latestRoom.code} · 复制链接邀请最多 4 人同屏开炸`;
    } else {
      roomPill.classList.add('hidden');
      leaveBtn.classList.add('hidden');
      modeBtn.classList.remove('hidden');
      mapBtn.disabled = false;
      ffBtn.disabled = false;
      playBtn.disabled = false;
      $('ow-online-tag').textContent = '创建 / 加入房间';
      $('ow-play-label').textContent = cfg.mode === 'coop' ? '本地双人出发' : '开始清剿';
      $('ow-play-hint').textContent = cfg.mode === 'coop' ? 'LOCAL CO-OP · 2P SAME KEYBOARD' : 'SOLO · 立即进入街区';
      $('ow-status-line').textContent = '余温街区 · 滑墙夹击 / 引信踢桶 / 折射轨道炮 / 热度抵押';
    }

    // Top-right 4-slot Overwatch Squad Bar
    const slotsEl = $('ow-slots');
    slotsEl.innerHTML = '';
    const nick = ($('inp-nick').value || '').trim() || '方块侠';
    for (let i = 0; i < 4; i++) {
      const hero = D.HEROES[i];
      const occupied = latestRoom ? latestRoom.players[i] : (i === 0 ? { slot: 1, name: nick, isHost: true } : null);
      const card = document.createElement('div');
      card.className = `ow-slot ${occupied ? '' : 'empty'}`;
      if (occupied) {
        card.innerHTML = `
          <div class="ow-slot-inner">
            <div class="ow-avatar">
              <div class="ow-a-head" style="background:${hero.skin};--visor:${hero.visor}"></div>
              <div class="ow-a-body" style="background:${hero.vest}"></div>
            </div>
            <div class="ow-slot-name">${occupied.name}</div>
            <div class="ow-slot-role">${latestRoom ? (occupied.isHost ? '★ 房主' : `P${i + 1}`) : '在线'}</div>
          </div>`;
      } else {
        card.innerHTML = `
          <div class="ow-slot-inner">
            <div class="ow-plus">+</div>
            <div class="ow-slot-name">邀请 P${i + 1}</div>
            <div class="ow-slot-role" style="color:#9aa3b0">联机位</div>
          </div>`;
        card.onclick = () => drawerEl.classList.toggle('hidden');
      }
      slotsEl.appendChild(card);
    }
  }

  // NET Event bindings
  NET.on('error', (msg) => showOnlineErr(typeof msg === 'string' ? msg : msg.msg));
  NET.on('ping', (ms) => { myPing = ms; });
  NET.on('joined', () => {
    hideOnlineErr();
    drawerEl.classList.add('hidden');
    state = 'menu';
    menuOv.classList.remove('hidden');
    renderMenuState();
  });
  NET.on('room', (room) => {
    latestRoom = room;
    cfg.map = room.cfg.map;
    cfg.ff = room.cfg.ff;
    if (state === 'menu') renderMenuState();
  });
  NET.on('start', (msg) => {
    cfg.map = msg.cfg.map;
    cfg.ff = msg.cfg.ff;
    cfg.mode = NET.isHost ? 'online_host' : 'online_guest';
    onlineRoster = msg.players;
    menuOv.classList.add('hidden');
    drawerEl.classList.add('hidden');
    endOv.classList.add('hidden');
    termOv.classList.add('hidden');
    hudEl.classList.remove('hidden');
    ctrlHintEl.classList.remove('hidden');
    resetRun(onlineRoster);
    state = 'play';
  });
  NET.on('input', (msg) => {
    const d = msg.d || {};
    remoteInputs[msg.slot] = d;
    const prev = remoteQueue[msg.slot] || {};
    remoteQueue[msg.slot] = {
      dash: prev.dash || d.dash,
      barrel: prev.barrel || d.barrel,
      wall: prev.wall || d.wall,
      detonate: prev.detonate || d.detonate,
      pressE: prev.pressE || d.pressE,
    };
  });
  NET.on('state', (msg) => applySnapshot(msg.d));
  NET.on('vote', (msg) => {
    termVotes[msg.slot] = msg.idx;
    if (state === 'terminal') {
      renderTerminalCards(currentTermChoices, cfg.mode === 'online_guest', mutPhase);
      if (mutPhase && cfg.mode === 'online_host' && players.every((pl) => termVotes[pl.id] !== undefined)) {
        resolveMutationVotes('全员已投');
      }
    }
  });
  NET.on('term_open', (msg) => {
    if (cfg.mode !== 'online_guest') return;
    state = 'terminal';
    mouse.down = false;
    termVotes = {};
    currentTermChoices = msg.choices;
    mutPhase = !!(msg.choices && msg.choices[0] && msg.choices[0].mutPhase);
    if (mutPhase) mutTimer = msg.heat || SYS.CFG.mutVoteSec;
    endOv.classList.add('hidden');
    hudEl.classList.remove('hidden');
    ctrlHintEl.classList.remove('hidden');
    termOv.classList.remove('hidden');
    $('term-kicker').textContent = mutPhase ? 'S2 · 尸潮进化（整队押注 · 2波生效）' : 'WAVE CLEAR · 热能终端';
    $('term-title').textContent = mutPhase ? `投票选择变异（${msg.heat}s）` : '选择一项规则改造';
    $('term-heat-val').textContent = mutPhase ? '免费' : msg.heat;
    $('btn-cashout').classList.add('hidden');
    $('btn-hold').classList.add('hidden');
    $('term-guest-note').classList.remove('hidden');
    renderTerminalCards(msg.choices, true, mutPhase);
  });
  NET.on('term_close', (msg) => {
    if (cfg.mode !== 'online_guest') return;
    termOv.classList.add('hidden');
    waveIdx = msg.waveIdx;
    activeMods = msg.mods || [];
    modSet = new Set(activeMods);
    state = 'play';
    if (msg.msg) showToast(msg.msg, 2.0, false);
  });
  NET.on('run_end', (msg) => endRun(msg.d.victory, msg.d));
  NET.on('back_lobby', () => {
    endOv.classList.add('hidden');
    hudEl.classList.add('hidden');
    ctrlHintEl.classList.add('hidden');
    menuOv.classList.remove('hidden');
    state = 'menu';
    renderMenuState();
  });
  NET.on('host_left', (msg) => {
    endOv.classList.add('hidden');
    termOv.classList.add('hidden');
    hudEl.classList.add('hidden');
    ctrlHintEl.classList.add('hidden');
    menuOv.classList.remove('hidden');
    state = 'menu';
    renderMenuState();
    showToast(msg.msg || '房主已断开', 3.0, false);
  });
  NET.on('peer_left', (msg) => {
    delete termVotes[msg.slot];
    players = players.filter((p) => p.id !== msg.slot);
    if (state === 'terminal' && mutPhase && cfg.mode === 'online_host') {
      renderTerminalCards(currentTermChoices, false, true);
      if (players.length > 0 && players.every((pl) => termVotes[pl.id] !== undefined)) resolveMutationVotes('剩余玩家已投');
    }
    showToast(`${msg.name || '队友'} 离开了房间`, 2.0);
  });
  NET.on('close', () => {
    if (NET.inRoom || cfg.mode === 'online_host' || cfg.mode === 'online_guest') {
      latestRoom = null;
      backToMenu();
      showOnlineErr('与联机服务器断开连接');
    }
  });

  // Left-nav button actions
  $('btn-play-main').onclick = () => {
    window.SFX.unlock();
    if (NET.inRoom) {
      if (NET.isHost) NET.startMatch();
    } else {
      beginOfflineGame();
    }
  };
  $('btn-open-online').onclick = () => {
    drawerEl.classList.toggle('hidden');
    hideOnlineErr();
  };
  $('btn-close-drawer').onclick = () => drawerEl.classList.add('hidden');
  const cycleMap = () => {
    if (NET.inRoom && !NET.isHost) return;
    cfg.map = cfg.map === 'store' ? 'subway' : 'store';
    if (NET.inRoom && NET.isHost) NET.updateCfg(cfg.map, cfg.ff);
    renderMenuState();
  };
  $('btn-cycle-map').onclick = cycleMap;
  $('ow-map-card').onclick = cycleMap;
  $('btn-cycle-mode').onclick = () => {
    if (NET.inRoom) return;
    cfg.mode = cfg.mode === 'solo' ? 'coop' : 'solo';
    renderMenuState();
  };
  $('btn-cycle-ff').onclick = () => {
    if (NET.inRoom && !NET.isHost) return;
    const i = (FF_ORDER.indexOf(cfg.ff) + 1) % FF_ORDER.length;
    cfg.ff = FF_ORDER[i];
    if (NET.inRoom && NET.isHost) NET.updateCfg(cfg.map, cfg.ff);
    renderMenuState();
  };
  $('btn-leave-room').onclick = () => {
    NET.leaveRoom();
    latestRoom = null;
    cfg.mode = 'solo';
    renderMenuState();
  };
  $('inp-nick').addEventListener('input', () => { if (!NET.inRoom) renderMenuState(); });

  $('btn-create-room').onclick = () => {
    window.SFX.unlock();
    const nick = ($('inp-nick').value || '').trim() || '方块侠';
    NET.createRoom(nick, cfg.map, cfg.ff);
  };
  $('btn-join-room').onclick = () => {
    window.SFX.unlock();
    const code = ($('inp-code').value || '').trim().toUpperCase();
    if (code.length < 4) { showOnlineErr('请输入 4 位房间码'); return; }
    const nick = ($('inp-nick').value || '').trim() || '方块队员';
    NET.joinRoom(code, nick);
  };
  $('btn-copy-invite').onclick = () => {
    const url = NET.inviteUrl();
    if (navigator.clipboard) navigator.clipboard.writeText(url).catch(() => {});
    showToast(`已复制邀请链接（房间 ${NET.roomCode}）`, 2.2, false);
  };
  $('btn-end-lobby').onclick = () => {
    if (NET.isHost) NET.backLobby();
    else { endOv.classList.add('hidden'); menuOv.classList.remove('hidden'); state = 'menu'; renderMenuState(); }
  };

  function beginOfflineGame() {
    window.SFX.unlock();
    if (cfg.mode === 'online_host' || cfg.mode === 'online_guest') cfg.mode = 'solo';
    menuOv.classList.add('hidden');
    drawerEl.classList.add('hidden');
    endOv.classList.add('hidden');
    pauseOv.classList.add('hidden');
    termOv.classList.add('hidden');
    hudEl.classList.remove('hidden');
    ctrlHintEl.classList.remove('hidden');
    resetRun();
    state = 'play';
  }

  function backToMenu() {
    state = 'menu';
    if (cfg.mode === 'online_host' || cfg.mode === 'online_guest') cfg.mode = 'solo';
    menuOv.classList.remove('hidden');
    endOv.classList.add('hidden');
    pauseOv.classList.add('hidden');
    termOv.classList.add('hidden');
    hudEl.classList.add('hidden');
    ctrlHintEl.classList.add('hidden');
    renderMenuState();
  }

  $('btn-retry').onclick = () => {
    if (cfg.mode === 'online_host') NET.startMatch();
    else beginOfflineGame();
  };
  $('btn-restart-pause').onclick = beginOfflineGame;
  $('btn-resume').onclick = () => { state = 'play'; pauseOv.classList.add('hidden'); };
  $('btn-menu-pause').onclick = backToMenu;
  $('btn-menu-end').onclick = () => { if (NET.inRoom) { NET.leaveRoom(); latestRoom = null; } backToMenu(); };
  $('btn-endless').onclick = () => {
    endless = true;
    mutPending = true;
    endOv.classList.add('hidden');
    hudEl.classList.remove('hidden');
    ctrlHintEl.classList.remove('hidden');
    openMutationPhase();
  };

  // Auto-open drawer if invite URL contains ?room=XXXX
  const urlRoom = new URLSearchParams(location.search).get('room');
  if (urlRoom) {
    $('inp-code').value = urlRoom.toUpperCase().slice(0, 4);
    drawerEl.classList.remove('hidden');
    showOnlineErr(`检测到邀请房间码 ${urlRoom.toUpperCase().slice(0, 4)}，点击【加入房间】即可！`);
  }

  renderMenuState();
  requestAnimationFrame(loop);
})();
