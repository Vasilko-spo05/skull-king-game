import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInAnonymously, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getDatabase, ref, set, update, onValue, get, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";
import { firebaseConfig } from "./firebase-config.js";
import {
  BONUSES, MAX_ROUNDS, cardsForRound, playerRoundScore, normalizeGame,
  computeTotals, checkTricks, leaders, bonusPoints,
} from "./scoring.js?v=3";
import { ICONS, initials } from "./icons.js?v=3";

// ---------- Firebase ----------
const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = getDatabase(fbApp);

// ---------- Стан ----------
let uid = null;
let roomCode = null;
let room = null;        // сирі дані кімнати
let game = null;        // нормалізована гра
let unsub = null;
let online = true;
const ui = {
  screen: "home",       // home | setup | room
  tab: "enter",         // enter | table (для ведучого)
  mode: null,           // less | more (на екрані результатів)
  bonusOpen: false,
  bonusDraft: {},
  modal: null,          // qr | menu | pin | edit
  editIdx: null,
  editDraft: null,
  error: "",
  setupPlayers: loadJSON("sk_last_players", []),
  setupRounds: MAX_ROUNDS,
  setupAbilities: loadJSON("sk_abilities", false),
  hintTab: "beats",
  rascalDraft: 0,
  drawAnimSeq: null,    // який жереб уже анімовано
  drawAnimating: false,
};

