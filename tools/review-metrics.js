/* 在渲染进程里执行的度量脚本（被 review-shots.js 以字符串形式注入 executeJavaScript）。
   统计：文本对比度（自底向上合成半透明背景）/ 点击区尺寸 / 字号分布。 */
(function () {
  const toRgb = (s) => {
    const m = String(s).match(/rgba?\(([^)]+)\)/);
    return m ? m[1].split(',').map(Number) : null;
  };
  const lum = ([r, g, b]) => {
    const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const ratio = (a, b) => {
    const A = Array.from(a || []).map(Number), B = Array.from(b || []).map(Number);
    if (A.length < 3 || B.length < 3 || A.some(Number.isNaN) || B.some(Number.isNaN)) return NaN;
    const l1 = lum(A), l2 = lum(B), hi = Math.max(l1, l2), lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  };
  const over = (fg, a, bg) => {
    const b = Array.isArray(bg) && bg.length >= 3 ? bg : [255, 255, 255];
    return fg.slice(0, 3).map((c, i) => Math.round(c * a + b[i] * (1 - a)));
  };
  /** 自底向上合成：从最外层不透明底色开始，逐层把半透明背景叠上去。 */
  const bgStack = (el) => {
    const chain = [];
    let n = el;
    while (n && n !== document.documentElement) { chain.unshift(n); n = n.parentElement; }
    let base = toRgb(getComputedStyle(document.body).backgroundColor) || [255, 255, 255];
    if (!Array.isArray(base) || base.length < 3) base = [255, 255, 255];
    for (const node of chain) {
      const p = toRgb(getComputedStyle(node).backgroundColor);
      if (!p) continue;
      const a = p.length === 4 ? p[3] : 1;
      if (a >= 0.999) base = p.slice(0, 3);
      else if (a > 0) base = over(p, a, base);
    }
    return base;
  };
  const TEXT_SEL = '.task-title, .task-sub .ts-part, .nav-label, .nav-count, .page-titles h1, .page-date, .tb-caption, .main-footer, .footer-link, .list-count, .lists-head, .new-list-btn, .completed-head, .empty-title, .empty-desc, .d-row, .dr-value, .step-text, .d-section-title, .detail-bottom, .d-note, .pm-item, .pm-head, .st-row, .st-title, .st-hint, .mini-task-title, .mini-task-sub, .mini-d-row, .mini-d-label, .mini-head-sub, .de-lbl, .de-chip, .de-cal-day, .ed-head, .modal-title, .modal-body, .btn';
  const TARGET_SEL = 'button, .checkbox, .nav-item, .list-item, .task-star, .add-tool, .tb-btn, .mini-tb, .search-clear, .icon-btn, .tool-btn, .steps-toggle, .ts-due, .ts-remind, .ts-ws, .pm-item, .nle-color, .theme-swatch, .step-del, .ws-del, .d-delete, .dr-edit, .footer-link, .st-toggle, .st-num, .de-cal-day, .de-chip, .mini-add-due, .mini-eye, .mini-completed-head';
  const out = { theme: document.documentElement.dataset.theme, view: (typeof view !== 'undefined' ? view : '?'), mini: document.body.classList.contains('mini-mode'), text: [], targets: [] };
  const seen = new Set();
  for (const el of document.querySelectorAll(TEXT_SEL)) {
    if (!el.offsetParent) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2) continue;
    const cs = getComputedStyle(el);
    const fg = toRgb(cs.color);
    if (!fg) continue;
    const bg = bgStack(el);
    const a = fg.length === 4 ? fg[3] : 1;
    const fgc = a >= 0.999 ? fg.slice(0, 3) : over(fg, a, bg);
    const cr = ratio(fgc, bg);
    const cls = String(el.className || '');
    const key = cls.split(' ').filter((x) => !x.startsWith('ic')).join('.') || el.tagName.toLowerCase();
    const dk = key + '|' + Math.round(parseFloat(cs.fontSize) * 10) / 10 + '|' + cs.color;
    if (seen.has(dk)) continue;
    seen.add(dk);
    const size = parseFloat(cs.fontSize);
    const big = size >= 24 || (size >= 18.5 && parseInt(cs.fontWeight, 10) >= 700);
    out.text.push({
      sel: key, text: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 20), size, weight: cs.fontWeight,
      color: cs.color, bg: 'rgb(' + bg.join(',') + ')', ratio: Math.round(cr * 100) / 100, need: big ? 3 : 4.5, pass: cr >= (big ? 3 : 4.5),
    });
  }
  const seenT = new Set();
  for (const el of document.querySelectorAll(TARGET_SEL)) {
    if (!el.offsetParent) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1) continue;
    const label = (el.getAttribute('title') || el.getAttribute('aria-label') || el.textContent || String(el.className || '')).trim().replace(/\s+/g, ' ').slice(0, 24);
    const k = label + '|' + Math.round(r.width) + 'x' + Math.round(r.height);
    if (seenT.has(k)) continue;
    seenT.add(k);
    out.targets.push({ label, cls: String(el.className || '').split(' ')[0], w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 });
  }
  out.under24 = out.targets.filter((t) => Math.min(t.w, t.h) < 24).length;
  out.totalTargets = out.targets.length;
  out.minTextSize = Math.min.apply(null, out.text.map((t) => t.size));
  out.bodyFont = getComputedStyle(document.body).fontFamily;
  out.h1Font = getComputedStyle(document.querySelector('.page-titles h1')).fontFamily;
  return out;
})();
