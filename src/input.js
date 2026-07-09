// Keyboard + mouse input, sampled by the physics loop.
export class Input {
  constructor() {
    this.keys = new Set();
    this.firePressed = false;   // edge-triggered
    this.respawnPressed = false;
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'KeyE') this.firePressed = true;
      if (e.code === 'KeyR') this.respawnPressed = true;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('mousedown', (e) => {
      if (e.button === 0 && !e.target.closest('.panel, button, input')) this.firePressed = true;
    });
    window.addEventListener('blur', () => this.keys.clear());
  }

  get throttle() {
    let t = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) t += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) t -= 1;
    return t;
  }
  get steer() {
    let s = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) s -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) s += 1;
    return s;
  }
  get drift() { return this.keys.has('Space'); }
  get boost() { return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'); }

  consumeFire() { const v = this.firePressed; this.firePressed = false; return v; }
  consumeRespawn() { const v = this.respawnPressed; this.respawnPressed = false; return v; }
}
