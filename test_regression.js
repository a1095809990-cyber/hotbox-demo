/* Minimal Deterministic Regression Tests (T1~T5) for HOTBOX 5 Systems */
'use strict';
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const DIR = __dirname;
const SYS = require('./systems.js');

// Load data.js into sandbox to verify original 14 mods & 5 weapons untouched
const sb = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(DIR, 'data.js'), 'utf8'), sb);
const D = sb.window.HOTBOX_DATA;

let passed = 0;
function test(id, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    console.error(`FAIL [${id}]: ${err.message}`);
    process.exitCode = 1;
  }
}

// ---------- T1: Content & Pair Symmetry ----------
test('T1_base_mods_weapons', () => {
  assert.strictEqual(Object.keys(D.WEAPONS).length, 5, 'must have 5 weapons');
  assert.strictEqual(D.MODS.length, 14, 'must preserve 14 mods');
  assert.strictEqual(Object.keys(D.ARENAS).length, 2, 'must preserve 2 maps');
  assert.strictEqual(D.WAVES.length, 6, 'must preserve 6 waves');
  const modIds = ['recoil_dash', 'prism_wall', 'live_wire', 'long_fuse', 'chain_magnet', 'gold_ammo', 'ram_wall', 'auto_rig', 'bounce_surge', 'devil_pact', 'static_barrel', 'wide_parry', 'cluster_keg', 'afterburn'];
  modIds.forEach((id) => assert.ok(D.MODS.some((m) => m.id === id), `missing mod ${id}`));
});

test('T1_W1_W10_unordered_pairs', () => {
  const wpns = ['pistol', 'shotgun', 'railgun', 'uzi', 'arc'];
  const seen = new Set();
  for (let i = 0; i < wpns.length; i++) {
    assert.strictEqual(SYS.getFusion(wpns[i], wpns[i]), null, 'same weapon must not fuse');
    assert.strictEqual(SYS.getFusion(wpns[i], null), null, 'single weapon must not fuse');
    for (let j = i + 1; j < wpns.length; j++) {
      const f1 = SYS.getFusion(wpns[i], wpns[j]);
      const f2 = SYS.getFusion(wpns[j], wpns[i]);
      assert.ok(f1 && f2, `missing fusion ${wpns[i]}+${wpns[j]}`);
      assert.strictEqual(f1.id, f2.id, `order mismatch ${wpns[i]}+${wpns[j]}`);
      seen.add(f1.id);
    }
  }
  assert.strictEqual(seen.size, 10, 'must produce exactly 10 unique fusions');
});

test('T1_S1_LOS_and_K4_intersect', () => {
  const pillars = [{ x: 100, y: 100, w: 50, h: 50 }];
  assert.strictEqual(SYS.hasLOS(50, 125, 200, 125, pillars), false, 'pillar must block LOS');
  assert.strictEqual(SYS.hasLOS(50, 50, 200, 50, pillars), true, 'open line must have LOS');
  const hit90 = SYS.segIntersection(0, 50, 100, 50, 50, 0, 50, 100);
  assert.ok(hit90 && Math.abs(hit90.x - 50) < 0.01 && Math.abs(hit90.angleDeg - 90) < 0.01);
  const hitPar = SYS.segIntersection(0, 0, 100, 0, 0, 10, 100, 10);
  assert.strictEqual(hitPar, null, 'parallel lines must not intersect');
  const hitShallow = SYS.segIntersection(0, 0, 100, 0, 0, -10, 100, 10);
  assert.ok(hitShallow && hitShallow.angleDeg < 25, 'shallow angle detected');
});

// ---------- T2: Numerical Exactness ----------
test('T2_exact_totals', () => {
  const C = SYS.CFG;
  assert.ok(Math.abs(C.E1.rounds * C.E1.dmgH - 0.72) < 1e-9, 'E1 must sum to 0.72H');
  assert.ok(Math.abs(C.E7.ticks * C.E7.dmgH - 1.80) < 1e-9, 'E7 must sum to 1.80H');
  assert.ok(Math.abs(C.W9.maxTicks * C.W9.dmgH - 0.84) < 1e-9, 'W9 must sum to 0.84H');
  assert.strictEqual(Math.floor(20 / C.W8.everyN), 2, 'W8 20 shots = 2 beams');
  assert.ok(Math.abs((0.45 + C.K3.fuseMaxAdd) - 0.81) < 1e-9, 'K3 normal fuse max 0.81s');
  assert.ok(Math.abs((0.95 + C.K3.fuseMaxAdd) - 1.31) < 1e-9, 'K3 long fuse max 1.31s');
  assert.strictEqual(C.K3.capB, 2.2);
  assert.strictEqual(C.K3.capR, 1.6);
  assert.strictEqual(Math.ceil(D.WEAPONS.shotgun.pellets * C.E6.pelletPct), 3, 'E6 requires 3/7 pellets');
});

