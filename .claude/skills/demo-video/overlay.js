// Demo overlay for chrome-devtools screencasts: drawn cursor, click ripples, captions, and one-call actions
// (glide -> dwell -> click -> settle) so pacing lives here instead of in agent latency.
// Inject with evaluate_script {sourcePath: <copy of this file>, format: "script"}; idempotent.
// CSSOM + Web Animations + createElementNS only, so strict CSP / Trusted Types pages still work.
(() => {
  if (window.__demo) return "already";
  // ms. Pauses inside an action come from here (dwell 550 + the glide's easing tail reads as ~0.75s on screen).
  // Pauses between actions are agent latency; demo_trim --hold (0.8s) caps those.
  const T = { glide: 550, dwell: 550, settle: 800, key: 85 };
  const root = document.documentElement;
  const KEY = "__demo_cursor_pos";
  const Z = "2147483647";
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let lastMove = 0;

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M4 2 L20 12.5 L12.8 13.9 L17.1 21.5 L14.1 23.1 L9.8 15.4 L4 20 Z");
  path.setAttribute("fill", "#111");
  path.setAttribute("stroke", "#fff");
  path.setAttribute("stroke-width", "1.5");
  path.setAttribute("stroke-linejoin", "round");
  svg.appendChild(path);
  svg.style.cssText = "width:100%;height:100%;display:block";
  const cursor = document.createElement("div");
  cursor.style.cssText = `position:fixed;left:0;top:0;width:26px;height:26px;z-index:${Z};pointer-events:none;` +
    "will-change:transform;filter:drop-shadow(0 1px 2px rgba(0,0,0,.4))";
  cursor.appendChild(svg);

  let pos;
  try { pos = JSON.parse(sessionStorage.getItem(KEY)); } catch {}
  pos = pos || { x: innerWidth * 0.5, y: innerHeight * 0.6 };
  const place = (x, y, ms = T.glide) => {
    cursor.style.transition = `transform ${ms}ms cubic-bezier(.3,.7,.4,1)`;
    cursor.style.transform = `translate(${x - 4}px, ${y - 2}px)`;
    pos = { x, y };
    try { sessionStorage.setItem(KEY, JSON.stringify(pos)); } catch {}
  };
  place(pos.x, pos.y, 0);

  const ripple = (x, y) => {
    const r = document.createElement("div");
    r.style.cssText = `position:fixed;left:${x - 20}px;top:${y - 20}px;width:40px;height:40px;border-radius:50%;` +
      `z-index:${Z};pointer-events:none;background:rgba(255,70,50,.3);border:3px solid rgba(255,70,50,.85);box-sizing:border-box`;
    root.appendChild(r);
    r.animate([{ transform: "scale(.3)", opacity: 1 }, { transform: "scale(1.7)", opacity: 0 }],
      { duration: 550, easing: "ease-out" }).onfinish = () => r.remove();
  };

  const caption = document.createElement("div");
  caption.style.cssText = `position:fixed;left:50%;bottom:36px;transform:translateX(-50%);z-index:${Z};pointer-events:none;` +
    "background:rgba(17,17,17,.88);color:#fff;font:600 22px/1.35 system-ui,-apple-system,sans-serif;padding:12px 20px;" +
    "border-radius:12px;max-width:80vw;text-align:center;opacity:0;transition:opacity .3s";

  // Magenta corner square shown while an action runs. demo_trim reads it to keep action frames exactly
  // (pixel motion misses a faint ripple or a few typed chars) and crops it out on render.
  const marker = document.createElement("div");
  marker.style.cssText = `position:fixed;right:0;bottom:0;width:6px;height:6px;background:#f0f;z-index:${Z};` +
    "pointer-events:none;display:none";
  let markOff;
  const mark = (on, ms) => {
    clearTimeout(markOff);
    marker.style.display = on ? "block" : "none";
    if (on && ms) markOff = setTimeout(() => mark(false), ms);
  };

  // Real (CDP) input from the plain hover/click tools still drives the cursor; our own synthetic events are skipped.
  addEventListener("mousemove", e => {
    if (!e.isTrusted || (e.clientX === pos.x && e.clientY === pos.y)) return;
    lastMove = performance.now();
    place(e.clientX, e.clientY);
    mark(true, T.glide);
  }, { capture: true, passive: true });
  addEventListener("mousedown", e => {
    if (!e.isTrusted) return;
    if (performance.now() - lastMove < T.glide) place(e.clientX, e.clientY, 80);
    ripple(e.clientX, e.clientY);
    mark(true, 600);
  }, { capture: true, passive: true });

  // SPAs sometimes wipe <html> children; keep ours attached.
  const attach = () => { for (const el of [caption, cursor, marker]) if (!el.isConnected) root.appendChild(el); };
  attach();
  new MutationObserver(attach).observe(root, { childList: true });

  // Bring el into view (smoothly, only if needed), glide there, return the point and the element a real click would hit.
  const aim = async el => {
    if (!el) throw new Error("__demo: element not found");
    let r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) {
      el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      await sleep(500);
      r = el.getBoundingClientRect();
    }
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x !== pos.x || y !== pos.y) { place(x, y); await sleep(T.glide); }
    const hit = document.elementFromPoint(x, y);
    return { x, y, target: hit && el.contains(hit) ? hit : el };
  };

  const press = (el, x, y) => {
    const m = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0 };
    const p = { ...m, pointerId: 1, pointerType: "mouse", isPrimary: true };
    el.dispatchEvent(new PointerEvent("pointerover", p));
    el.dispatchEvent(new MouseEvent("mouseover", m));
    el.dispatchEvent(new PointerEvent("pointermove", p));
    el.dispatchEvent(new MouseEvent("mousemove", m));
    el.dispatchEvent(new PointerEvent("pointerdown", { ...p, buttons: 1 }));
    if (el.dispatchEvent(new MouseEvent("mousedown", { ...m, buttons: 1 }))) {
      (el.closest("input,textarea,select,button,a,[tabindex],[contenteditable]") || el).focus?.({ preventScroll: true });
    }
    el.dispatchEvent(new PointerEvent("pointerup", p));
    el.dispatchEvent(new MouseEvent("mouseup", m));
    el.dispatchEvent(new MouseEvent("click", m)); // runs default actions: links navigate, buttons submit, boxes toggle
  };

  const label = el => `${el.tagName.toLowerCase()} "${(el.innerText || el.value || el.ariaLabel || "").trim().slice(0, 40)}"`;

  window.__demo = {
    config: o => Object.assign(T, o),
    // Glide to el and rest there (pointing something out without clicking).
    async point(el) {
      try { mark(true); await aim(el); await sleep(T.dwell); } finally { mark(false); }
      await sleep(T.settle);
      return label(el);
    },
    // Glide, dwell, click, settle. A click that loads a new page surfaces as "Execution context was destroyed".
    async click(el) {
      try {
        mark(true);
        const { x, y, target } = await aim(el);
        await sleep(T.dwell);
        ripple(x, y);
        press(target, x, y);
      } finally { mark(false); }
      await sleep(T.settle);
      return label(el);
    },
    // Click el (if given), then type one char at a time, then settle. Submit with press_key Enter (trusted).
    async type(el, text) {
      let f;
      try {
        mark(true);
        if (el) {
          const { x, y, target } = await aim(el);
          await sleep(T.dwell);
          ripple(x, y);
          press(target, x, y);
          await sleep(T.settle / 2);
        }
        f = document.activeElement;
        for (const ch of text) {
          if (!document.execCommand("insertText", false, ch) && f && "value" in f) {
            Object.getOwnPropertyDescriptor(Object.getPrototypeOf(f), "value").set.call(f, f.value + ch);
            f.dispatchEvent(new Event("input", { bubbles: true }));
          }
          await sleep(T.key * (0.7 + Math.random() * 0.6));
        }
      } finally { mark(false); }
      await sleep(T.settle);
      return f ? label(f) : "no focused element";
    },
    // Shows a caption bar; caption() or caption("") hides it.
    caption(text) {
      if (text) caption.textContent = text;
      caption.style.opacity = text ? "1" : "0";
    },
    wait: ms => sleep(ms ?? T.settle),
  };
  return "ok";
})();