const app = document.getElementById("app");
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function loadJSON(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
function saveJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function roomUrl(code) { return location.origin + location.pathname + "?room=" + code; }

function isHost() {
  if (!room || !uid) return false;
  return room.owner === uid || localStorage.getItem("sk_host_" + roomCode) === "1";
}

// ---------- Запуск ----------
onValue(ref(db, ".info/connected"), s => { online = !!s.val(); render(); });

onAuthStateChanged(auth, user => {
  if (user) {
    uid = user.uid;
    const code = new URLSearchParams(location.search).get("room");
    if (code) openRoom(code.toUpperCase());
    else render();
  }
});
signInAnonymously(auth).catch(e => { ui.error = "Помилка входу: " + e.message; render(); });
render();

// ---------- Кімната ----------
function openRoom(code) {
  if (unsub) unsub();
  roomCode = code;
  ui.screen = "room";
  room = null; game = null;
  if (new URLSearchParams(location.search).get("room") !== code) {
    history.replaceState(null, "", "?room=" + code);
  }
  unsub = onValue(ref(db, "rooms/" + code), snap => {
    room = snap.val();
    game = room ? normalizeGame(room.game) : null;
    if (room && isHost()) saveJSON("sk_last_room", code);
    render();
  }, err => { ui.error = "Не вдалося відкрити кімнату: " + err.message; render(); });
  render();
}

function leaveRoom() {
  if (unsub) unsub();
  unsub = null; room = null; game = null; roomCode = null;
  ui.screen = "home"; ui.modal = null;
  history.replaceState(null, "", location.pathname);
  render();
}

function newCode() {
  let c = "";
  for (let i = 0; i < 4; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return c;
}

function newRound(n, playersCount) {
  return { n, cards: cardsForRound(n, playersCount), bids: {}, tricks: {}, bonus: {}, rascal: {}, kraken: false, done: false };
}

async function createRoom(names, totalRounds, abilities) {
  const players = names.map((name, i) => ({ id: "p" + (i + 1), name }));
  const g = { players, rounds: [newRound(1, players.length)], totalRounds, phase: "draw", step: 0, created: Date.now(),
    first: Math.floor(Math.random() * players.length), drawSeq: 1, abilities: !!abilities };
  const pin = String(Math.floor(1000 + Math.random() * 9000));
  for (let attempt = 0; attempt < 6; attempt++) {
    const code = newCode();
    try {
      const existing = await get(ref(db, "rooms/" + code + "/owner"));
      if (existing.exists()) continue;
      await set(ref(db, "rooms/" + code), { owner: uid, created: serverTimestamp(), updated: serverTimestamp(), game: g });
      await set(ref(db, "secrets/" + code + "/pin"), pin);
      localStorage.setItem("sk_pin_" + code, pin);
      saveJSON("sk_last_players", names);
      openRoom(code);
      return;
    } catch (e) {
      ui.error = "Не вдалося створити кімнату: " + e.message;
    }
  }
  render();
}

async function save(g) {
  game = normalizeGame(g);      // одразу показуємо локально
  render();
  try {
    await update(ref(db, "rooms/" + roomCode), { game: clone(g), updated: serverTimestamp() });
  } catch (e) {
    ui.error = "Не збереглося: " + e.message;
    render();
  }
}

async function claimHost(pin) {
  try {
    await set(ref(db, "hosts/" + roomCode + "/" + uid), String(pin));
    // перевірка: пробна запис
    await update(ref(db, "rooms/" + roomCode), { updated: serverTimestamp() });
    localStorage.setItem("sk_host_" + roomCode, "1");
    localStorage.setItem("sk_pin_" + roomCode, String(pin));
    ui.modal = null; ui.error = "";
  } catch (e) {
    localStorage.removeItem("sk_host_" + roomCode);
    ui.error = "Невірний PIN";
  }
  render();
}

// ---------- Дії гри (ведучий) ----------
function curRound(g) { return g.rounds[g.rounds.length - 1]; }

function actBid(v) {
  const g = clone(game); const r = curRound(g);
  const p = g.players[g.step];
  r.bids[p.id] = v;
  g.step++;
  if (g.step >= g.players.length) { g.phase = "playing"; g.step = 0; }
  save(g);
}

function actBack() {
  const g = clone(game);
  ui.mode = null; ui.bonusOpen = false; ui.bonusDraft = {}; ui.rascalDraft = 0;
  if (g.step > 0) g.step--;
  else if (g.phase === "results") { g.phase = "playing"; }
  else if (g.phase === "playing") { g.phase = "bidding"; g.step = g.players.length - 1; }
  save(g);
}

function finishResultsIfDone(g) {
  if (g.step < g.players.length) return;
  const r = curRound(g);
  const chk = checkTricks(r, g.players);
  g.step = 0;
  if (chk.ok) { r.done = true; g.phase = "review"; }
  else g.phase = "check";
}

function actTook(v, withBonus) {
  const g = clone(game); const r = curRound(g);
  const p = g.players[g.step];
  r.tricks[p.id] = v;
  if (withBonus && Object.values(ui.bonusDraft).some(x => x > 0)) r.bonus[p.id] = { ...ui.bonusDraft };
  else delete r.bonus[p.id];
  if (g.abilities && ui.rascalDraft > 0) r.rascal[p.id] = ui.rascalDraft;
  else delete r.rascal[p.id];
  ui.mode = null; ui.bonusOpen = false; ui.bonusDraft = {}; ui.rascalDraft = 0;
  g.step++;
  finishResultsIfDone(g);
  save(g);
}

function actNextRound() {
  const g = clone(game); const r = curRound(g);
  r.done = true;
  if (r.n >= g.totalRounds) g.phase = "finished";
  else { g.rounds.push(newRound(r.n + 1, g.players.length)); g.phase = "bidding"; }
  g.step = 0;
  save(g);
}

// Завершити гру достроково: недограний раунд не рахується
function actEndGame() {
  const g = clone(game);
  const r = curRound(g);
  if (!r.done) {
    if (g.phase === "review") r.done = true;
    else g.rounds.pop();
  }
  g.phase = "finished"; g.step = 0;
  ui.modal = null; ui.mode = null; ui.bonusOpen = false; ui.bonusDraft = {};
  save(g);
}

function actRestart() {
  const g = clone(game);
  g.rounds = [newRound(1, g.players.length)];
  g.phase = "draw"; g.step = 0; g.created = Date.now();
  g.first = Math.floor(Math.random() * g.players.length); g.drawSeq = (g.drawSeq || 0) + 1;
  ui.modal = null;
  save(g);
}

// ---------- Делегування подій ----------
app.addEventListener("click", e => {
  const el = e.target.closest("[data-a]");
  if (!el) return;
  const a = el.dataset.a, v = el.dataset.v;
  const g = game ? clone(game) : null;
  switch (a) {
    case "go-setup": ui.screen = "setup"; ui.error = ""; render(); break;
    case "go-home": leaveRoom(); break;
    case "join": {
      const code = (document.getElementById("joinCode").value || "").trim().toUpperCase();
      if (code.length === 4) openRoom(code); else { ui.error = "Код — 4 символи"; render(); }
      break;
    }
    case "continue": openRoom(v); break;
    case "add-player": addPlayerFromInput(); break;
    case "del-player": ui.setupPlayers.splice(+v, 1); render(); break;
    case "up-player": { const i = +v; if (i > 0) { const p = ui.setupPlayers; [p[i - 1], p[i]] = [p[i], p[i - 1]]; } render(); break; }
    case "rounds": ui.setupRounds = +v; render(); break;
    case "start": {
      if (ui.setupPlayers.length < 2) { ui.error = "Потрібно щонайменше 2 гравці"; render(); break; }
      createRoom(ui.setupPlayers.slice(), ui.setupRounds, ui.setupAbilities); break;
    }
    case "tab": ui.tab = v; render(); break;
    case "modal": ui.modal = v; ui.error = ""; render(); if (v === "qr") drawQR(); break;
    case "close": ui.modal = null; ui.editIdx = null; ui.editDraft = null; render(); break;
    case "bid": actBid(+v); break;
    case "reroll": if (!ui.drawAnimating) { g.first = Math.floor(Math.random() * g.players.length); g.drawSeq++; save(g); } break;
    case "draw-start": if (!ui.drawAnimating) { g.phase = "bidding"; g.step = 0; save(g); } break;
    case "hint-tab": ui.hintTab = v; render(); break;
    case "rascal": ui.rascalDraft = ui.rascalDraft === +v ? 0 : +v; render(); break;
    case "abilities": ui.setupAbilities = !ui.setupAbilities; saveJSON("sk_abilities", ui.setupAbilities); render(); break;
    case "ed-rascal": { const cur = ui.editDraft.rascal[v] || 0; ui.editDraft.rascal[v] = cur === 0 ? 10 : cur === 10 ? 20 : 0; render(); break; }
    case "back": actBack(); break;
    case "to-results": g.phase = "results"; g.step = 0; save(g); break;
    case "edit-bids": g.phase = "bidding"; g.step = 0; save(g); break;
    case "made": actTook(+v, true); break;
    case "mode": ui.mode = ui.mode === v ? null : v; ui.bonusOpen = false; render(); break;
    case "took": actTook(+v, false); break;
    case "bonus-toggle": ui.bonusOpen = !ui.bonusOpen; ui.mode = null; render(); break;
    case "bonus": {
      const [k, d] = v.split(":"); const def = BONUSES.find(b => b.key === k);
      const cur = ui.bonusDraft[k] || 0;
      ui.bonusDraft[k] = Math.max(0, Math.min(def.max, cur + (+d)));
      render(); break;
    }
    case "kraken-yes": { const r = curRound(g); r.kraken = true; r.done = true; g.phase = "review"; save(g); break; }
    case "fix": g.phase = "results"; g.step = 0; curRound(g).kraken = false; curRound(g).done = false; save(g); break;
    case "accept": curRound(g).done = true; g.phase = "review"; save(g); break;
    case "next-round": actNextRound(); break;
    case "restart": if (confirmInline(el)) actRestart(); break;
    case "end-game": if (confirmInline(el)) actEndGame(); break;
    case "copy": navigator.clipboard?.writeText(roomUrl(roomCode)); el.textContent = "Скопійовано ✓"; break;
    case "share": navigator.share?.({ title: "Skull King", text: "Таблиця гри Skull King", url: roomUrl(roomCode) }); break;
    case "claim": claimHost(document.getElementById("pinInput").value.trim()); break;
    case "edit-round": openEdit(+v); break;
    case "ed": editStep(v); break;
    case "ed-kraken": ui.editDraft.kraken = !ui.editDraft.kraken; render(); break;
    case "ed-save": saveEdit(); break;
  }
});

app.addEventListener("keydown", e => {
  if (e.key !== "Enter") return;
  if (e.target.id === "newPlayer") addPlayerFromInput();
  if (e.target.id === "joinCode") app.querySelector('[data-a="join"]')?.click();
  if (e.target.id === "pinInput") app.querySelector('[data-a="claim"]')?.click();
});

// кнопки, що потребують підтвердження: перший дотик — «Точно?», другий — дія
function confirmInline(el) {
  if (el.dataset.armed) return true;
  el.dataset.armed = "1";
  const t = el.textContent; el.textContent = "Точно? Торкніться ще раз";
  setTimeout(() => { delete el.dataset.armed; el.textContent = t; }, 3000);
  return false;
}

function addPlayerFromInput() {
  const inp = document.getElementById("newPlayer");
  const name = (inp?.value || "").trim();
  if (!name) return;
  if (ui.setupPlayers.length >= 8) { ui.error = "Максимум 8 гравців"; render(); return; }
  ui.setupPlayers.push(name.slice(0, 20));
  ui.error = "";
  render();
  document.getElementById("newPlayer")?.focus();
}

// ---------- Редагування раунду ----------
function openEdit(idx) {
  if (!isHost()) return;
  const r = game.rounds[idx];
  ui.editIdx = idx;
  ui.editDraft = clone(r);
  ui.editDraft.rascal = ui.editDraft.rascal || {};
  for (const p of game.players) {
    if (ui.editDraft.bids[p.id] == null) ui.editDraft.bids[p.id] = 0;
    if (ui.editDraft.tricks[p.id] == null) ui.editDraft.tricks[p.id] = ui.editDraft.bids[p.id];
  }
  ui.modal = "edit";
  render();
}
function editStep(v) {
  const [kind, pid, d] = v.split(":");
  const r = ui.editDraft;
  if (kind === "bid" || kind === "tricks") {
    const obj = kind === "bid" ? r.bids : r.tricks;
    obj[pid] = Math.max(0, Math.min(r.cards, (obj[pid] || 0) + (+d)));
  } else {
    const def = BONUSES.find(b => b.key === kind);
    r.bonus[pid] = r.bonus[pid] || {};
    r.bonus[pid][kind] = Math.max(0, Math.min(def.max, (r.bonus[pid][kind] || 0) + (+d)));
  }
  render();
}
function saveEdit() {
  const g = clone(game);
  const r = ui.editDraft;
  r.done = true;
  g.rounds[ui.editIdx] = r;
  // якщо редагували поточний раунд, який ще вводився — переходимо до підсумку
  if (ui.editIdx === g.rounds.length - 1 && g.phase !== "finished") { g.phase = "review"; g.step = 0; }
  ui.modal = null; ui.editIdx = null; ui.editDraft = null;
  save(g);
}

// ---------- QR ----------
function drawQR() {
  const box = document.getElementById("qrBox");
  if (!box) return;
  box.innerHTML = "";
  if (window.QRCode) {
    new window.QRCode(box, { text: roomUrl(roomCode), width: 240, height: 240, correctLevel: window.QRCode.CorrectLevel.M });
  } else {
    box.textContent = "QR не завантажився — скористайтеся посиланням нижче";
  }
}

// ---------- Рендер ----------
function render() {
  let html = "";
  if (!uid) html = `<div class="center muted">Підключення…</div>`;
  else if (ui.screen === "home") html = viewHome();
  else if (ui.screen === "setup") html = viewSetup();
  else if (ui.screen === "room") html = viewRoom();
  if (ui.modal) html += viewModal();
  app.innerHTML = html;
  if (ui.modal === "qr") drawQR();
  if (game && game.phase === "draw" && ui.screen === "room" && game.drawSeq !== ui.drawAnimSeq) animateDraw();
}

// Анімація жеребкування: імена прокручуються й зупиняються на g.first
function animateDraw() {
  ui.drawAnimSeq = game.drawSeq;
  ui.drawAnimating = true;
  const names = game.players.map(p => p.name);
  const target = game.first;
  const total = 22 + Math.floor(Math.random() * 4);
  let i = 0, idx = Math.floor(Math.random() * names.length);
  render();
  const tick = () => {
    const el = document.getElementById("drawName");
    if (!game || game.phase !== "draw") { ui.drawAnimating = false; return; }
    i++;
    const left = total - i;
    idx = left <= 0 ? target : (idx + 1) % names.length;
    if (el) { el.textContent = names[idx]; el.classList.toggle("spin", left > 0); }
    if (left > 0) setTimeout(tick, 50 + Math.pow(Math.max(0, i - total + 12), 2) * 6);
    else { ui.drawAnimating = false; render(); }
  };
  setTimeout(tick, 60);
}

function viewHome() {
  const last = loadJSON("sk_last_room", null);
  return `
  <div class="home">
    <div class="logo">☠️</div>
    <h1>Skull King</h1>
    <p class="muted">Підрахунок очок</p>
    <button class="btn big primary" data-a="go-setup">🏴‍☠️ Нова гра</button>
    ${last ? `<button class="btn big" data-a="continue" data-v="${esc(last)}">▶ Продовжити гру ${esc(last)}</button>` : ""}
    <div class="card">
      <div class="label">Приєднатися до гри</div>
      <div class="row">
        <input id="joinCode" maxlength="4" placeholder="КОД" autocapitalize="characters" autocomplete="off">
        <button class="btn" data-a="join">Відкрити</button>
      </div>
    </div>
    <button class="btn ghost" data-a="modal" data-v="hints">📖 Підказки: що що б'є</button>
    ${ui.error ? `<div class="err">${esc(ui.error)}</div>` : ""}
  </div>`;
}

function viewSetup() {
  const ps = ui.setupPlayers;
  return `
  <div class="page">
    <div class="topbar"><button class="btn ghost" data-a="go-home">← Назад</button><b>Нова гра</b><span></span></div>
    <div class="card">
      <div class="label">Гравці (${ps.length}/8)</div>
      <ol class="plist">
        ${ps.map((n, i) => `<li><span>${esc(n)}</span>
          <span>${i > 0 ? `<button class="mini" data-a="up-player" data-v="${i}">↑</button>` : ""}
          <button class="mini" data-a="del-player" data-v="${i}">✕</button></span></li>`).join("")}
      </ol>
      <div class="row">
        <input id="newPlayer" placeholder="Ім'я гравця" maxlength="20" autocomplete="off">
        <button class="btn" data-a="add-player">Додати</button>
      </div>
    </div>
    <div class="card">
      <div class="label">Кількість раундів</div>
      <div class="grid nums">
        ${Array.from({ length: MAX_ROUNDS }, (_, i) => i + 1).map(n =>
          `<button class="num ${ui.setupRounds === n ? "sel" : ""}" data-a="rounds" data-v="${n}">${n}</button>`).join("")}
      </div>
    </div>
    <div class="card toggle" data-a="abilities">
      <div><div>🏴‍☠️ Здібності піратів</div><div class="small muted">Додає кнопку ставки Раскала (0 / 10 / 20)</div></div>
      <span class="sw ${ui.setupAbilities ? "on" : ""}"><i></i></span>
    </div>
    ${ui.error ? `<div class="err">${esc(ui.error)}</div>` : ""}
    <button class="btn big primary" data-a="start">Почати гру ☠️</button>
  </div>`;
}

function statusLine() {
  const r = curRound(game);
  const who = game.players[game.step]?.name || "";
  switch (game.phase) {
    case "draw": return "🎲 жеребкування";
    case "bidding": return `Раунд ${r.n}/${game.totalRounds} · ставки${who ? " — " + esc(who) : ""}`;
    case "playing": return `Раунд ${r.n}/${game.totalRounds} · розіграш`;
    case "results": return `Раунд ${r.n}/${game.totalRounds} · результати${who ? " — " + esc(who) : ""}`;
    case "check": return `Раунд ${r.n}/${game.totalRounds} · перевірка`;
    case "review": return `Раунд ${r.n}/${game.totalRounds} · підсумок`;
    case "finished": return `Гру завершено`;
    default: return "";
  }
}

function viewRoom() {
  if (!room) {
    return `<div class="page"><div class="topbar"><button class="btn ghost" data-a="go-home">← Вийти</button><b>${esc(roomCode)}</b><span></span></div>
      <div class="center muted">${room === null && game === null && !ui.error ? "Завантаження… (якщо довго — кімнати з кодом " + esc(roomCode) + " немає)" : esc(ui.error)}</div></div>`;
  }
  const host = isHost();
  const top = `
    <div class="topbar">
      <button class="btn ghost" data-a="go-home">←</button>
      <div class="tcenter"><b>Кімната ${esc(roomCode)}</b><div class="small muted">${statusLine()}</div></div>
      <span class="tright">
        ${!online ? `<span class="badge off">офлайн</span>` : ""}
        <button class="btn ghost" data-a="modal" data-v="hints" title="Підказки">📖</button>
        <button class="btn ghost" data-a="modal" data-v="qr">QR</button>
        ${host ? `<button class="btn ghost" data-a="modal" data-v="menu">☰</button>` : ""}
      </span>
    </div>`;
  const err = ui.error ? `<div class="err">${esc(ui.error)}</div>` : "";

  if (!host) {
    return `<div class="page">${top}${err}${game.phase === "draw" ? viewDraw(false) : game.phase === "finished" ? viewWinner() : viewCurrentBids()}${game.rounds.length ? viewTable(false) : ""}
      <button class="btn ghost small center-btn" data-a="modal" data-v="pin">Я ведучий (PIN)</button></div>`;
  }

  const tabs = `<div class="tabs">
      <button class="${ui.tab === "enter" ? "on" : ""}" data-a="tab" data-v="enter">Введення</button>
      <button class="${ui.tab === "table" ? "on" : ""}" data-a="tab" data-v="table">Таблиця</button>
    </div>`;
  const body = ui.tab === "table" ? viewTable(true) : viewEntry();
  return `<div class="page">${top}${tabs}${err}${body}</div>`;
}

function viewCurrentBids() {
  if (game.phase === "finished") return "";
  const r = curRound(game);
  const items = game.players.map(p => {
    const b = r.bids[p.id];
    return `<div class="chip">${esc(p.name)}: <b>${b == null ? "…" : b}</b></div>`;
  }).join("");
  return `<div class="card"><div class="label">Ставки раунду ${r.n} (карт: ${r.cards})</div><div class="chips">${items}</div>${firstLine(r)}</div>`;
}

function firstLine(r) {
  if (r.n !== 1 || game.first == null || !game.players[game.first]) return "";
  return `<div class="firstline">🎲 Першим ходить: <b>${esc(game.players[game.first].name)}</b></div>`;
}

function viewDraw(host) {
  const name = game.players[game.first]?.name || "";
  const shown = ui.drawAnimating ? (game.players[0]?.name || "") : name;
  return `<div class="entry draw">
    <div class="round-h">🎲 Жеребкування</div>
    <div class="sub muted">Хто ходить першим?</div>
    <div class="drawbox"><div id="drawName" class="drawname ${ui.drawAnimating ? "spin" : "win"}">${esc(shown)}</div></div>
    ${!ui.drawAnimating ? `<div class="sub">Першим ходить <b>${esc(name)}</b> 🏴‍☠️</div>` : `<div class="sub muted">…</div>`}
    ${host ? `<button class="btn big primary" data-a="draw-start" ${ui.drawAnimating ? "disabled" : ""}>Почати!</button>
      <button class="btn" data-a="reroll" ${ui.drawAnimating ? "disabled" : ""}>🎲 Перекинути</button>` : ""}
  </div>`;
}

function progressDots() {
  return `<div class="dots">${game.players.map((p, i) =>
    `<span class="${i < game.step ? "done" : i === game.step ? "cur" : ""}"></span>`).join("")}</div>`;
}

function viewEntry() {
  const r = curRound(game);
  const p = game.players[game.step];

  if (game.phase === "draw") return viewDraw(true);

  if (game.phase === "bidding") {
    const cur = r.bids[p.id];
    return `<div class="entry">
      <div class="round-h">Раунд ${r.n} · карт: ${r.cards}</div>
      ${firstLine(r)}
      ${progressDots()}
      <div class="who">${esc(p.name)}</div>
      <div class="sub muted">Скільки взяток візьме?</div>
      <div class="grid nums">
        ${Array.from({ length: r.cards + 1 }, (_, i) => i).map(n =>
          `<button class="num big ${cur === n ? "sel" : ""}" data-a="bid" data-v="${n}">${n}</button>`).join("")}
      </div>
      ${game.step > 0 ? `<button class="btn ghost" data-a="back">← Попередній гравець</button>` : ""}
    </div>`;
  }

  if (game.phase === "playing") {
    return `<div class="entry">
      <div class="round-h">Раунд ${r.n} · карт: ${r.cards}</div>
      <div class="sub">Ставки прийнято. Йо-хо-хо! 🏴‍☠️</div>
      ${firstLine(r)}
      <div class="bidlist">${game.players.map(pl => `<div><span>${esc(pl.name)}</span><b>${r.bids[pl.id]}</b></div>`).join("")}</div>
      <button class="btn big primary" data-a="to-results">Раунд зіграно → результати</button>
      <button class="btn ghost" data-a="edit-bids">Змінити ставки</button>
    </div>`;
  }

  if (game.phase === "results") {
    const bid = r.bids[p.id];
    const isLast = game.step === game.players.length - 1;
    let hint = "";
    if (isLast) {
      let others = 0;
      for (const pl of game.players) if (pl.id !== p.id) others += Number(r.tricks[pl.id]) || 0;
      const rem = r.cards - others;
      if (rem >= 0 && rem !== bid) {
        hint = `<div class="hint">За сумою інших йому залишилось <b>${rem}</b>
          <button class="btn small" data-a="took" data-v="${rem}">Взяв ${rem}</button></div>`;
      }
    }
    let picker = "";
    if (ui.mode === "less") {
      picker = `<div class="grid nums">${Array.from({ length: bid }, (_, i) => i).map(n =>
        `<button class="num big" data-a="took" data-v="${n}">${n}</button>`).join("")}</div>`;
    } else if (ui.mode === "more") {
      picker = `<div class="grid nums">${Array.from({ length: r.cards - bid }, (_, i) => bid + 1 + i).map(n =>
        `<button class="num big" data-a="took" data-v="${n}">${n}</button>`).join("")}</div>`;
    }
    const bonusBox = ui.bonusOpen ? `
      <div class="bonusbox">
        ${BONUSES.map(b => `<div class="brow">
          <div><div>${b.icon} ${b.label}</div><div class="small muted">+${b.pts}${b.hint ? " · " + b.hint : ""}</div></div>
          <div class="stepper">
            <button data-a="bonus" data-v="${b.key}:-1">−</button>
            <b>${ui.bonusDraft[b.key] || 0}</b>
            <button data-a="bonus" data-v="${b.key}:1">+</button>
          </div></div>`).join("")}
        <div class="small muted">Бонус: +${bonusPoints(ui.bonusDraft)}</div>
      </div>` : "";
    return `<div class="entry">
      <div class="round-h">Раунд ${r.n} · результати</div>
      ${progressDots()}
      <div class="who">${esc(p.name)}</div>
      <div class="sub">ставка: <b class="bigbid">${bid}</b></div>
      ${bonusBox}
      <button class="btn big ok" data-a="made" data-v="${bid}">✓ Зіграв${ui.bonusOpen && bonusPoints(ui.bonusDraft) ? " + бонус " + bonusPoints(ui.bonusDraft) : ""}</button>
      ${bid > 0 ? `<button class="btn ${ui.bonusOpen ? "on" : ""}" data-a="bonus-toggle">⭐ Бонус</button>` : ""}
      <div class="row2">
        ${bid > 0 ? `<button class="btn ${ui.mode === "less" ? "on" : ""}" data-a="mode" data-v="less">▼ Менше</button>` : ""}
        ${bid < r.cards ? `<button class="btn ${ui.mode === "more" ? "on" : ""}" data-a="mode" data-v="more">▲ Більше</button>` : ""}
      </div>
      ${picker}
      ${hint}
      ${game.abilities ? `<div class="rascal"><span>${ICONS.dice} Раскал:</span>
        ${[10, 20].map(x => `<button class="btn small ${ui.rascalDraft === x ? "on" : ""}" data-a="rascal" data-v="${x}">${x}</button>`).join("")}
        <span class="small muted rnote">${ui.rascalDraft ? "зіграв +" + ui.rascalDraft + " / ні −" + ui.rascalDraft : "не ставив"}</span></div>` : ""}
      <button class="btn ghost" data-a="back">← Назад</button>
    </div>`;
  }

  if (game.phase === "check") {
    const chk = checkTricks(r, game.players);
    if (chk.krakenCandidate) {
      return `<div class="entry">
        <div class="round-h">Раунд ${r.n} · перевірка</div>
        <div class="warn">🐙 Взяток разом <b>${chk.sum}</b>, а карт було <b>${r.cards}</b>.<br>Був Кракен?</div>
        <button class="btn big primary" data-a="kraken-yes">Так, був Кракен</button>
        <button class="btn" data-a="fix">Ні — виправити</button>
      </div>`;
    }
    return `<div class="entry">
      <div class="round-h">Раунд ${r.n} · перевірка</div>
      <div class="warn">⚠️ Взяток разом <b>${chk.sum}</b>, а має бути <b>${chk.expected}</b>.</div>
      <button class="btn big primary" data-a="fix">Виправити</button>
      <button class="btn" data-a="accept">Зберегти як є</button>
    </div>`;
  }

  if (game.phase === "review") {
    const { totals } = computeTotals(game);
    const last = r.n >= game.totalRounds;
    return `<div class="entry">
      <div class="round-h">Раунд ${r.n} · підсумок ${r.kraken ? "🐙" : ""}</div>
      <div class="review">${game.players.map(pl => {
        const s = playerRoundScore(r.bids[pl.id], r.tricks[pl.id], r.cards, r.bonus[pl.id], r.rascal[pl.id]);
        return `<div class="rv"><span>${esc(pl.name)}</span><span class="muted small">${r.bids[pl.id]}/${r.tricks[pl.id]}${r.rascal[pl.id] ? " 🎲" : ""}</span>
          <b class="${s >= 0 ? "pos" : "neg"}">${s > 0 ? "+" : ""}${s}</b><span class="tot">${totals[pl.id]}</span></div>`;
      }).join("")}</div>
      <button class="btn big primary" data-a="next-round">${last ? "🏁 Завершити гру" : "Наступний раунд →"}</button>
      <button class="btn ghost" data-a="fix">Виправити результати</button>
      ${last ? "" : `<button class="btn ghost" data-a="end-game">🏁 Завершити гру тут</button>`}
    </div>`;
  }

  if (game.phase === "finished") {
    return viewWinner() + viewTable(true) + `<button class="btn big primary" data-a="restart">Нова гра з тими ж гравцями</button>`;
  }
  return "";
}

function viewWinner() {
  if (!game.rounds.some(r => r.done)) return `<div class="winner">🏁 Гру завершено<div class="small">Жодного раунду не зіграно</div></div>`;
  const { totals } = computeTotals(game);
  const ids = leaders(game, totals);
  const names = game.players.filter(p => ids.includes(p.id)).map(p => esc(p.name)).join(", ");
  return `<div class="winner">👑 ${names}<div class="small">${totals[ids[0]]} очок</div></div>`;
}

function viewTable(host) {
  const { totals, perRound } = computeTotals(game);
  const lead = leaders(game, totals);
  const anyDone = game.rounds.some(r => r.done);
  const rows = game.rounds.map((r, i) => {
    const cells = game.players.map(p => {
      const s = perRound[i][p.id];
      const b = r.bids[p.id], t = r.tricks[p.id];
      if (!r.done) return `<td class="pending">${b == null ? "" : `<span class="bt">${b}</span>`}</td>`;
      const bonus = bonusPoints(r.bonus[p.id]);
      return `<td><div class="${s >= 0 ? "pos" : "neg"}">${s > 0 ? "+" : ""}${s}</div>
        <div class="bt">${b}/${t}${bonus && t === b && b > 0 ? " ⭐" : ""}${r.rascal[p.id] ? " 🎲" : ""}</div></td>`;
    }).join("");
    return `<tr ${host && r.done ? `data-a="edit-round" data-v="${i}" class="tap"` : ""}><th>${r.n}${r.kraken ? "🐙" : ""}</th>${cells}</tr>`;
  }).join("");
  return `<div class="card tablewrap">
    <table class="score">
      <thead><tr><th>#</th>${game.players.map(p => `<th>${lead.includes(p.id) && anyDone ? "👑 " : ""}${esc(p.name)}</th>`).join("")}</tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><th>Σ</th>${game.players.map(p => `<td class="${lead.includes(p.id) && anyDone ? "lead" : ""}">${totals[p.id]}</td>`).join("")}</tr></tfoot>
    </table>
    <div class="small muted">ставка/взяв${host ? " · торкніться раунду, щоб виправити" : ""}</div>
  </div>`;
}

function viewModal() {
  let inner = "";
  if (ui.modal === "qr") {
    inner = `<h2>Кімната ${esc(roomCode)}</h2>
      <div id="qrBox" class="qr"></div>
      <div class="small muted">Скануйте, щоб бачити таблицю</div>
      <div class="link">${esc(roomUrl(roomCode))}</div>
      <div class="row2">
        <button class="btn" data-a="copy">Копіювати посилання</button>
        ${navigator.share ? `<button class="btn" data-a="share">Поділитися</button>` : ""}
      </div>`;
  } else if (ui.modal === "menu") {
    const pin = localStorage.getItem("sk_pin_" + roomCode);
    inner = `<h2>Меню ведучого</h2>
      <div class="card">PIN ведучого: <b class="pin">${esc(pin || "—")}</b>
        <div class="small muted">Щоб стати ведучим з іншого телефона: відкрити кімнату → «Я ведучий (PIN)».</div></div>
      ${game && game.phase !== "finished" ? `<button class="btn primary" data-a="end-game">🏁 Завершити гру</button>
      <div class="small muted">Гра закінчиться з поточними очками. Недограний раунд не рахується.</div>` : ""}
      <button class="btn" data-a="restart">Почати гру заново (ті ж гравці)</button>
      <button class="btn ghost" data-a="go-home">Вийти на головну</button>`;
  } else if (ui.modal === "hints") {
    inner = viewHints();
  } else if (ui.modal === "pin") {
    inner = `<h2>Стати ведучим</h2>
      <input id="pinInput" inputmode="numeric" maxlength="4" placeholder="PIN" autocomplete="off">
      ${ui.error ? `<div class="err">${esc(ui.error)}</div>` : ""}
      <button class="btn primary" data-a="claim">Підтвердити</button>`;
  } else if (ui.modal === "edit") {
    const r = ui.editDraft;
    inner = `<h2>Раунд ${r.n} · карт ${r.cards}</h2>
      ${game.players.map(p => {
        const b = r.bids[p.id], t = r.tricks[p.id];
        const made = b === t && b > 0;
        return `<div class="edp">
          <div class="edname">${esc(p.name)} <span class="small">${playerRoundScore(b, t, r.cards, r.bonus[p.id], r.rascal[p.id])}</span></div>
          <div class="edrow"><span>Ставка</span><div class="stepper">
            <button data-a="ed" data-v="bid:${p.id}:-1">−</button><b>${b}</b><button data-a="ed" data-v="bid:${p.id}:1">+</button></div></div>
          <div class="edrow"><span>Взяв</span><div class="stepper">
            <button data-a="ed" data-v="tricks:${p.id}:-1">−</button><b>${t}</b><button data-a="ed" data-v="tricks:${p.id}:1">+</button></div></div>
          ${game.abilities ? `<div class="edrow small"><span>🎲 Раскал</span><button class="btn small" data-a="ed-rascal" data-v="${p.id}">${r.rascal[p.id] || 0}</button></div>` : ""}
          ${made ? BONUSES.map(bd => `<div class="edrow small"><span>${bd.icon} ${bd.label}</span><div class="stepper">
            <button data-a="ed" data-v="${bd.key}:${p.id}:-1">−</button><b>${(r.bonus[p.id] || {})[bd.key] || 0}</b><button data-a="ed" data-v="${bd.key}:${p.id}:1">+</button></div></div>`).join("") : ""}
        </div>`;
      }).join("")}
      <label class="edrow"><span>🐙 Був Кракен</span><button class="btn small ${r.kraken ? "on" : ""}" data-a="ed-kraken">${r.kraken ? "Так" : "Ні"}</button></label>
      <button class="btn primary" data-a="ed-save">Зберегти</button>`;
  }
  return `<div class="overlay"><div class="modal">
    <button class="x" data-a="close">✕</button>${inner}</div></div>`;
}


// ---------- Підказки ----------
function hintRow(icon, title, text) {
  return `<div class="hrow">${icon}<div><div class="htitle">${title}</div><div class="htext">${text}</div></div></div>`;
}

function viewHints() {
  const tabs = [["beats", "Що що б'є"], ["pirates", "Пірати"], ["points", "Очки"]];
  let body = "";
  if (ui.hintTab === "beats") {
    body = `
      ${hintRow(ICONS.king, "Skull King", "Б'є всі карти, <u>крім</u> русалок.")}
      ${hintRow(ICONS.pirate, "Пірати", "Б'ють усі карти, <u>крім</u> Skull King.")}
      ${hintRow(ICONS.mermaid, "Русалки", "Б'ють усі числові карти <u>і</u> Skull King.")}
      ${hintRow(ICONS.trump, "Козир (чорна масть)", "Б'є всі звичайні масті. Серед козирів перемагає старший.")}
      ${hintRow(`<span class="ico3">${ICONS.green}${ICONS.yellow}${ICONS.purple}</span>`, "Звичайні масті", "Перемагає старша карта <u>тієї масті, з якої зайшли</u>.")}
      ${hintRow(ICONS.escape, "Втечі", "Програють усім картам, навіть втечам, зіграним раніше.")}
      ${hintRow(ICONS.tigress, "Тигриця", "Або втеча, або пірат. Оголошуєш, коли кладеш.")}
      <div class="hsep">Розширені правила</div>
      ${hintRow(ICONS.kraken, "Кракен", "Взятку скидають. Наступним ходить гравець ліворуч від того, хто зіграв Кракена.")}
      ${hintRow(ICONS.whale, "Білий кит", "Перемагає найбільша цифра. Масті та спецкарти не мають значення.")}
      <div class="hnote">Якщо Кракен і Білий кит в одній взятці — діє лише той, кого зіграли <u>другим</u>. Перший програє і стає втечею.</div>
      <div class="hsep">Корисно знати</div>
      <div class="hnote">• Треба ходити в масть, з якої зайшли, якщо вона є. Спецкарти можна класти будь-коли.<br>
      • Зайшли козирем (чорною) — усі кладуть чорну, якщо вона є. Немає чорної — будь-яку карту.<br>
      • Зайшли кольоровою мастю — не можна «перебивати» чорною, якщо маєш ту масть.<br>
      • Якщо зайшли спецкартою — масті немає, кожен кладе що хоче.<br>
      • Дві однакові спецкарти (два пірати, дві русалки) — перемагає та, що зіграна першою.<br>
      • Skull King + пірат + русалка в одній взятці — завжди перемагає русалка.</div>`;
  } else if (ui.hintTab === "pirates") {
    body = `
      <div class="hnote">Здібність діє, лише якщо ти <u>виграв взятку цим піратом</u>. Використовується одразу і не переходить у наступний раунд.</div>
      ${hintRow(initials("Ро", "#7a2f4a"), "Розі Д'Лейні", "Обираєш, хто ходить наступним — <u>включно з собою</u>.")}
      ${hintRow(initials("Ра", "#7a5418"), "Раскал з Роатану", "Ставиш 0, 10 або 20 очок. Ставка зіграла ✓ — додаєш, ні ✗ — віднімаєш." + (game?.abilities ? " (кнопка «Раскал» у результатах)" : ""))}
      ${hintRow(initials("Бе", "#2f4f7a"), "Бендт Бандит", "Береш 2 карти з колоди, потім скидаєш 2 карти з руки.")}
      ${hintRow(initials("Ху", "#2f6a4a"), "Хуаніта Джейд", "Переглядаєш карти, що лишились у колоді, — бачиш, чого немає в грі.")}
      ${hintRow(initials("Га", "#3d4a6a"), "Гаррі Велетень", "Змінюєш свою ставку на +1 або −1, або лишаєш як є.")}
      <div class="hnote">Здібності не можна використати на <u>останній взятці</u> раунду. За офіційними роз'ясненнями авторів, виняток — Гаррі: його можна і після останньої взятки.</div>`;
  } else {
    body = `
      <div class="hnote"><b>Ставка 1 і більше:</b> зіграв точно — +20 за кожну взятку; не зіграв — −10 за кожну взятку різниці.<br>
      <b>Ставка 0:</b> зіграв — +10 × кількість карт у раунді; не зіграв — −10 × кількість карт.</div>
      <div class="hsep">Бонусні очки</div>
      ${hintRow(`<span class="ico3">${ICONS.green}${ICONS.yellow}${ICONS.purple}</span>`, "Звичайні 14-ки", "+10 за кожну у взятці, яку ти виграв.")}
      ${hintRow(ICONS.trump, "Козирна 14-ка", "+20 за кожну у взятці, яку ти виграв.")}
      ${hintRow(ICONS.mermaid, "Русалка", "+20 за кожну, яку забрав пірат.")}
      ${hintRow(ICONS.pirate, "Пірат", "+30 за кожного, якого забрав Skull King.")}
      ${hintRow(ICONS.king, "Skull King", "+40, коли його забрала русалка.")}
      <div class="hnote">Бонуси нараховуються, лише якщо ставка зіграла точно.</div>`;
  }
  return `<h2>📖 Підказки</h2>
    <div class="tabs">${tabs.map(([k, t]) => `<button class="${ui.hintTab === k ? "on" : ""}" data-a="hint-tab" data-v="${k}">${t}</button>`).join("")}</div>
    <div class="hints">${body}</div>`;
}
