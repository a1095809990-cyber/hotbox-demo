/* HOTBOX 五大系统集中配置与纯逻辑判定 (S1~S5 + 01 统一单位)
 * 兼顾浏览器 (window.HOTBOX_SYS) 与 Node 回归测试 (module.exports)
 * 美术与联机架构冻结：零新资源、零 server.js 改动
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HOTBOX_SYS = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const CFG = {
    // 01 基准（运行时由 getUnits 动态读取，此处仅作默认值说明）
    baseBarrelDmg: 155,
    baseBarrelRadius: 132,
    basePistolDmg: 28,
    basePlayerHp: 100,

    // S1 环境互动
    E1: { dur: 2.4, interval: 0.4, rounds: 6, radiusU: 3, targets: 3, dmgH: 0.12 },
    E2: { minEachV: 0.6, minCloseV: 1.8, brutePct: 0.45, waveRadiusU: 3, waveDmgH: 0.6, waveKnockU: 1.5, cd: 0.6 },
    E3: { contactDur: 0.4, oilDur: 8.0, burnDur: 4.0, tickInterval: 0.5, dmgH: 0.22, playerDmg: 6 },
    E4: { dur: 4.0, pellets: 5, arcDeg: 60, rangeU: 7, speedV: 2.0, dmgH: 0.55, maxHits: 2 },
    E5: { sweepLenU: 4.0, dur: 0.3, samples: 3, maxDmgH: 0.65 },
    E6: { maxDistU: 3.0, pelletPct: 0.4, centerB: 0.65, radiusR: 0.7, shrapnel: 7, arcDeg: 70, rangeU: 6, dmgH: 0.32, maxHits: 3 },
    E7: { warnDur: 0.5, dur: 5.0, interval: 0.5, ticks: 9, dmgH: 0.2, stunDur: 0.35 },

    // S2 尸潮进化
    mutVoteSec: 12,
    M1: { everyN: 4, delay: 0.35, count: 2, hpH: 0.25, speedMult: 1.25, dmgMult: 0.5, maxAlive: 12, ricoRangeU: 4, ricoPct: 0.5, ricoCapH: 0.5, ricoCd: 0.25 },
    M2: { everyN: 3, minU: 3, maxU: 7, windup: 0.45, speedMult: 2.8, dur: 0.65, recover: 0.5, cd: 5.0, dashGap: 0.2 },
    M3: { everyN: 2, speedKeep: 0.8, maxLife: 1.5, sideDeg: 20, sideDmgMult: 0.45, sideLife: 1.2 },
    M4: { distU: 1.5, windup: 0.6, pushV: 1.3, cd: 4.0, baseRamH: 0.5, ramMult: 2.0 },
    M5: { minPlayerU: 4, warnDur: 1.0, maxSentries: 2, stillDur: 0.6, rebindCd: 1.0, fireInterval: 0.6, rangeU: 7, dmgH: 0.28 },

    // S3 双武器融合
    W1: { killMinU: 4, maxStack: 2, triggerMaxU: 2, arcDeg: 50, pellets: 5, dmgH: 0.18, rangeU: 3, maxHits: 3, cd: 0.8 },
    W2: { markDur: 4.0, maxDistU: 7, dmgH: 0.85, cd: 1.5 },
    W3: { hitsReq: 5, gapMax: 0.65, window: 3.0, extraPierce: 2, cd: 1.5 },
    W4: { markDur: 3.0, maxMarks: 4, radiusU: 3, chains: 3, dmgH: 0.38, stun: 0.25, cd: 1.0 },
    W5: { maxReflectPellets: 6, remRangeU: 4, dmgKeep: 0.65, maxHitsPerEnemy: 3 },
    W6: { hitsReq: 8, maxStack: 2, arcDeg: 60, rangeU: 4, maxTargets: 6, pushU: 2, dmgH: 0.25, wallDmgH: 0.5, cd: 0.8 },
    W7: { minEnemies: 2, maxChain: 5, hopU: 4, dmgH: 0.35, stun: 0.18, cd: 0.9 },
    W8: { everyN: 10, gapMax: 0.45, dmgH: 0.55, rangeU: 10, pierce: 4, bounce: 1 },
    W9: { maxLenU: 12, dur: 3.0, widthU: 0.8, interval: 0.5, maxTicks: 6, dmgH: 0.14 },
    W10: { maxStacks: 6, decay: 2.0, radiusU: 3, extraTargets: 4, dmgH: 0.52, cd: 0.8 },

    // S4 Boss 屠夫恶魔
    boss: {
      p2Ratio: 0.70, p3Ratio: 0.35, phaseWarn: 0.8,
      volleyDedup: 0.35,
      extraDmgCapPerSecM: 0.035,
      stunImmuneAfter: 3.0,
      B1: { chase: 2.5, warn: 1.0, speedV: 2.2, maxU: 10, wallStun: 3.0, stunVuln: 1.25, missPause: 0.75, fbWarn: 0.65, fbDeg: 18, rest: 1.5 },
      B2: { armorEachM: 0.045, frontDeg: 120, hpRatio: 0.2, armorRatio: 0.8, breakBonusM: 0.02, wallPushMinV: 1.2, bothStun: 2.0, chase: 2.0, fbWarn: 0.7, fbDeg: 24, gap: 1.0, chargeWarn: 0.85, maxU: 11, rest: 1.2, wallStun: 1.8 },
      B3: { grabU: 8, lock: 0.75, flight: 0.8, hijackBonusM: 0.03, w1: 0.8, w2: 0.65, turn: 0.6, maxU: 9, speedV: 2.5, chargeMult: 0.9, wallStun: 1.5, rest: 1.5 },
      B4: { trainDmgM: 0.15, trainStun: 2.5, trainMax: 2, trainLateM: 0.025, puddleSec: 1.0, puddleDmgM: 0.075, puddleStun: 1.25, puddleMax: 2 },
    },

    // S5 合作技
    K1: { window: 0.24, maxDistU: 2.5, maxAngDeg: 25, extraU: 4, dur: 0.28, widthU: 1.2, maxHits: 6, dmgH: 0.8, knockU: 1.0, cd: 6.0 },
    K2: { window: 2.0, speedMult: 1.5, maxSpeedV: 2.8, dur: 0.9, widthU: 0.6, dmgH: 0.55, stun: 0.45, cd: 3.0 },
    K3: { window: 2.0, maxStacks: 3, dmgPerStack: 0.2, radPerStack: 0.1, fuseAdd: 0.12, fuseMaxAdd: 0.36, capB: 2.2, capR: 1.6 },
    K4: { window: 0.18, minAngDeg: 25, minMuzzleU: 1.0, radiusU: 2.4, dmgH: 1.25, stun: 0.3, cd: 2.0 },
    K5: { window: 1.2, brutePct: 0.75, radiusU: 4.5, dmgH: 1.1, knockU: 2.0 },
    K6: { inputWindow: 0.4, maxAngDeg: 60, lowHpRatio: 0.35, crowdCount: 5, crowdU: 2.5, dashAngDeg: 35, shiftU: 2.0, immuneDur: 0.55, cd: 10.0 },
    safeLookahead: 0.6,
    safeMinU: 0.5,
  };

  // All 10 unordered weapon fusions (S3)
  const FUSIONS = {
    'pistol+shotgun': { id: 'W1', name: '口袋霰弹', desc: '手枪远杀(≥4U)存弹，近命中(≤2U)喷5丸扇射' },
    'pistol+railgun': { id: 'W2', name: '定位跳射', desc: '手枪标记4秒，轨道反射点(≤7U)补射0.85H细束' },
    'pistol+uzi': { id: 'W3', name: '快拔', desc: '乌兹同敌连中5发，手枪首发穿2敌并额外加伤' },
    'arc+pistol': { id: 'W4', name: '断路器', desc: '电弧标导电，手枪点中触发3敌连锁定身电击' },
    'railgun+shotgun': { id: 'W5', name: '棱镜散射', desc: '霰弹最多6丸碰墙镜反一次，余伤65%' },
    'shotgun+uzi': { id: 'W6', name: '压缩风箱', desc: '乌兹每8命中存1格，霰弹附带击退冲击扇' },
    'arc+shotgun': { id: 'W7', name: '雷暴', desc: '霰弹命中≥2敌时在被命中者间串联最多5敌电击' },
    'railgun+uzi': { id: 'W8', name: '十发一线', desc: '乌兹连射第10/20/30发额外射出微型穿透轨道' },
    'arc+railgun': { id: 'W9', name: '高压走廊', desc: '轨道主束前12U留电3秒，最多6跳0.84H' },
    'arc+uzi': { id: 'W10', name: '静电仓', desc: '乌兹叠满6层引爆静电，电弧主束可提前引爆' },
  };

  // All 5 wave-level mutations (S2)
  const MUTATIONS = [
    { id: 'M1', name: '裂殖 / 跳弹', cost: '每第4只白大褂死后分裂2只幼体', gain: '直接击杀向4U内补射50%跳弹(≤0.5H)' },
    { id: 'M2', name: '暴走 / 双滑', cost: '每第3只白大褂会停顿冲锋', gain: 'Space滑步变为2格储备(间隔0.2s)' },
    { id: 'M3', name: '弹火 / 三返', cost: '恶魔每第2发火球撞墙弹1次', gain: 'PARRY额外向±20°返2枚副球' },
    { id: 'M4', name: '破阵 / 重墙', cost: '重装会停顿推己方铁皮墙', gain: '玩家推墙冲撞伤害×2' },
    { id: 'M5', name: '合围 / 双哨', cost: '小怪按东南西北四向轮转预警刷新', gain: '静止最久的两面墙自动变为哨戒枪' },
  ];

  function pairKey(a, b) {
    if (!a || !b || a === b) return '';
    return a < b ? `${a}+${b}` : `${b}+${a}`;
  }

  function getFusion(a, b) {
    const k = pairKey(a, b);
    return k && FUSIONS[k] ? FUSIONS[k] : null;
  }

  function createRng(seed) {
    let s = (seed >>> 0) || 0x12345678;
    return () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function normAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function angleDiff(a, b) {
    return Math.abs(normAngle(a - b));
  }

  function segIntersectsRect(x1, y1, x2, y2, r) {
    let t0 = 0, t1 = 1;
    const dx = x2 - x1, dy = y2 - y1;
    const checks = [
      [-dx, x1 - r.x], [dx, r.x + r.w - x1],
      [-dy, y1 - r.y], [dy, r.y + r.h - y1],
    ];
    for (const [p, q] of checks) {
      if (Math.abs(p) < 1e-8) {
        if (q < 0) return false;
      } else {
        const t = q / p;
        if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
        else { if (t < t0) return false; if (t < t1) t1 = t; }
      }
    }
    return t0 <= t1;
  }

  function hasLOS(x1, y1, x2, y2, pillars, walls) {
    for (let i = 0; i < pillars.length; i++) {
      if (segIntersectsRect(x1, y1, x2, y2, pillars[i])) return false;
    }
    if (walls) {
      for (let i = 0; i < walls.length; i++) {
        if (segIntersectsRect(x1, y1, x2, y2, walls[i])) return false;
      }
    }
    return true;
  }

  function segIntersection(x1, y1, x2, y2, x3, y3, x4, y4) {
    const rdx = x2 - x1, rdy = y2 - y1;
    const sdx = x4 - x3, sdy = y4 - y3;
    const denom = rdx * sdy - rdy * sdx;
    if (Math.abs(denom) < 1e-6) return null;
    const t = ((x3 - x1) * sdy - (y3 - y1) * sdx) / denom;
    const u = ((x3 - x1) * rdy - (y3 - y1) * rdx) / denom;
    if (t < 0 || t > 1 || u < 0 || u > 1) return null;
    const rlen = Math.hypot(rdx, rdy);
    const slen = Math.hypot(sdx, sdy);
    if (rlen < 1e-3 || slen < 1e-3) return null;
    const cosA = Math.min(1, Math.abs((rdx * sdx + rdy * sdy) / (rlen * slen)));
    const angleDeg = Math.acos(cosA) * (180 / Math.PI);
    return { x: x1 + rdx * t, y: y1 + rdy * t, t, u, angleDeg };
  }

  function pointToSegDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-6) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  // Boss phase strictly non-regressing (1 -> 2 -> 3)
  function computeBossPhase(hp, maxHp, prevPhase) {
    const ratio = maxHp > 0 ? hp / maxHp : 0;
    let p = 1;
    if (ratio <= CFG.boss.p3Ratio) p = 3;
    else if (ratio <= CFG.boss.p2Ratio) p = 2;
    return Math.max(prevPhase || 1, p);
  }

  // Rolling 1-second extra damage cap on Boss (0.035M per rolling second)
  function clampBossExtraDmg(bucket, now, rawDmg, maxHp) {
    const cap = maxHp * CFG.boss.extraDmgCapPerSecM;
    while (bucket.length > 0 && now - bucket[0].t > 1.0) bucket.shift();
    let used = 0;
    for (let i = 0; i < bucket.length; i++) used += bucket[i].d;
    const allow = Math.max(0, Math.min(rawDmg, cap - used));
    if (allow > 0) bucket.push({ t: now, d: allow });
    return allow;
  }

  // Pick 2 eligible mutations + "keep" card
  function pickMutationChoices(opts) {
    const {
      lastMutId = null,
      nextHasDevil = true,
      nextHasBrute = true,
      hasFourDirs = true,
      rng = Math.random,
    } = opts || {};
    const eligible = MUTATIONS.filter((m) => {
      if (m.id === lastMutId) return false;
      if (m.id === 'M3' && !nextHasDevil) return false;
      if (m.id === 'M4' && !nextHasBrute) return false;
      if (m.id === 'M5' && !hasFourDirs) return false;
      return true;
    });
    const pool = [...eligible];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
    }
    const cards = [];
    for (let i = 0; i < 2; i++) {
      if (pool[i]) {
        const m = pool[i];
        cards.push({
          kind: 'mut',
          mutId: m.id,
          name: `变异：${m.name}`,
          tag: '队伍押注 · 2波生效',
          cost: 0,
          tier: 'contra',
          desc: `代价：${m.cost}。\n收益：${m.gain}。`,
        });
      } else {
        cards.push({
          kind: 'mut_na',
          mutId: null,
          name: '暂无可用变异',
          tag: '条件不足',
          cost: 0,
          tier: 'std',
          disabled: true,
          desc: '当前地图或后两波怪物构成不满足额外变异条件。',
        });
      }
    }
    cards.push({
      kind: 'mut',
      mutId: null,
      name: '维持原状',
      tag: '保守选择',
      cost: 0,
      tier: 'gold',
      desc: '接下来两波不施加任何变异代价与收益。',
    });
    return cards;
  }

  return {
    CFG,
    FUSIONS,
    MUTATIONS,
    pairKey,
    getFusion,
    createRng,
    normAngle,
    angleDiff,
    segIntersectsRect,
    hasLOS,
    segIntersection,
    pointToSegDist,
    computeBossPhase,
    clampBossExtraDmg,
    pickMutationChoices,
  };
});
