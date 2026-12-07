/* BEBE APP — effects: folded paper that unfolds in 3D, confetti & hearts, slide-to-open. */
(() => {
  'use strict';

  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const EASE = 'cubic-bezier(.45,.05,.2,1)';

  /* ---------------- folded paper ----------------
     buildFold({ w, h, style, color, lines, label, labelFont }) builds a sheet of paper w×h
     folded one of several ways, with the label written on the folded front.
     Returns { el, unfold({ speed }) }; unfold() plays the opening and resolves when done. */
  const STYLES = ['half', 'petal', 'tri', 'scroll', 'gate', 'quarter', 'diagonal', 'accordion', 'side'];
  const SQUARE_STYLES = ['petal'];

  function panel(css, color, lines, cls = '') {
    const p = document.createElement('div');
    p.className = 'fold-panel ' + cls + (lines ? ' lined' : '');
    Object.assign(p.style, css);
    p.style.background = color;
    const shade = document.createElement('div');
    shade.className = 'fold-shade';
    p.appendChild(shade);
    return p;
  }
  function group(css) {
    const g = document.createElement('div');
    g.className = 'fold-group';
    Object.assign(g.style, css);
    return g;
  }
  const px = (n) => n + 'px';

  function buildFold({ w, h, style = 'half', color = '#fbe7a1', lines = false, label = '', labelFont = 'hand' }) {
    if (SQUARE_STYLES.includes(style)) h = w;
    const stage = document.createElement('div');
    stage.className = 'fold-stage';
    stage.style.width = px(w);
    stage.style.height = px(h);
    const sheet = document.createElement('div');
    sheet.className = 'fold-sheet';
    stage.appendChild(sheet);

    // steps: [{ el, from, to, duration?, together? }] played in order.
    const steps = [];
    let region = { x: 0, y: 0, w, h }; // where the folded paper sits (for the label and centring)
    let custom = null;                 // styles that animate differently (scroll)

    if (style === 'half') {
      sheet.append(panel({ left: 0, top: px(h / 2), width: px(w), height: px(h / 2) }, color, lines));
      const top = panel({ left: 0, top: 0, width: px(w), height: px(h / 2), transformOrigin: '50% 100%' }, color, lines, 'flap');
      sheet.append(top);
      steps.push({ el: top, from: 'translateZ(2px) rotateX(-180deg)', to: 'rotateX(0deg)' });
      region = { x: 0, y: h / 2, w, h: h / 2 };
    } else if (style === 'tri') {
      sheet.append(panel({ left: 0, top: px(h / 3), width: px(w), height: px(h / 3) }, color, lines));
      const bottom = panel({ left: 0, top: px((2 * h) / 3), width: px(w), height: px(h / 3), transformOrigin: '50% 0%' }, color, lines, 'flap');
      const top = panel({ left: 0, top: 0, width: px(w), height: px(h / 3), transformOrigin: '50% 100%' }, color, lines, 'flap');
      sheet.append(bottom, top);
      steps.push({ el: top, from: 'translateZ(3px) rotateX(-180deg)', to: 'rotateX(0deg)' });
      steps.push({ el: bottom, from: 'translateZ(1px) rotateX(180deg)', to: 'rotateX(0deg)' });
      region = { x: 0, y: h / 3, w, h: h / 3 };
    } else if (style === 'gate') {
      sheet.append(panel({ left: px(w / 4), top: 0, width: px(w / 2), height: px(h) }, color, lines));
      const left = panel({ left: 0, top: 0, width: px(w / 4), height: px(h), transformOrigin: '100% 50%' }, color, lines, 'flap');
      const right = panel({ left: px((3 * w) / 4), top: 0, width: px(w / 4), height: px(h), transformOrigin: '0% 50%' }, color, lines, 'flap');
      sheet.append(left, right);
      steps.push({ el: right, from: 'translateZ(2px) rotateY(-180deg)', to: 'rotateY(0deg)', together: true });
      steps.push({ el: left, from: 'translateZ(1px) rotateY(180deg)', to: 'rotateY(0deg)' });
      region = { x: w / 4, y: 0, w: w / 2, h };
    } else if (style === 'diagonal') {
      sheet.append(panel({ left: 0, top: 0, width: px(w), height: px(h), clipPath: 'polygon(0 0, 0 100%, 100% 100%)' }, color, lines));
      const flap = panel({ left: 0, top: 0, width: px(w), height: px(h), clipPath: 'polygon(0 0, 100% 0, 100% 100%)', transformOrigin: '50% 50%' }, color, lines, 'flap');
      sheet.append(flap);
      steps.push({ el: flap, from: `translateZ(2px) rotate3d(${w}, ${h}, 0, 180deg)`, to: `rotate3d(${w}, ${h}, 0, 0deg)`, duration: 900 });
      region = { x: 0, y: h * 0.42, w: w * 0.6, h: h * 0.58, cx: w / 3, cy: (2 * h) / 3, align: 'bl' };
    } else if (style === 'side') {
      sheet.append(panel({ left: 0, top: 0, width: px(w / 2), height: px(h) }, color, lines));
      const right = panel({ left: px(w / 2), top: 0, width: px(w / 2), height: px(h), transformOrigin: '0% 50%' }, color, lines, 'flap');
      sheet.append(right);
      steps.push({ el: right, from: 'translateZ(2px) rotateY(-180deg)', to: 'rotateY(0deg)' });
      region = { x: 0, y: 0, w: w / 2, h };
    } else if (style === 'quarter') {
      // Folded like a map: right side over left, then top down over bottom. Opens up, then out.
      sheet.append(panel({ left: 0, top: px(h / 2), width: px(w / 2), height: px(h / 2) }, color, lines));
      const br = panel({ left: px(w / 2), top: px(h / 2), width: px(w / 2), height: px(h / 2), transformOrigin: '0% 50%' }, color, lines, 'flap');
      const top = group({ left: 0, top: 0, width: px(w), height: px(h / 2), transformOrigin: '50% 100%' });
      top.append(panel({ left: 0, top: 0, width: px(w / 2), height: px(h / 2) }, color, lines, 'flap'));
      const tr = panel({ left: px(w / 2), top: 0, width: px(w / 2), height: px(h / 2), transformOrigin: '0% 50%' }, color, lines, 'flap');
      top.append(tr);
      sheet.append(br, top);
      steps.push({ el: top, from: 'translateZ(4px) rotateX(-180deg)', to: 'rotateX(0deg)', duration: 700 });
      steps.push({ el: tr, from: 'translateZ(1px) rotateY(-180deg)', to: 'rotateY(0deg)', together: true, duration: 760 });
      steps.push({ el: br, from: 'translateZ(1px) rotateY(-180deg)', to: 'rotateY(0deg)', duration: 760 });
      region = { x: 0, y: h / 2, w: w / 2, h: h / 2 };
    } else if (style === 'accordion') {
      // Four strips folded in a zigzag; they all stretch open together.
      const n = 4, sh = h / n;
      const strips = [];
      let parent = sheet;
      for (let i = 0; i < n; i++) {
        const st = panel({ left: 0, top: px(i === 0 ? 0 : sh), width: px(w), height: px(sh), transformOrigin: '50% 0%' }, color, lines, i ? 'flap' : '');
        parent.appendChild(st);
        strips.push(st);
        parent = st;
      }
      strips.slice(1).forEach((st, i) => {
        const dir = i % 2 === 0 ? 180 : -180;
        steps.push({ el: st, from: `translateZ(${0.6}px) rotateX(${dir}deg)`, to: 'rotateX(0deg)', duration: 1100, together: i < n - 2 });
      });
      region = { x: 0, y: 0, w, h: sh };
    } else if (style === 'petal') {
      // Four corners folded into the centre like an envelope; they open one by one like petals.
      sheet.append(panel({ left: 0, top: 0, width: px(w), height: px(h), clipPath: 'polygon(50% 0, 100% 50%, 50% 100%, 0 50%)' }, color, lines));
      const corners = [
        { clip: 'polygon(0 0, 50% 0, 0 50%)', origin: '25% 25%', axis: `${w}, ${-h}` },
        { clip: 'polygon(50% 0, 100% 0, 100% 50%)', origin: '75% 25%', axis: `${w}, ${h}` },
        { clip: 'polygon(100% 50%, 100% 100%, 50% 100%)', origin: '75% 75%', axis: `${-w}, ${h}` },
        { clip: 'polygon(0 50%, 50% 100%, 0 100%)', origin: '25% 75%', axis: `${-w}, ${-h}` },
      ];
      const flaps = corners.map((c, i) => {
        const f = panel({ left: 0, top: 0, width: px(w), height: px(h), clipPath: c.clip, transformOrigin: c.origin }, color, lines, 'flap');
        f.dataset.axis = c.axis;
        f.dataset.z = i + 1;
        sheet.append(f);
        return f;
      });
      // Last folded is on top, so it opens first.
      [...flaps].reverse().forEach((f, i) => {
        steps.push({ el: f, from: `translateZ(${f.dataset.z}px) rotate3d(${f.dataset.axis}, 0, 180deg)`, to: `rotate3d(${f.dataset.axis}, 0, 0deg)`, duration: 620, together: i < 3, gap: 0.55 });
      });
      region = { x: w / 4, y: h / 4, w: w / 2, h: h / 2 };
    } else if (style === 'scroll') {
      // Rolled up into a tube that unrolls downwards.
      const R = Math.max(26, Math.round(h * 0.15));
      const sheetPanel = panel({ left: 0, top: 0, width: px(w), height: px(h), clipPath: `inset(0 0 ${h - R / 2}px 0)` }, color, lines);
      const roll = document.createElement('div');
      roll.className = 'fold-roll';
      Object.assign(roll.style, { left: px(-4), width: px(w + 8), height: px(R), top: 0, background: color });
      sheet.append(sheetPanel, roll);
      region = { x: 0, y: 0, w, h: R };
      custom = async (speed) => {
        const d = 1300 * speed;
        sheetPanel.animate([{ clipPath: `inset(0 0 ${h - R / 2}px 0)` }, { clipPath: 'inset(0 0 0px 0)' }], { duration: d, easing: EASE, fill: 'forwards' });
        roll.animate([{ transform: 'translateY(0) scaleY(1)', opacity: 1 }, { transform: `translateY(${h - R}px) scaleY(.75)`, opacity: 1, offset: .85 }, { transform: `translateY(${h - R}px) scaleY(.2)`, opacity: 0 }], { duration: d, easing: EASE, fill: 'forwards' });
        await wait(d);
      };
    }

    // Centre the folded shape, and remember how to move it back as it opens.
    const cx = region.cx ?? region.x + region.w / 2;
    const cy = region.cy ?? region.y + region.h / 2;
    const offset = `translate(${w / 2 - cx}px, ${h / 2 - cy}px)`;
    sheet.style.transform = offset;
    for (const st of steps) {
      st.el.style.transform = st.from;
      const sd = st.el.querySelector(':scope > .fold-shade');
      if (sd) sd.style.opacity = '.2';
    }

    // The title, written on the folded front.
    let cover = null;
    if (label) {
      cover = document.createElement('div');
      cover.className = 'fold-cover ' + (labelFont === 'serif' ? 'serif' : 'hand') + (region.align === 'bl' ? ' bl' : '');
      Object.assign(cover.style, { left: px(region.x), top: px(region.y), width: px(region.w), height: px(region.h) });
      const chars = Math.max(4, label.length);
      const longest = Math.max(3, ...label.split(/\s+/).map((wd) => wd.length));
      // Fit the whole title: by area, by height, and so the longest word fits across.
      const fs = Math.max(10, Math.min(34, region.h * 0.46, Math.sqrt((region.w * region.h * 0.42) / chars), (region.w * 0.78) / (longest * 0.56)));
      cover.style.fontSize = px(Math.round(fs));
      const span = document.createElement('span');
      span.textContent = label;
      cover.appendChild(span);
      sheet.appendChild(cover);
    }

    async function unfold({ speed = 1 } = {}) {
      if (cover) cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' });
      if (reduceMotion()) {
        for (const st of steps) st.el.style.transform = st.to;
        sheet.style.transform = 'none';
        if (custom) await custom(0.01);
        return;
      }
      await wait(160);
      if (custom) {
        sheet.animate([{ transform: offset }, { transform: 'translate(0,0)' }], { duration: 1300 * speed, easing: EASE, fill: 'forwards' });
        return custom(speed);
      }
      const total = steps.reduce((n, st) => n + (st.together ? (st.duration || 760) * (st.gap || 0.35) : (st.duration || 760)), 0) * speed;
      sheet.animate([{ transform: offset }, { transform: 'translate(0,0)' }], { duration: total, easing: EASE, fill: 'forwards' });
      for (const st of steps) {
        const d = (st.duration || 760) * speed;
        const anim = st.el.animate([{ transform: st.from }, { transform: st.to }], { duration: d, easing: EASE, fill: 'forwards' });
        const sd = st.el.querySelector(':scope > .fold-shade');
        if (sd) sd.animate([{ opacity: .2 }, { opacity: .34, offset: .45 }, { opacity: 0 }], { duration: d, easing: 'ease', fill: 'forwards' });
        if (!st.together) await anim.finished;
        else await wait(d * (st.gap || 0.35));
      }
    }

    return { el: stage, unfold, w, h };
  }

  // Different ways for a note to arrive before it unfolds.
  const ENTRANCES = {
    pop: [{ transform: 'scale(.55) rotate(-8deg)', opacity: 0 }, { transform: 'scale(1) rotate(0)', opacity: 1 }],
    drop: [{ transform: 'translateY(-70vh) rotate(14deg)', opacity: 0 }, { transform: 'translateY(16px) rotate(-3deg)', opacity: 1, offset: .7 }, { transform: 'translateY(-6px) rotate(1deg)', offset: .87 }, { transform: 'none', opacity: 1 }],
    spin: [{ transform: 'rotate(-220deg) scale(.25)', opacity: 0 }, { transform: 'rotate(8deg) scale(1.04)', opacity: 1, offset: .8 }, { transform: 'none', opacity: 1 }],
    flip: [{ transform: 'perspective(900px) rotateY(-180deg) scale(.7)', opacity: 0 }, { transform: 'perspective(900px) rotateY(0) scale(1)', opacity: 1 }],
    float: [{ transform: 'translateY(45vh) scale(.6) rotate(6deg)', opacity: 0 }, { transform: 'none', opacity: 1 }],
  };
  const ENTRANCE_NAMES = Object.keys(ENTRANCES);
  function enter(el, name = 'pop') {
    if (reduceMotion()) return Promise.resolve();
    const a = el.animate(ENTRANCES[name] || ENTRANCES.pop, { duration: name === 'drop' ? 900 : 700, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' });
    return a.finished;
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

  window.BebeFX = { buildFold, confetti, slider, enter, STYLES, SQUARE_STYLES, ENTRANCE_NAMES, wait, reduceMotion };
})();
