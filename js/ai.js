(function () {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;
  const WL = root.WL = root.WL || {};
  const D = WL.Data;
  const U = WL.Util;
  const Game = WL.Game;

  const AI = WL.AI = {};
  const ctx = { fid: -1, queue: [], budget: 0 };

  function ownedCities(state, fid) {
    return state.cities.filter(function (c) { return c.owner === fid; });
  }
  function ownedArmies(state, fid) {
    return state.armies.filter(function (a) { return a.faction === fid && !a.guard && a.mp > 0; });
  }

  function pickRecruit(state, city) {
    const f = state.factions[city.owner];
    if (!f) return 'militia';
    const weights = (D.DIFFICULTIES[state.difficulty] && D.DIFFICULTIES[state.difficulty].aiWeights) || { militia: 1, spearmen: 2, archers: 2, cavalry: 2 };
    const pool = Object.keys(weights);
    // simple choice by gold/turn
    let best = 'militia', bestScore = -1;
    pool.forEach(function (t) {
      const def = D.UNITS[t];
      if (!def || def.neutral) return;
      const cost = Game.unitCost(state, city.owner, t);
      const score = (weights[t] || 1) * (def.str + def.hp) / Math.max(1, cost);
      if (score > bestScore) { bestScore = score; best = t; }
    });
    return best;
  }

  AI.beginTurn = function (state, fid) {
    ctx.fid = fid;
    ctx.queue = [];
    ctx.budget = 40;
    // recruit
    ownedCities(state, fid).forEach(function (c) {
      if (!c.queue) c.queue = [];
      while (c.queue.length < 2) {
        c.queue.push(pickRecruit(state, c));
      }
    });
    // plan army moves
    ownedArmies(state, fid).forEach(function (a) { ctx.queue.push(a.id); });
  };

  function nearestTarget(state, army) {
    let best = null;
    // enemy cities first
    state.cities.forEach(function (c) {
      if (c.owner === army.faction) return;
      const d = U.cheb(army.x, army.y, c.x, c.y);
      const score = d - (c.owner < 0 ? 1 : 0);
      if (!best || score < best.score) best = { x: c.x, y: c.y, score: score };
    });
    // enemy armies
    state.armies.forEach(function (a) {
      if (a.faction === army.faction) return;
      if (a.faction === state.playerFaction && !Game.isVisible(state, a.x, a.y)) return;
      const d = U.cheb(army.x, army.y, a.x, a.y);
      if (!best || d < best.score) best = { x: a.x, y: a.y, score: d };
    });
    return best;
  }

  AI.step = function (state, fid) {
    if (state.winner || fid !== state.currentFaction) return { done: true };
    while (ctx.queue.length) {
      const id = ctx.queue.shift();
      const army = Game.armyById(state, id);
      if (!army || army.faction !== fid || army.mp <= 0) continue;
      const moves = Game.computeMoves(state, army);
      // pick reachable tile that gets closer to target
      const target = nearestTarget(state, army);
      let best = null;
      moves.dist.forEach(function (cost, k) {
        if (cost <= 0 || cost > army.mp) return;
        const x = k % state.w, y = Math.floor(k / state.w);
        const other = Game.armyAt(state, x, y);
        if (other && other.faction === fid) return;
        let score = 0;
        if (target) score -= U.cheb(x, y, target.x, target.y) * 10;
        // prefer attacks/captures
        if (other && other.faction !== fid) score += 50;
        const city = Game.cityAt(state, x, y);
        if (city && city.owner !== fid) score += 60;
        if (city && city.owner === -1) score += 10;
        // small randomness
        score += Math.random() * 2;
        if (!best || score > best.score) best = { x: x, y: y, score: score, cost: cost };
      });
      if (!best) continue;
      const from = { x: army.x, y: army.y };
      const fromVisible = Game.isVisible(state, from.x, from.y);
      const res = Game.moveArmy(state, army, best.x, best.y);
      if (res && res.ok) {
        if (state.armies.indexOf(army) >= 0 && army.mp > 0) ctx.queue.unshift(id);
        return { done: false, battle: res.battle || null, moved: true, path: res.path || null, armyId: id, from: from, to: { x: army.x, y: army.y }, fromVisible: fromVisible };
      }
      continue;
    }
    return { done: true };
  };
})();
