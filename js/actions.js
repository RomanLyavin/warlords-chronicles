(function () {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;
  const WL = root.WL = root.WL || {};
  const D = WL.Data;
  const U = WL.Util;
  const Game = WL.Game;

  function key(x, y, w) { return y * w + x; }
  function inBounds(state, x, y) { return x >= 0 && y >= 0 && x < state.w && y < state.h; }
  function tile(state, x, y) { return state.tiles[y * state.w + x]; }
  function passable(state, x, y) { return inBounds(state, x, y) && D.TERRAIN[tile(state, x, y).t].passable; }
  function roadAt(state, x, y) { return inBounds(state, x, y) && !!tile(state, x, y).road; }

  function stepCost(state, fx, fy, tx, ty) {
    if (!passable(state, tx, ty)) return Infinity;
    const diag = (fx !== tx && fy !== ty);
    const fromRoad = roadAt(state, fx, fy);
    const toRoad = roadAt(state, tx, ty);
    if (fromRoad && toRoad) return 1; // road move, including diagonal
    const base = D.TERRAIN[tile(state, tx, ty).t].cost;
    if (!diag) return base;
    return Math.round(base * 1.5); // diagonal on non-road terrain
  }

  Game.tileName = function (state, x, y) {
    const city = Game.cityAt(state, x, y);
    if (city) return city.name;
    const site = Game.siteAt(state, x, y);
    if (site) {
      if (site.kind === 'ruin') return 'Руины';
      if (site.kind === 'temple') return 'Храм';
      if (site.kind === 'mine') return 'Рудник';
      return 'Объект';
    }
    const t = tile(state, x, y);
    return D.TERRAIN[t.t].name + (t.road ? ', дорога' : '');
  };

  Game.tileTooltip = function (state, x, y) {
    if (!Game.isExplored(state, x, y)) return 'Неизведанная земля';
    const parts = [Game.tileName(state, x, y)];
    const city = Game.cityAt(state, x, y);
    if (city) {
      parts.push(city.owner >= 0 ? Game.factionName(state, city.owner) : 'Нейтральный');
      parts.push('Доход: ' + D.CITY_TIERS[city.tier].income);
    }
    const army = Game.armyAt(state, x, y);
    if (army && (army.faction === state.playerFaction || Game.isVisible(state, x, y))) {
      parts.push(Game.factionName(state, army.faction) + ': ' + army.units.length + ' отр.');
      if (army.hero) parts.push('Герой: ' + army.hero.name);
    }
    const t = tile(state, x, y);
    parts.push('Местность: ' + (D.TERRAIN[t.t].passable ? D.TERRAIN[t.t].cost + ' ОД' : 'непроходимо'));
    return parts.join('\n');
  };

  Game.isHostile = function (state, army, x, y) {
    if (!army) return false;
    const other = Game.armyAt(state, x, y);
    if (other && other.faction !== army.faction) return true;
    const city = Game.cityAt(state, x, y);
    if (city && city.owner !== army.faction) return true;
    return false;
  };

  Game.computeMoves = function (state, army) {
    const dist = new Map();
    const prev = new Map();
    const w = state.w;
    const start = key(army.x, army.y, w);
    dist.set(start, 0);
    const pq = [{ x: army.x, y: army.y, c: 0 }];
    const dirs = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
    while (pq.length) {
      pq.sort(function (a, b) { return a.c - b.c; });
      const cur = pq.shift();
      const ck = key(cur.x, cur.y, w);
      if (cur.c !== (dist.has(ck) ? dist.get(ck) : Infinity)) continue;
      for (let i = 0; i < dirs.length; i++) {
        const nx = cur.x + dirs[i][0], ny = cur.y + dirs[i][1];
        if (!passable(state, nx, ny)) continue;
        const nc = cur.c + stepCost(state, cur.x, cur.y, nx, ny);
        if (nc > army.mp + 99) continue;
        const nk = key(nx, ny, w);
        const old = dist.has(nk) ? dist.get(nk) : Infinity;
        const blocker = Game.armyAt(state, nx, ny);
        if (nc < old) {
          dist.set(nk, nc);
          prev.set(nk, ck);
          // cannot pass through enemy army; can enter it (attack) but not expand
          if (blocker && blocker.faction !== army.faction) continue;
          // cannot pass through friendly army stack
          if (blocker && blocker.faction === army.faction && !(nx === army.x && ny === army.y)) continue;
          pq.push({ x: nx, y: ny, c: nc });
        }
      }
    }
    return { dist: dist, prev: prev };
  };

  Game.pathTo = function (movesRes, x, y) {
    if (!movesRes) return null;
    const state = WL.UI ? WL.UI.state : null;
    if (!state) return null;
    const endK = key(x, y, state.w);
    if (!movesRes.dist.has(endK)) return null;
    const out = [];
    let cur = endK;
    let guard = 0;
    while (cur != null && guard++ < 10000) {
      const cx = cur % state.w;
      const cy = Math.floor(cur / state.w);
      out.push({ x: cx, y: cy });
      if (!movesRes.prev.has(cur)) break;
      cur = movesRes.prev.get(cur);
    }
    out.reverse();
    return out;
  };

  Game.partialRoute = function (state, army, tx, ty, movesRes) {
    const mr = movesRes || Game.computeMoves(state, army);
    const targetK = key(tx, ty, state.w);
    if (!mr.dist.has(targetK)) return { ok: false, error: 'Клетка недостижима.' };
    const path = Game.pathTo(mr, tx, ty) || [];
    let best = null;
    for (let i = 1; i < path.length; i++) {
      const p = path[i];
      const k = key(p.x, p.y, state.w);
      const cost = mr.dist.get(k);
      if (cost == null || cost > army.mp) break;
      if (Game.isHostile(state, army, p.x, p.y)) break;
      const other = Game.armyAt(state, p.x, p.y);
      const city = Game.cityAt(state, p.x, p.y);
      const site = Game.siteAt(state, p.x, p.y);
      if (other && other.faction === army.faction) continue; // can't stop on friendly stack (merge handled elsewhere)
      if (city) continue; // don't auto-stop on city in partial move
      if (site) continue;
      best = { x: p.x, y: p.y, cost: cost };
    }
    if (!best) return { ok: false, error: 'Не хватает очков движения.', fullCost: mr.dist.get(targetK) };
    return { ok: true, partial: true, x: best.x, y: best.y, cost: best.cost, fullCost: mr.dist.get(targetK), path: Game.pathTo(mr, best.x, best.y) };
  };

  function captureCity(state, city, factionId) {
    const prevOwner = city.owner;
    city.owner = factionId;
    if (city.queue) city.queue = [];
    city.prodAcc = 0;
    state.stats = state.stats || {};
    state.stats.captured = (state.stats.captured || 0) + (factionId === state.playerFaction ? 1 : 0);
    Game.log(state, Game.factionName(state, factionId) + ' захватывает город ' + city.name + '.', 'capture', factionId);
    if (state.log.length) state.log[state.log.length - 1].attackedPlayer = (prevOwner === state.playerFaction && factionId !== state.playerFaction);
    if (prevOwner >= 0) Game.checkFactionAlive(state, prevOwner);
    Game.recomputeFog(state);
    Game.checkVictory(state);
    return { prevOwner: prevOwner };
  }
  Game.captureCity = function (state, city, factionId, army) { return captureCity(state, city, factionId); };

  function canStack(army, extra) { return (army.units.length + (extra || 0)) <= 8; }

  Game.isUndoableMove = function (res) {
    return !!(res && res.ok && !res.battle && !res.captured && !res.reward && !res.merged);
  };

  Game.moveArmy = function (state, army, x, y) {
    if (!state || !army) return { ok: false, error: 'Нет отряда.' };
    if (state.currentFaction !== army.faction) return { ok: false, error: 'Сейчас не ваш ход.' };
    if (army.mp <= 0) return { ok: false, error: 'Нет очков движения.' };
    if (!inBounds(state, x, y)) return { ok: false, error: 'Вне карты.' };
    if (x === army.x && y === army.y) return { ok: false, error: 'Отряд уже здесь.' };
    if (!passable(state, x, y)) return { ok: false, error: 'Сюда нельзя пройти.' };
    const moves = Game.computeMoves(state, army);
    const k = key(x, y, state.w);
    if (!moves.dist.has(k)) return { ok: false, error: 'Недостижимо.' };
    const cost = moves.dist.get(k);
    if (cost > army.mp) return { ok: false, error: 'Не хватает очков движения.' };
    const path = Game.pathTo(moves, x, y) || [{ x: army.x, y: army.y }, { x: x, y: y }];
    const defender = Game.armyAt(state, x, y);
    const city = Game.cityAt(state, x, y);

    if (defender && defender.faction !== army.faction) {
      const battle = Game.battle(state, army, defender, { x: x, y: y });
      army.mp = Math.max(0, army.mp - cost);
      let captured = null;
      if (battle.winner === 'atk' && city && city.owner !== army.faction) {
        captureCity(state, city, army.faction);
        captured = city;
      }
      if (battle.winner === 'atk') {
        if (state.armies.indexOf(army) >= 0) { army.x = x; army.y = y; }
      }
      Game.recomputeFog(state);
      Game.checkVictory(state);
      return { ok: true, battle: battle, captured: captured, path: path, cost: cost };
    }

    if (defender && defender.faction === army.faction) {
      if (defender === army) return { ok: false, error: 'Отряд уже здесь.' };
      if (!canStack(defender, army.units.length) || (army.hero && defender.hero)) {
        return { ok: false, error: 'Нельзя объединить отряды.' };
      }
      while (army.units.length && defender.units.length < 8) defender.units.push(army.units.shift());
      if (army.hero && !defender.hero) { defender.hero = army.hero; army.hero = null; }
      defender.mp = Math.min(defender.mp, Math.max(0, army.mp - cost));
      Game.removeArmy(state, army);
      Game.recomputeFog(state);
      return { ok: true, merged: true, into: defender, path: path, cost: cost };
    }

    army.x = x; army.y = y; army.mp = Math.max(0, army.mp - cost);
    let captured = null;
    if (city && city.owner !== army.faction) {
      captureCity(state, city, army.faction);
      captured = city;
    }
    const site = Game.siteAt(state, x, y);
    let reward = null;
    if (site && site.kind === 'mine') {
      if (site.owner !== army.faction) {
        site.owner = army.faction;
        Game.log(state, Game.factionName(state, army.faction) + ' занимает рудник.', 'capture', army.faction);
      }
    } else if (site && site.kind === 'ruin' && !site.cleared) {
      if (army.hero) {
        site.cleared = true;
        const roll = Math.random();
        if (roll < 0.4) { const gold = 30 + Math.floor(Math.random() * 40); state.factions[army.faction].gold += gold; reward = { text: 'Руины: найдено золото +' + gold + '.' }; Game.log(state, reward.text, 'reward', army.faction); }
        else if (roll < 0.7) { Game.grantXp(state, army, 40, 'ruin'); reward = { text: 'Руины: герой получил опыт.' }; Game.log(state, reward.text, 'reward', army.faction); }
        else { const g = state.factions[army.faction]; g.gold += 20; reward = { text: 'Руины: старые карты и немного золота (+20).' }; Game.log(state, reward.text, 'reward', army.faction); }
      } else {
        reward = { text: 'Руины можно обыскать только героем.' };
      }
    } else if (site && site.kind === 'temple' && !site.cleared) {
      if (army.hero) {
        site.cleared = true;
        Game.grantXp(state, army, 30, 'temple');
        army.units.forEach(function (u) { u.hp = Game.unitMaxHp(state, army.faction, u.type); });
        reward = { text: 'Храм: войска исцелены, герой получил опыт.' };
        Game.log(state, reward.text, 'reward', army.faction);
      } else {
        reward = { text: 'Храм благословляет только отряд с героем.' };
      }
    }
    Game.recomputeFog(state);
    Game.checkVictory(state);
    return { ok: true, battle: null, captured: captured, path: path, cost: cost, reward: reward };
  };

  Game.enqueue = function (state, city, type) {
    if (!city || city.owner !== state.playerFaction) return { ok: false, error: 'Это не ваш город.' };
    if (!D.UNITS[type] || D.UNITS[type].neutral) return { ok: false, error: 'Неизвестный тип войска.' };
    if (!city.queue) city.queue = [];
    if (city.queue.length >= 5) return { ok: false, error: 'Очередь заполнена (макс. 5).' };
    city.queue.push(type);
    return { ok: true };
  };

  Game.dequeue = function (state, city, index) {
    if (!city || !city.queue) return;
    if (index >= 0 && index < city.queue.length) city.queue.splice(index, 1);
  };

  Game.rushCost = function (state, city) {
    if (!city || !city.queue || !city.queue.length) return 0;
    const cost = Game.unitCost(state, city.owner, city.queue[0]);
    return Math.max(10, cost - (city.prodAcc || 0));
  };

  Game.rush = function (state, city) {
    if (!city || city.owner !== state.playerFaction) return { ok: false, error: 'Это не ваш город.' };
    if (!city.queue || !city.queue.length) return { ok: false, error: 'Очередь пуста.' };
    const cost = Game.rushCost(state, city);
    const f = state.factions[city.owner];
    if (!f || f.gold < cost) return { ok: false, error: 'Недостаточно золота.' };
    f.gold -= cost;
    city.prodAcc = Game.unitCost(state, city.owner, city.queue[0]);
    Game.produceCity(state, city);
    return { ok: true };
  };

  Game.heroCostFor = function (state, factionId) {
    const heroes = state.armies.filter(function (a) { return a.faction === factionId && a.hero; }).length;
    const f = state.factions[factionId];
    const base = 120 + heroes * 60;
    const mult = D.FACTIONS[f.key].bonus.heroCost || 1;
    return Math.round(base * mult);
  };

  Game.recruitHero = function (state, city) {
    if (!city || city.owner !== state.playerFaction) return { ok: false, error: 'Это не ваш город.' };
    const army = Game.armyAt(state, city.x, city.y);
    if (!army || army.faction !== city.owner) return { ok: false, error: 'В городе нужен свой отряд.' };
    if (army.hero) return { ok: false, error: 'В этом отряде уже есть герой.' };
    const cost = Game.heroCostFor(state, city.owner);
    const f = state.factions[city.owner];
    if (f.gold < cost) return { ok: false, error: 'Нужно ' + cost + ' золота.' };
    const hero = Game.makeHero(state, city.owner);
    if (!hero) return { ok: false, error: 'Не удалось нанять героя.' };
    f.gold -= cost;
    army.hero = hero;
    Game.log(state, 'Герой ' + hero.name + ' присоединился к ' + f.name + '.', 'reward', city.owner);
    Game.recomputeFog(state);
    return { ok: true, hero: hero };
  };

  Game.produceCity = function (state, city) {
    if (!city || city.owner < 0) return;
    if (!city.queue) city.queue = [];
    while (city.queue.length) {
      const type = city.queue[0];
      const cost = Game.unitCost(state, city.owner, type);
      if ((city.prodAcc || 0) < cost) break;
      let army = Game.armyAt(state, city.x, city.y);
      if (!army) {
        army = Game.addArmy(state, city.owner, city.x, city.y, [], { guard: false });
      }
      if (army.faction !== city.owner) break;
      if (army.units.length >= 8) { city.prodAcc = cost; break; }
      army.units.push({ type: type, hp: Game.unitMaxHp(state, city.owner, type) });
      city.prodAcc -= cost;
      city.queue.shift();
      Game.log(state, city.name + ': готов отряд ' + Game.unitName(state, city.owner, type) + '.', 'build', city.owner);
    }
  };

  Game.startTurn = function (state) {
    const fid = state.currentFaction;
    const f = state.factions[fid];
    state.armies.forEach(function (a) { if (a.faction === fid) a.mp = Game.maxMp(state, a); });
    if (f && f.alive) {
      const inc = Game.income(state, fid);
      const up = Game.upkeep(state, fid);
      f.gold = Math.max(0, (f.gold || 0) + inc - up);
      state.cities.forEach(function (c) {
        if (c.owner !== fid) return;
        c.prodAcc = (c.prodAcc || 0) + Game.cityProd(state, c);
        Game.produceCity(state, c);
      });
      state.armies.forEach(function (a) {
        if (a.faction !== fid) return;
        const city = Game.cityAt(state, a.x, a.y);
        if (city && city.owner === fid) {
          a.units.forEach(function (u) {
            const max = Game.unitMaxHp(state, fid, u.type);
            if (u.hp < max) u.hp = Math.min(max, u.hp + 1);
          });
        }
      });
    }
    Game.recomputeFog(state);
  };

  Game.advanceFaction = function (state) {
    if (!state || state.phase === 'gameover') return null;
    const n = state.factions.length;
    let safety = 0;
    do {
      state.currentFaction = (state.currentFaction + 1) % n;
      if (state.currentFaction === 0) state.turn++;
      safety++;
      if (safety > n + 2) break;
    } while (!state.factions[state.currentFaction] || !state.factions[state.currentFaction].alive);
    if (state.phase === 'gameover') return null;
    Game.startTurn(state);
    Game.checkVictory(state);
    if (state.phase === 'gameover') return null;
    return state.currentFaction;
  };

})();
