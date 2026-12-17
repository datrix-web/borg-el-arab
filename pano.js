/* K34 · 2034 - the seat view: four directions you drag between.
   The turn is a directional push, not a blend: the frame you turn towards slides in from the
   edge it belongs to while the one you leave slides out the other way, 260 ms, so the two are
   never both half-visible. Inside a frame the drag is a real pan that eases back; vertical drag
   tilts within the current frame and clamps, it never swaps frames.
   Order round the seat: ahead, right, behind, left, wrapping. */
(function () {
  const api = {};
  window.PANO = api;
  api.ready = false;
  api.yaw = 0;            /* degrees, 0 = ahead, 90 = right, 180 = behind, 270 = left */
  api.tilt = 0;
  api.frames = [];        /* in push order: ahead, right, behind, left */

  let host = null, A = null, B = null, idx = 0, busy = false;
  let acc = 0, tiltPx = 0, dragging = false, lastX = 0, lastY = 0, lx = 0, raf = 0, alive = false;
  const PAN_MAX = 120, TILT_MAX = 60;
  let PUSH_MS = 260;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function mkImg() {
    const i = document.createElement('img');
    i.alt = ''; i.draggable = false;
    i.style.cssText = 'position:absolute;top:0;left:50%;height:100%;width:auto;max-width:none;' +
      'opacity:1;will-change:transform;pointer-events:none;transform-origin:50% 50%;' +
      'transform:translate(-50%,0)';
    return i;
  }

  api.mount = function (el) {
    host = el;
    if (A) return;
    host.innerHTML = '';
    host.style.overflow = 'hidden';
    A = mkImg(); B = mkImg();
    B.style.opacity = '0';
    host.appendChild(A); host.appendChild(B);
    bindDrag(host);
    api.ready = true; alive = true; tick();
  };

  function place(el, dx, dy, extra) {
    el.style.transform = 'translate(calc(-50% + ' + dx.toFixed(1) + 'px),' + dy.toFixed(1) + 'px)' + (extra || '');
  }

  function pan() {
    const d = Math.max(-PAN_MAX, Math.min(PAN_MAX, acc));
    place(A, -d, tiltPx);
  }

  function push(dir) {
    if (busy || api.frames.length < 2) return;
    busy = true;
    const next = (idx + dir + api.frames.length) % api.frames.length;
    B.src = api.frames[next];
    B.style.transition = 'none';
    place(B, dir > 0 ? 900 : -900, tiltPx);
    B.style.opacity = '1';
    /* force the browser to take that position before the transition starts */
    void B.offsetWidth;
    const ms = reduce ? 0 : PUSH_MS;
    A.style.transition = B.style.transition = 'transform ' + ms + 'ms cubic-bezier(.22,.7,.2,1)';
    place(A, dir > 0 ? -900 : 900, tiltPx);
    place(B, 0, tiltPx);
    setTimeout(function () {
      A.src = api.frames[next];
      A.style.transition = B.style.transition = 'none';
      place(A, 0, tiltPx);
      B.style.opacity = '0';
      place(B, 0, tiltPx);
      idx = next; busy = false; acc = 0;
      api.yaw = idx * 90;
      api.frame = next;
    }, ms + 20);
    api.yaw = ((idx + dir + 4) % 4) * 90;
  }

  function tick() {
    if (!alive) return;
    raf = requestAnimationFrame(tick);
    if (!dragging && !busy) {
      if (lx) { acc += lx; lx *= 0.9; if (Math.abs(lx) < 0.2) lx = 0;
        if (acc > PAN_MAX) { acc = PAN_MAX; lx = 0; push(1); } else if (acc < -PAN_MAX) { acc = -PAN_MAX; lx = 0; push(-1); }
        else pan(); }
    }
  }

  function bindDrag(el) {
    el.style.touchAction = 'none';
    el.addEventListener('pointerdown', function (e) {
      dragging = true; lastX = e.clientX; lastY = e.clientY; lx = 0;
      el.setPointerCapture && el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', function (e) {
      if (!dragging || busy) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      acc += dx;
      tiltPx = Math.max(-TILT_MAX, Math.min(TILT_MAX, tiltPx + dy * 0.6));
      if (acc > PAN_MAX) { acc = PAN_MAX; push(1); }
      else if (acc < -PAN_MAX) { acc = -PAN_MAX; push(-1); }
      else pan();
      api.tilt = tiltPx;
    });
    function up() { dragging = false; if (!reduce) lx = 0; }
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('pointerleave', up);
  }

  /* urls arrive as ahead, left, behind, right (the order the frames are named in);
     the push walks ahead, right, behind, left */
  api.setFrames = function (urls, yaw) {
    const u = urls || [];
    api.frames = [u[0], u[3], u[2], u[1]].filter(Boolean);
    idx = Math.min(3, Math.max(0, Math.round((yaw || 0) / 90)));
    acc = 0; tiltPx = 0; busy = false;
    api.yaw = idx * 90;
    if (!A) return;
    if (!api.frames.length) { A.style.opacity = '0'; return; }
    A.src = api.frames[idx];
    A.style.transition = 'none';
    place(A, 0, 0);
    A.style.opacity = '1';
    if (host) host.classList.add('on');
  };
  api.slow = function (ms) { PUSH_MS = ms || 260; };   /* test hook: hold the push open for a screenshot */
  api.setDy = function () { /* nothing to correct: a push never shows two frames at once */ };
  api.resize = function () { if (A) pan(); };
  api.stop = function () { alive = false; if (raf) cancelAnimationFrame(raf); raf = 0; };
  api.look = function (yawDeg, tilt) {
    if (busy) return;
    const want = ((Math.round((yawDeg || 0) / 90) % 4) + 4) % 4;
    idx = want; api.yaw = idx * 90;
    tiltPx = Math.max(-TILT_MAX, Math.min(TILT_MAX, (tilt || 0) * 10));
    if (A && api.frames.length) { A.src = api.frames[idx]; place(A, 0, tiltPx); }
  };
})();