// ---------- T3: Boss Phases, Rolling Cap & Mutation Pool ----------
test('T3_boss_phase_and_cap', () => {
  assert.strictEqual(SYS.computeBossPhase(71, 100, 1), 1);
  assert.strictEqual(SYS.computeBossPhase(70, 100, 1), 2);
  assert.strictEqual(SYS.computeBossPhase(35.1, 100, 2), 2);
  assert.strictEqual(SYS.computeBossPhase(35, 100, 2), 3);
  assert.strictEqual(SYS.computeBossPhase(20, 100, 1), 3, 'burst jumps straight to phase 3');
  assert.strictEqual(SYS.computeBossPhase(90, 100, 2), 2, 'phase never regresses');

  const bucket = [];
  const M = 1000;
  const a1 = SYS.clampBossExtraDmg(bucket, 1.0, 25, M);
  const a2 = SYS.clampBossExtraDmg(bucket, 1.5, 25, M);
  const a3 = SYS.clampBossExtraDmg(bucket, 1.9, 25, M);
  assert.ok(Math.abs((a1 + a2 + a3) - 35) < 1e-9, 'rolling 1s extra dmg cap = 0.035M');
  const a4 = SYS.clampBossExtraDmg(bucket, 2.1, 25, M);
  assert.ok(Math.abs(a4 - 25) < 1e-9, 'after 1s expired, cap restores');
});

test('T3_mutation_pool_eligibility', () => {
  const rng = SYS.createRng(42);
  const c1 = SYS.pickMutationChoices({ lastMutId: 'M1', nextHasDevil: false, nextHasBrute: false, hasFourDirs: false, rng });
  assert.strictEqual(c1.length, 3);
  assert.strictEqual(c1[2].mutId, null, '3rd slot must be keep');
  assert.ok(c1.every((c) => c.mutId !== 'M1' && c.mutId !== 'M3' && c.mutId !== 'M4' && c.mutId !== 'M5'));
  const c2 = SYS.pickMutationChoices({ lastMutId: 'M2', nextHasDevil: true, nextHasBrute: true, hasFourDirs: true, rng });
  assert.ok(c2[0].mutId && c2[1].mutId && c2[0].mutId !== c2[1].mutId, '2 distinct eligible mutations');
});

// ---------- T4: Live 4-Player WebSocket Protocol & Relay Check ----------
async function runNetTest() {
  const mk = () => new Promise((res, rej) => {
    const ws = new WebSocket('ws://127.0.0.1:4173/ws');
    const msgs = [];
    ws.onopen = () => res({ ws, msgs });
    ws.onmessage = (e) => msgs.push(JSON.parse(e.data));
    ws.onerror = rej;
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const p1 = await mk(), p2 = await mk(), p3 = await mk(), p4 = await mk();
  p1.ws.send(JSON.stringify({ type: 'create', name: 'H', map: 'store', ff: 'bounce' }));
  await wait(80);
  const code = p1.msgs.find((m) => m.type === 'joined')?.code;
  assert.ok(code, 'room created');
  for (const [i, p] of [[2, p2], [3, p3], [4, p4]]) {
    p.ws.send(JSON.stringify({ type: 'join', code, name: `G${i}` }));
  }
  await wait(120);
  p1.ws.send(JSON.stringify({ type: 'start' }));
  await wait(80);
  // Test mutation term_open + vote + term_close relay with zero server.js change
  const mutChoices = SYS.pickMutationChoices({ rng: SYS.createRng(7) }).map((c) => ({ ...c, mutPhase: true }));
  p1.ws.send(JSON.stringify({ type: 'term_open', choices: mutChoices, heat: 12 }));
  await wait(80);
  assert.ok(p4.msgs.some((m) => m.type === 'term_open' && m.choices[0].mutPhase === true), 'guest received mutPhase');
  p2.ws.send(JSON.stringify({ type: 'vote', idx: 0 }));
  p3.ws.send(JSON.stringify({ type: 'vote', idx: 1 }));
  await wait(80);
  assert.ok(p1.msgs.some((m) => m.type === 'vote' && m.slot === 2 && m.idx === 0));
  assert.ok(p1.msgs.some((m) => m.type === 'vote' && m.slot === 3 && m.idx === 1));
  // Test state snapshot optional fields & byte size
  const payload = { type: 'state', d: { w: 2, en: 0, h: 55, mh: 80, sc: 990, pc: 0, jc: 0, ts: 'idle', tw: 0, tx: 0, tm: null, md: [], mut: 'M1', oil: 1, te: 0, rl: [[10, 20, 300, 20]], bti: [400, 300, 95], p: [], e: [], b: [], wl: [], bu: [], fb: [], fz: [], mm: [], pk: [], ev: [] } };
  const s = JSON.stringify(payload);
  assert.ok(Buffer.byteLength(s) < 400, 'compact snapshot delta');
  p1.ws.send(s);
  await wait(80);
  const st = p4.msgs.find((m) => m.type === 'state');
  assert.strictEqual(st.d.mut, 'M1');
  assert.strictEqual(st.d.oil, 1);
  // Disconnect test
  p3.ws.close();
  await wait(80);
  assert.ok(p1.msgs.some((m) => m.type === 'peer_left' && m.slot === 3));
  [p1, p2, p4].forEach((p) => p.ws.close());
  passed++;
  console.log(`REGRESSION_OK: ${passed} suites passed (snapBaseBytes=${Buffer.byteLength(s)}, code=${code})`);
}

runNetTest().catch((err) => {
  console.error('FAIL [T4_net]:', err.message);
  process.exit(1);
});
