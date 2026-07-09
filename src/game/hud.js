// DOM HUD: rank, time, speed, boost meter, weapon slot, course progress bar.
import { MELEE, WEAPONS } from '../../shared/weapons.js';
import { characterById } from '../../shared/characters.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.root = $('hud');
    this.rank = $('hud-rank');
    this.time = $('hud-time');
    this.speed = $('hud-speed');
    this.boost = $('hud-boost');
    this.weapon = $('hud-weapon');
    this.msg = $('hud-msg');
    this.fill = $('hud-progress-fill');
    this.dots = $('hud-progress-dots');
    this.msgTimer = null;
    this.dotEls = new Map();
  }

  show(v) { this.root.classList.toggle('hidden', !v); }

  setWeapon(weaponId, ammo) {
    const def = weaponId ? WEAPONS[weaponId] : MELEE;
    this.weapon.querySelector('.w-name').textContent = def.name.toUpperCase();
    this.weapon.querySelector('.w-ammo').textContent = weaponId ? `×${ammo}` : '∞';
    this.weapon.classList.remove('flash');
    void this.weapon.offsetWidth;
    this.weapon.classList.add('flash');
  }

  message(text, ms = 2200) {
    this.msg.textContent = text;
    if (this.msgTimer) clearTimeout(this.msgTimer);
    this.msgTimer = setTimeout(() => { this.msg.textContent = ''; }, ms);
  }

  update({ rank, total, timeMs, speedKmh, boost, progress01, others, finished }) {
    const suf = ['th', 'st', 'nd', 'rd'][rank % 10 <= 3 && Math.floor(rank / 10) !== 1 ? rank % 10 : 0];
    this.rank.innerHTML = `${rank}<span>${suf}</span>&nbsp;<span style="font-size:18px;color:#8fa3cc">/ ${total}</span>`;
    const t = Math.max(0, timeMs) / 1000;
    const m = Math.floor(t / 60);
    this.time.textContent = `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`;
    this.speed.textContent = String(Math.round(speedKmh));
    this.boost.style.width = `${Math.round(boost * 100)}%`;
    this.fill.style.width = `${Math.min(100, progress01 * 100).toFixed(1)}%`;

    // player dots on the progress bar
    const seen = new Set();
    for (const o of others) {
      seen.add(o.id);
      let el = this.dotEls.get(o.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'pdot' + (o.me ? ' me' : '');
        this.dots.appendChild(el);
        this.dotEls.set(o.id, el);
      }
      const ch = characterById(o.character);
      el.style.background = `#${ch.color.toString(16).padStart(6, '0')}`;
      el.style.left = `${Math.min(100, o.progress01 * 100).toFixed(1)}%`;
    }
    for (const [id, el] of this.dotEls) {
      if (!seen.has(id)) { el.remove(); this.dotEls.delete(id); }
    }
  }
}

export function toast(text, ms = 2600) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  el.style.opacity = '1';
  clearTimeout(el._t);
  el._t = setTimeout(() => {
    el.style.opacity = '0';
    setTimeout(() => el.classList.add('hidden'), 400);
  }, ms);
}
