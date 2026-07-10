// Entry point: menu → lobby → race → results screen flow.
import * as THREE from 'three';
import { MSG, PHASE } from '../shared/protocol.js';
import { CHARACTERS, characterById } from '../shared/characters.js';
import { Net } from './net.js';
import { Input } from './input.js';
import { Game } from './game/game.js';
import { buildCarVisual } from './game/carVisual.js';
import { toast } from './game/hud.js';

const $ = (id) => document.getElementById(id);
const screens = { menu: $('menu'), lobby: $('lobby'), countdown: $('countdown'), results: $('results') };

function showScreen(name) {
  for (const [k, el] of Object.entries(screens)) el.classList.toggle('hidden', k !== name);
  if (!name) for (const el of Object.values(screens)) el.classList.add('hidden');
}

// ── Character picker ─────────────────────────────────────────
let selectedChar = localStorage.getItem('dfs-char') || CHARACTERS[0].id;
const charRow = $('char-row');
for (const ch of CHARACTERS) {
  const chip = document.createElement('div');
  chip.className = 'char-chip' + (ch.id === selectedChar ? ' sel' : '');
  chip.textContent = ch.name;
  chip.style.color = `#${ch.accent.toString(16).padStart(6, '0')}`;
  chip.onclick = () => {
    selectedChar = ch.id;
    localStorage.setItem('dfs-char', ch.id);
    document.querySelectorAll('.char-chip').forEach((c) => c.classList.remove('sel'));
    chip.classList.add('sel');
    updatePreview();
  };
  charRow.appendChild(chip);
}

// mini 3D preview of the selected racer
const prevCanvas = $('char-preview');
const prevRenderer = new THREE.WebGLRenderer({ canvas: prevCanvas, antialias: true, alpha: true });
prevRenderer.setSize(prevCanvas.width, prevCanvas.height, false);
const prevScene = new THREE.Scene();
const prevCam = new THREE.PerspectiveCamera(40, prevCanvas.width / prevCanvas.height, 0.1, 100);
prevCam.position.set(0, 2.6, 7.5);
prevCam.lookAt(0, 0.8, 0);
prevScene.add(new THREE.HemisphereLight(0xbdd4ff, 0x33284a, 1.4));
const prevSun = new THREE.DirectionalLight(0xffffff, 2);
prevSun.position.set(3, 5, 4);
prevScene.add(prevSun);
let prevVis = null;
function updatePreview() {
  if (prevVis) prevScene.remove(prevVis.group);
  prevVis = buildCarVisual(selectedChar);
  prevScene.add(prevVis.group);
  $('char-name').textContent = characterById(selectedChar).name;
  $('char-name').style.color = `#${characterById(selectedChar).accent.toString(16).padStart(6, '0')}`;
}
updatePreview();
let prevSpin = 0;
(function spinPreview() {
  requestAnimationFrame(spinPreview);
  if (screens.menu.classList.contains('hidden')) return;
  prevSpin += 0.012;
  if (prevVis) prevVis.group.rotation.y = prevSpin;
  prevRenderer.render(prevScene, prevCam);
})();

// ── Boot game + networking ──────────────────────────────────
const net = new Net();
const input = new Input();
const game = new Game($('game'), net, input);

const nameInput = $('name-input');
nameInput.value = localStorage.getItem('dfs-name') || '';

let joined = false;
let ready = false;

$('join-btn').onclick = join;
nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });

function join() {
  const name = nameInput.value.trim() || 'Racer';
  localStorage.setItem('dfs-name', name);
  game.setIdentity(name, selectedChar);
  game.audio.init();
  if (!net.connected) {
    $('menu-status').textContent = 'Connecting…';
    net.connect();
    net.on('open', () => {
      net.send({ t: MSG.JOIN, name, character: selectedChar });
    });
    net.on('close', () => {
      joined = false;
      showScreen('menu');
      $('menu-status').textContent = 'Disconnected from server. Check the server and try again.';
    });
  } else {
    net.send({ t: MSG.JOIN, name, character: selectedChar });
  }
}

net.on(MSG.WELCOME, (m) => {
  joined = true;
  ready = false;
  if (m.phase === PHASE.RACING || m.phase === PHASE.COUNTDOWN) {
    showScreen('lobby');
    $('ready-btn').disabled = true;
    $('lobby-status').textContent = 'A race is in progress — you can ready up for the next one.';
  } else {
    showScreen('lobby');
  }
});

net.on(MSG.PLAYERS, (m) => renderLobby(m.players));
game.onRoster = (players) => renderLobby(players);

function renderLobby(players) {
  const list = $('lobby-list');
  list.innerHTML = '';
  for (const p of players) {
    const ch = characterById(p.character);
    const li = document.createElement('li');
    const who = document.createElement('div');
    who.className = 'who';
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = `#${ch.color.toString(16).padStart(6, '0')}`;
    const nm = document.createElement('span');
    nm.textContent = `${p.name} · ${ch.name}`;
    who.append(dot, nm);
    const st = document.createElement('span');
    st.className = 'rdy' + (p.ready ? ' yes' : '');
    st.textContent = p.ready ? 'READY' : 'WAITING';
    li.append(who, st);
    list.appendChild(li);
  }
}

$('ready-btn').onclick = () => {
  ready = !ready;
  net.send({ t: MSG.READY, ready });
  $('ready-btn').textContent = ready ? 'CANCEL READY' : 'READY UP';
  $('ready-btn').classList.toggle('armed', ready);
};

// ── Phase-driven UI ──────────────────────────────────────────
game.onCountdown = (n) => {
  if (n > 0) {
    showScreen('countdown');
    const el = $('countdown-num');
    el.textContent = String(n);
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
  } else {
    showScreen(null);
  }
};

game.onResults = (results) => {
  const list = $('results-list');
  list.innerHTML = '';
  for (const r of results) {
    const li = document.createElement('li');
    const ch = characterById(r.character);
    const name = document.createElement('span');
    name.textContent = `${r.place}. ${r.name} · ${ch.name}`;
    const time = document.createElement('span');
    time.className = 't';
    time.textContent = r.dnf ? 'DNF' : fmtTime(r.time);
    li.append(name, time);
    list.appendChild(li);
  }
  showScreen('results');
};

game.onLobby = () => {
  if (!joined) return;
  ready = false;
  $('ready-btn').disabled = false;
  $('ready-btn').textContent = 'READY UP';
  $('ready-btn').classList.remove('armed');
  $('lobby-status').textContent = 'Race starts when everyone is ready.';
  showScreen('lobby');
};

function fmtTime(ms) {
  const t = ms / 1000;
  const m = Math.floor(t / 60);
  return `${m}:${(t - m * 60).toFixed(2).padStart(5, '0')}`;
}

showScreen('menu');

// debug/automation handle (used by headless tests)
window.__dfs = { game, net, input };
