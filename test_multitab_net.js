/* T4 Extended Multi-Client Stress & Latency/Jitter Verification (1+1 & 1+3, ~100ms RTT) */
'use strict';
const assert = require('assert');
const SYS = require('./systems.js');

const URL = 'ws://127.0.0.1:4173/ws';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function createClient(rttMs = 0, jitterMs = 0) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    const msgs = [];
    const send = (obj) => {
      const delay = rttMs > 0 ? Math.max(0, (rttMs / 2) + (Math.random() * 2 - 1) * jitterMs) : 0;
      const raw = JSON.stringify(obj);
      if (delay > 0) setTimeout(() => { if (ws.readyState === 1) ws.send(raw); }, delay);
      else if (ws.readyState === 1) ws.send(raw);
    };
    ws.onopen = () => resolve({ ws, msgs, send, close: () => ws.close() });
    ws.onmessage = (e) => {
      const data = JSON.parse(e.data);
      const recvDelay = rttMs > 0 ? Math.max(0, (rttMs / 2) + (Math.random() * 2 - 1) * jitterMs) : 0;
      if (recvDelay > 0) setTimeout(() => msgs.push(data), recvDelay);
      else msgs.push(data);
    };
    ws.onerror = reject;
  });
}

async function runScenario(label, guestCount, ff, rttMs, jitterMs) {
  const host = await createClient(rttMs, jitterMs);
  const guests = [];
  for (let i = 0; i < guestCount; i++) guests.push(await createClient(rttMs, jitterMs));

  const waitFor = async (client, pred, timeoutMs = 2500) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeoutMs) {
      const hit = client.msgs.find(pred);
      if (hit) return hit;
      await wait(20);
    }
    throw new Error(`${label}: timeout waiting for message`);
  };

  // 1. Host creates room & changes config across all FF modes
  host.send({ type: 'create', name: 'HOST', map: 'store', ff });
  const joined = await waitFor(host, (m) => m.type === 'joined');
  const code = joined.code;

  // 2. Guests join & record their actual assigned slots (avoid race under RTT jitter)
  for (let i = 0; i < guests.length; i++) {
    guests[i].send({ type: 'join', code, name: `G${i + 2}` });
  }
  const guestSlots = [];
  for (const g of guests) {
    const gj = await waitFor(g, (m) => m.type === 'joined');
    guestSlots.push(gj.slot);
  }
  await waitFor(host, (m) => m.type === 'room' && m.players.filter(Boolean).length === guestCount + 1);
  // Check invite/cfg sync
  host.send({ type: 'cfg', map: 'subway', ff });
  for (const g of guests) {
    await waitFor(g, (m) => m.type === 'room' && m.cfg.map === 'subway' && m.cfg.ff === ff);
  }

  // 3. Start match & test rapid repeated actions + 20Hz state snapshots for 1.0s
  host.send({ type: 'start' });
  for (const c of [host, ...guests]) await waitFor(c, (m) => m.type === 'start');

  let sentBytes = 0;
  let hostInputsReceived = 0;
  let snapCount = 0;
  const startMs = Date.now();
  while (Date.now() - startMs < 1000) {
    // Guests stream 30Hz input including simultaneous dash/barrel/wall/detonate bursts
    for (let i = 0; i < guests.length; i++) {
      guests[i].send({
        type: 'input',
        d: { ix: i % 2 === 0 ? 1 : -1, iy: 0, mx: 600, my: 360, fire: true, slot: i % 2, dash: snapCount % 5 === 0, barrel: snapCount % 8 === 0, wall: snapCount % 10 === 0, detonate: false, pressE: false },
      });
    }
    // Host broadcasts realistic snapshot with Boss phase/armor + mutation + W9 railLine
    const snap = {
      type: 'state',
      d: {
        w: 5, en: 0, h: 185, mh: 220, sc: 4820 + snapCount * 10, pc: 0, jc: 0, ts: 'warn', tw: 1.5, tx: -320, tm: null,
        md: ['recoil_dash', 'prism_wall'], mut: 'M1', oil: 1, te: 2,
        rl: [[100, 120, 480, 120]], bti: [600, 360, 95],
        p: [host, ...guests].map((_, idx) => ({ i: idx + 1, n: idx === 0 ? 'HOST' : `G${idx + 1}`, x: 500 + idx * 40, y: 400, a: 0.2, hp: 100, sh: 40, d: 0, fl: 0, sl: ['pistol', 'shotgun'], as: 0, am: 14 })),
        e: [['boss', 600, 180, 34, 920, 1450, 0, 0, 2, 55, 42, 'fbwarn', 1.4], ['zombie', 300, 200, 14, 44, 44, 0, 0]],
        b: [[420, 310, 1, 0.35, 0.45, 0, 1]],
        wl: [[500, 300, 92, 26, 1, 1, 0]],
        bu: [[520, 310, '#ffd13b']], fb: [[600, 210, 11, '#ff3614']], fz: [], mm: [], pk: [[580, 290]], ev: [],
      },
    };
    sentBytes += Buffer.byteLength(JSON.stringify(snap));
    host.send(snap);
    snapCount++;
    await wait(50);
  }
  await wait(rttMs + 80);
  hostInputsReceived = host.msgs.filter((m) => m.type === 'input').length;
  const guestSnaps = guests.map((g) => g.msgs.filter((m) => m.type === 'state'));
  const minGuestSnaps = Math.min(...guestSnaps.map((a) => a.length));
  const lastSnap = guestSnaps[0][guestSnaps[0].length - 1];
  assert.ok(hostInputsReceived > 0, `${label}: host must receive guest inputs`);
  assert.ok(minGuestSnaps >= snapCount * 0.7, `${label}: guests received too few snaps (${minGuestSnaps}/${snapCount})`);
  assert.strictEqual(lastSnap.d.e[0][8], 2, `${label}: boss phase must sync`);
  assert.strictEqual(lastSnap.d.mut, 'M1', `${label}: mutation must sync`);

  // 4. Mutation term_open + changeable vote + tie + disconnect cleanup
  const choices = SYS.pickMutationChoices({ rng: SYS.createRng(99) }).map((c) => ({ ...c, mutPhase: true }));
  host.send({ type: 'term_open', choices, heat: 12 });
  await waitFor(guests[0], (m) => m.type === 'term_open' && m.choices[0].mutPhase);
  guests[0].send({ type: 'vote', idx: 0 });
  await wait(30);
  guests[0].send({ type: 'vote', idx: 1 }); // change vote
  await waitFor(host, (m) => m.type === 'vote' && m.slot === guestSlots[0] && m.idx === 1);
  host.send({ type: 'term_close', msg: '变异：M1', waveIdx: 2, mods: ['recoil_dash'] });
  await waitFor(guests[0], (m) => m.type === 'term_close' && m.waveIdx === 2);

  // 5. Mid-match disconnect of last guest if >=2 guests
  if (guests.length >= 2) {
    const bye = guests.pop();
    const byeSlot = guestSlots.pop();
    bye.close();
    await waitFor(host, (m) => m.type === 'peer_left' && m.slot === byeSlot);
  }

  // 6. Run end -> back_lobby -> restart loop check
  host.send({ type: 'run_end', d: { victory: true, score: 5000, maxHeat: 220, kills: 120, bestBlastKills: 14, hijackCount: 2, parryCount: 1, pinKillCount: 3, activeMods: ['recoil_dash'] } });
  await waitFor(guests[0], (m) => m.type === 'run_end' && m.d.victory === true);
  host.send({ type: 'back_lobby' });
  await waitFor(guests[0], (m) => m.type === 'back_lobby');

  [host, ...guests].forEach((c) => c.close());
  return {
    label,
    code,
    snapsSent: snapCount,
    minGuestSnaps,
    hostInputs: hostInputsReceived,
    avgSnapBytes: Math.round(sentBytes / snapCount),
    kbPerSec: +((sentBytes) / 1024).toFixed(2),
  };
}

(async () => {
  const results = [];
  results.push(await runScenario('1+1_LAN_off', 1, 'off', 0, 0));
  results.push(await runScenario('1+3_LAN_bounce', 3, 'bounce', 0, 0));
  results.push(await runScenario('1+3_100msRTT_jitter_hard', 3, 'hard', 100, 15));
  console.log('MULTITAB_NET_OK:');
  for (const r of results) console.log(JSON.stringify(r));
})().catch((e) => {
  console.error('MULTITAB_NET_FAIL:', e);
  process.exit(1);
});
