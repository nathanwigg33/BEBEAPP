/* BEBE APP — effects: folded paper that unfolds in 3D, confetti & hearts, slide-to-open. */
(() => {
  'use strict';

  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const EASE = 'cubic-bezier(.45,.05,.2,1)';

  /* ---------------- folded paper ----------------
     Builds a sheet of paper of size w×h, folded in one of five ways, and returns
     { el, unfold() } where unfold() plays the opening animation and resolves when done. */
  const STYLES = ['half', 'tri', 'gate', 'diagonal', 'side'];

  function panel(cls, css, color, lines) {
    const p = document.createElement('div');
    p.className = 'fold-panel ' + cls;
    Object.assign(p.style, css);
    p.style.background = color;
    if (lines) p.classList.add('lined');
    const shade = document.createElement('div');
    shade.className = 'fold-shade';
    p.appendChild(shade);
    return p;
  }

  function buildFold({ w, h, style = 'half', color = '#fbe7a1', lines = false }) {
    const stage = document.createElement('div');
    stage.className = 'fold-stage';
    stage.style.width = w + 'px';
    stage.style.height = h + 'px';
    const sheet = document.createElement('div');
    sheet.className = 'fold-sheet';
    stage.appendChild(sheet);

    const px = (n) => n + 'px';
    // steps: [{ el, from, to }] played in order; offset: where the folded shape sits.
    const steps = [];
    let offset = 'translate(0,0)';

    if (style === 'half') {
      sheet.append(panel('', { left: 0, top: px(h / 2), width: px(w), height: px(h / 2) }, color, lines));
      const top = panel('flap', { left: 0, top: 0, width: px(w), height: px(h / 2), transformOrigin: '50% 100%' }, color, lines);
      sheet.append(top);
      steps.push({ el: top, from: 'translateZ(2px) rotateX(-180deg)', to: 'rotateX(0deg)' });
      offset = `translate(0, ${-h / 4}px)`;
    } else if (style === 'tri') {
      sheet.append(panel('', { left: 0, top: px(h / 3), width: px(w), height: px(h / 3) }, color, lines));
      const bottom = panel('flap', { left: 0, top: px((2 * h) / 3), width: px(w), height: px(h / 3), transformOrigin: '50% 0%' }, color, lines);
      const top = panel('flap', { left: 0, top: 0, width: px(w), height: px(h / 3), transformOrigin: '50% 100%' }, color, lines);
      sheet.append(bottom, top);
      steps.push({ el: top, from: 'translateZ(3px) rotateX(-180deg)', to: 'rotateX(0deg)' });
      steps.push({ el: bottom, from: 'translateZ(1px) rotateX(180deg)', to: 'rotateX(0deg)' });
    } else if (style === 'gate') {
      sheet.append(panel('', { left: px(w / 4), top: 0, width: px(w / 2), height: px(h) }, color, lines));
      const left = panel('flap', { left: 0, top: 0, width: px(w / 4), height: px(h), transformOrigin: '100% 50%' }, color, lines);
      const right = panel('flap', { left: px((3 * w) / 4), top: 0, width: px(w / 4), height: px(h), transformOrigin: '0% 50%' }, color, lines);
      sheet.append(left, right);
      steps.push({ el: right, from: 'translateZ(2px) rotateY(-180deg)', to: 'rotateY(0deg)', together: true });
      steps.push({ el: left, from: 'translateZ(1px) rotateY(180deg)', to: 'rotateY(0deg)' });
    } else if (style === 'diagonal') {
      sheet.append(panel('', { left: 0, top: 0, width: px(w), height: px(h), clipPath: 'polygon(0 0, 0 100%, 100% 100%)' }, color, lines));
      const flap = panel('flap', { left: 0, top: 0, width: px(w), height: px(h), clipPath: 'polygon(0 0, 100% 0, 100% 100%)', transformOrigin: '50% 50%' }, color, lines);
      sheet.append(flap);
      steps.push({ el: flap, from: `translateZ(2px) rotate3d(${w}, ${h}, 0, 180deg)`, to: `rotate3d(${w}, ${h}, 0, 0deg)`, duration: 900 });
      offset = `translate(${-w / 8}px, ${h / 8}px)`;
    } else {
      // side: right half folded over the left half
      sheet.append(panel('', { left: 0, top: 0, width: px(w / 2), height: px(h) }, color, lines));
      const right = panel('flap', { left: px(w / 2), top: 0, width: px(w / 2), height: px(h), transformOrigin: '0% 50%' }, color, lines);
      sheet.append(right);
      steps.push({ el: right, from: 'translateZ(2px) rotateY(-180deg)', to: 'rotateY(0deg)' });
      offset = `translate(${w / 4}px, 0)`;
    }

    // Start folded.
    sheet.style.transform = offset;
    for (const s of steps) {
      s.el.style.transform = s.from;
      s.el.querySelector('.fold-shade').style.opacity = '.22';
    }

    async function unfold({ speed = 1 } = {}) {
      if (reduceMotion()) {
        for (const s of steps) s.el.style.transform = s.to;
        sheet.style.transform = 'none';
        return;
      }
      const total = steps.reduce((n, s) => n + (s.together ? 0 : (s.duration || 760)), 0) * speed;
      sheet.animate([{ transform: offset }, { transform: 'translate(0,0)' }], { duration: total, easing: EASE, fill: 'forwards' });
      for (const s of steps) {
        const d = (s.duration || 760) * speed;
        const anim = s.el.animate([{ transform: s.from }, { transform: s.to }], { duration: d, easing: EASE, fill: 'forwards' });
        s.el.querySelector('.fold-shade').animate([{ opacity: .22 }, { opacity: .35, offset: .45 }, { opacity: 0 }], { duration: d, easing: 'ease', fill: 'forwards' });
        if (!s.together) await anim.finished;
        else await wait(d * 0.35);
      }
    }

    return { el: stage, unfold };
  }

  /* ---------------- confetti & hearts ---------------- */
  const PALETTE = ['#6e1f33', '#9a3550', '#c9707e', '#eeb39c', '#d4ab62', '#6d3a63', '#f2c6c9'];

  function heartPath(ctx, s) {
    ctx.beginPath();
    ctx.moveTo(0, s * 0.3);
    ctx.bezierCurveTo(-s * 0.05, s * 0.05, -s * 0.5, -s * 0.05, -s * 0.5, -s * 0.3);
    ctx.bezierCurveTo(-s * 0.5, -s * 0.6, -s * 0.1, -s * 0.65, 0, -s * 0.35);
    ctx.bezierCurveTo(s * 0.1, -s * 0.65, s * 0.5, -s * 0.6, s * 0.5, -s * 0.3);
    ctx.bezierCurveTo(s * 0.5, -s * 0.05, s * 0.05, s * 0.05, 0, s * 0.3);
    ctx.closePath();
  }

  function confetti({ count = 150, origin = null, heartsOnly = false, duration = 3600 } = {}) {
    if (reduceMotion()) return;
    const c = document.createElement('canvas');
    c.className = 'confetti-canvas';
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth, H = window.innerHeight;
    c.width = W * dpr; c.height = H * dpr;
    document.body.appendChild(c);
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    const ox = origin ? origin.x : W / 2, oy = origin ? origin.y : H * 0.42;
    const parts = Array.from({ length: count }, (_, i) => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.15;
      const speed = 7 + Math.random() * 11;
      const kind = heartsOnly || Math.random() < 0.45 ? 'heart' : Math.random() < 0.7 ? 'rect' : 'dot';
      return {
        x: ox + (Math.random() - 0.5) * 30, y: oy + (Math.random() - 0.5) * 20,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 2,
        size: kind === 'heart' ? 10 + Math.random() * 12 : 6 + Math.random() * 6,
        rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.25,
        flip: Math.random() * Math.PI * 2, vf: 0.08 + Math.random() * 0.12,
        color: PALETTE[i % PALETTE.length], kind,
      };
    });
    const start = performance.now();
    function frame(now) {
      const t = now - start;
      ctx.clearRect(0, 0, W, H);
      const fade = t > duration - 700 ? Math.max(0, (duration - t) / 700) : 1;
      for (const p of parts) {
        p.vy += 0.28; p.vx *= 0.985; p.vy *= 0.985;
        p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.flip += p.vf;
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.scale(1, Math.abs(Math.cos(p.flip)) * 0.7 + 0.3);
        ctx.fillStyle = p.color;
        if (p.kind === 'heart') { heartPath(ctx, p.size); ctx.fill(); }
        else if (p.kind === 'rect') ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        else { ctx.beginPath(); ctx.arc(0, 0, p.size / 3, 0, Math.PI * 2); ctx.fill(); }
        ctx.restore();
      }
      if (t < duration) requestAnimationFrame(frame); else c.remove();
    }
    requestAnimationFrame(frame);
  }

  /* ---------------- slide to open ----------------
     track: the slider element (with .slide-knob inside). onProgress(p 0..1), onDone(). */
  function slider(track, { onProgress = () => {}, onDone = () => {} } = {}) {
    const knob = track.querySelector('.slide-knob');
    let dragging = false, startX = 0, x = 0, max = 0, done = false;
    const set = (nx) => {
      x = Math.max(0, Math.min(max, nx));
      const p = max ? x / max : 0;
      knob.style.transform = `translateX(${x}px)`;
      track.style.setProperty('--p', p);
      onProgress(p);
    };
    knob.addEventListener('pointerdown', (e) => {
      if (done) return;
      dragging = true;
      max = track.clientWidth - knob.offsetWidth - 8;
      startX = e.clientX - x;
      knob.setPointerCapture(e.pointerId);
      knob.style.transition = 'none';
      track.classList.add('dragging');
    });
    knob.addEventListener('pointermove', (e) => { if (dragging) set(e.clientX - startX); });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      track.classList.remove('dragging');
      if (max && x / max > 0.82) {
        done = true;
        knob.style.transition = 'transform .25s ease';
        set(max);
        track.classList.add('done');
        onDone();
      } else {
        // Spring back.
        const from = x;
        const t0 = performance.now();
        const back = (now) => {
          const k = Math.min(1, (now - t0) / 380);
          set(from * (1 - (1 - Math.pow(1 - k, 3))));
          if (k < 1) requestAnimationFrame(back);
        };
        requestAnimationFrame(back);
      }
    };
    knob.addEventListener('pointerup', end);
    knob.addEventListener('pointercancel', end);
  }

  window.BebeFX = { buildFold, confetti, slider, STYLES, wait, reduceMotion };
})();
