// Підрахунок очок Skull King (нове видання, без Здобичі).
// Чиста логіка без Firebase — можна перевіряти окремо.

export const DECK_SIZE = 72; // 56 числових + 5 піратів + Тигриця + 2 русалки + Skull King + 5 втеч + Кракен + Білий кит
export const MAX_ROUNDS = 10;

export const BONUSES = [
  { key: "c14",     label: "14-ка кольорова",           hint: "зелена, жовта, фіолетова", pts: 10, max: 3, icon: "🟢" },
  { key: "b14",     label: "14-ка чорна",               hint: "козирна",                  pts: 20, max: 1, icon: "🏴" },
  { key: "mermaid", label: "Пірат забрав русалку",      hint: "за кожну русалку",         pts: 20, max: 2, icon: "🧜‍♀️" },
  { key: "pirate",  label: "Skull King забрав пірата",  hint: "за кожного пірата",        pts: 30, max: 6, icon: "🏴‍☠️" },
  { key: "sk",      label: "Русалка забрала Skull King", hint: "",                        pts: 40, max: 1, icon: "💀" },
];

// Скільки карт роздається в раунді n при заданій кількості гравців
export function cardsForRound(n, playersCount) {
  const cap = Math.floor(DECK_SIZE / Math.max(1, playersCount));
  return Math.min(n, cap);
}

export function bonusPoints(b) {
  if (!b) return 0;
  let s = 0;
  for (const def of BONUSES) s += (Number(b[def.key]) || 0) * def.pts;
  return s;
}

// Очки одного гравця за раунд
// rascal — додаткова ставка Раскала (0/10/20): зіграв — додається, ні — віднімається
export function playerRoundScore(bid, took, cards, bonus, rascal) {
  if (bid == null || took == null) return null;
  const made = took === bid;
  const r = Number(rascal) || 0;
  let s;
  if (bid === 0) s = made ? 10 * cards : -10 * cards;
  else if (made) s = 20 * bid + bonusPoints(bonus);
  else s = -10 * Math.abs(took - bid);
  return s + (made ? r : -r);
}

// Нормалізує стан, який прийшов із Firebase (порожні масиви/об'єкти там зникають)
export function normalizeGame(g) {
  g = g || {};
  const players = Array.isArray(g.players) ? g.players.filter(Boolean)
    : (g.players ? Object.values(g.players) : []);
  const roundsRaw = Array.isArray(g.rounds) ? g.rounds : (g.rounds ? Object.values(g.rounds) : []);
  const rounds = roundsRaw.filter(Boolean).map(r => ({
    n: r.n,
    cards: r.cards,
    bids: r.bids || {},
    tricks: r.tricks || {},
    bonus: r.bonus || {},
    rascal: r.rascal || {},
    kraken: !!r.kraken,
    done: !!r.done,
  }));
  return {
    players,
    rounds,
    totalRounds: g.totalRounds || MAX_ROUNDS,
    phase: g.phase || "setup",   // draw | bidding | playing | results | check | review | finished
    step: g.step || 0,
    first: g.first ?? null,
    drawSeq: g.drawSeq || 0,
    abilities: !!g.abilities,
    created: g.created || null,
  };
}

// Сумарні очки та розбивка по раундах
export function computeTotals(game) {
  const totals = {};
  const perRound = [];
  for (const p of game.players) totals[p.id] = 0;
  for (const r of game.rounds) {
    const row = {};
    for (const p of game.players) {
      const s = r.done ? playerRoundScore(r.bids[p.id], r.tricks[p.id], r.cards, r.bonus[p.id], r.rascal[p.id]) : null;
      row[p.id] = s;
      if (s != null) totals[p.id] += s;
    }
    perRound.push(row);
  }
  return { totals, perRound };
}

// Перевірка суми взяток у раунді
// повертає {ok, sum, expected, krakenCandidate}
export function checkTricks(round, players) {
  let sum = 0;
  for (const p of players) sum += Number(round.tricks[p.id]) || 0;
  const expected = round.cards - (round.kraken ? 1 : 0);
  return {
    ok: sum === expected,
    sum,
    expected,
    krakenCandidate: !round.kraken && sum === round.cards - 1,
  };
}

export function leaders(game, totals) {
  let best = -Infinity, ids = [];
  for (const p of game.players) {
    const t = totals[p.id];
    if (t > best) { best = t; ids = [p.id]; }
    else if (t === best) ids.push(p.id);
  }
  return ids;
}
