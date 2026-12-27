#!/usr/bin/env node
/* ToDoLocal · 对比度检查（零依赖）
 *
 * 读取 src/tokens.css，按 CSS 层叠算出 4 主题 × 5 强调色 的最终令牌，实算：
 *   - ink / ink-2 / ink-3 在 bg / bg-sunken / sheet / raised 上 ≥ 4.5
 *   - accent 在四种表面与 accent-soft 叠加表面上 ≥ 4.5
 *   - on-accent 对 accent ≥ 4.5
 *   - danger 对四种表面 ≥ 4.5
 *   - star / control 对四种表面 ≥ 3
 *   - on-danger 对 danger ≥ 4.5
 * 用法：node tools/check-contrast.js  （全部通过时退出码 0）
 */

'use strict';

const fs = require('fs');
const path = require('path');

const TOKENS_PATH = path.join(__dirname, '..', 'src', 'tokens.css');

const THEMES = [
  { id: 'paper', mode: 'light', name: '暖纸' },
  { id: 'night', mode: 'dark', name: '墨夜' },
  { id: 'frost', mode: 'light', name: '霜白' },
  { id: 'dusk', mode: 'dark', name: '黛夜' },
];
const ACCENTS = [
  { id: 'blue', name: '墨蓝' },
  { id: 'green', name: '松绿' },
  { id: 'red', name: '绛红' },
  { id: 'orange', name: '赭橙' },
  { id: 'purple', name: '梅紫' },
];
const SURFACES = [
  ['bg', '主纸面'],
  ['bg-sunken', '压低面'],
  ['sheet', '详情面'],
  ['raised', '浮层面'],
];

const REQUIRED_VARS = [
  '--bg', '--bg-sunken', '--sheet', '--raised',
  '--ink', '--ink-2', '--ink-3',
  '--line', '--line-strong', '--control', '--control-hover',
  '--hover', '--shimmer', '--scrim',
  '--star', '--danger', '--danger-hover', '--on-danger', '--danger-soft',
  '--accent', '--accent-hover', '--on-accent', '--accent-soft',
  '--shadow-pop', '--shadow-dialog', '--shadow-sheet',
];

/* ---------------- CSS 解析与最小层叠 ---------------- */

function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function parseBlocks(css) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  let order = 0;
  while ((m = re.exec(css))) {
    const selectors = m[1].split(',').map((s) => s.trim()).filter(Boolean);
    const decls = {};
    for (const part of m[2].split(';')) {
      const idx = part.indexOf(':');
      if (idx < 0) continue;
      const name = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (name.startsWith('--') && value) decls[name] = value;
    }
    if (Object.keys(decls).length) out.push({ selectors, decls, order: order++ });
  }
  return out;
}

/** 解析只用于 html 元素的选择器；返回 { score, test(attrs) } 或 null（不匹配）。 */
function compileSelector(sel) {
  let s = sel.trim();
  if (!s) return null;
  let score = 0;
  let isRoot = false;
  if (s.startsWith(':root')) {
    isRoot = true;
    score += 100;
    s = s.slice(5);
  }
  if (s.startsWith('html')) {
    score += 1;
    s = s.slice(4);
  }
  if (s && !s.startsWith('[')) return null; // 不支持其它组合器 / 标签
  const attrs = [];
  const re = /\[([^\]]+)\]/g;
  let m;
  let consumed = 0;
  while ((m = re.exec(s))) {
    if (m.index !== consumed) return null;
    consumed = re.lastIndex;
    const body = m[1].trim();
    const eq = body.indexOf('=');
    let name;
    let value = null;
    if (eq < 0) {
      name = body;
    } else {
      name = body.slice(0, eq).trim();
      value = body.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    }
    attrs.push({ name, value });
    score += 100;
  }
  if (consumed !== s.length) return null;
  if (!isRoot && !sel.trim().startsWith('html')) return null;
  return {
    score,
    test(attrsCtx) {
      for (const a of attrs) {
        if (!(a.name in attrsCtx)) return false;
        if (a.value !== null && attrsCtx[a.name] !== a.value) return false;
      }
      return true;
    },
  };
}

function cascade(blocks, ctxAttrs) {
  const matched = [];
  for (const block of blocks) {
    let best = -1;
    for (const sel of block.selectors) {
      const c = compileSelector(sel);
      if (c && c.test(ctxAttrs) && c.score > best) best = c.score;
    }
    if (best >= 0) matched.push({ score: best, order: block.order, decls: block.decls });
  }
  matched.sort((a, b) => a.score - b.score || a.order - b.order);
  const vars = {};
  for (const m of matched) Object.assign(vars, m.decls);
  return vars;
}

/* ---------------- 颜色与对比度 ---------------- */

function parseColor(input, label) {
  const v = String(input || '').trim();
  let m;
  if ((m = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i))) {
    let h = m[1];
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: 1,
    };
  }
  if ((m = v.match(/^rgba?\(([^)]+)\)$/i))) {
    const p = m[1].split(',').map((x) => x.trim());
    if (p.length < 3) throw new Error(`无法解析颜色 ${label}: ${input}`);
    return {
      r: Number(p[0]),
      g: Number(p[1]),
      b: Number(p[2]),
      a: p.length > 3 ? Number(p[3]) : 1,
    };
  }
  throw new Error(`无法解析颜色 ${label}: ${input}`);
}

function composite(fg, bg) {
  const a = fg.a;
  if (a >= 1) return { r: fg.r, g: fg.g, b: fg.b, a: 1 };
  return {
    r: fg.r * a + bg.r * (1 - a),
    g: fg.g * a + bg.g * (1 - a),
    b: fg.b * a + bg.b * (1 - a),
    a: 1,
  };
}

function channel(v) {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function luminance(c) {
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

function contrast(fg, bg) {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/* ---------------- 检查 ---------------- */

function main() {
  const raw = fs.readFileSync(TOKENS_PATH, 'utf8');
  const blocks = parseBlocks(stripComments(raw));
  if (!blocks.length) {
    console.error('未从 tokens.css 解析到任何变量。');
    process.exit(1);
  }

  const failures = [];
  const themeSummaries = [];
  let assertionCount = 0;

  const assert = (ok, message) => {
    assertionCount++;
    if (!ok) failures.push(message);
  };

  const fmt = (n) => n.toFixed(2);

  for (const theme of THEMES) {
    const summary = {
      id: theme.id,
      name: theme.name,
      mode: theme.mode,
      min: {},
      accentMins: {},
      worst: null,
    };
    const mins = {
      text: { v: Infinity, label: '' },
      accent: { v: Infinity, label: '' },
      onAccent: { v: Infinity, label: '' },
      danger: { v: Infinity, label: '' },
      graphic: { v: Infinity, label: '' },
      onDanger: { v: Infinity, label: '' },
    };
    const track = (key, value, label) => {
      if (value < mins[key].v) mins[key] = { v: value, label };
      if (value < 4.5 && key !== 'graphic') {
        // 由调用方按门槛断言，这里只记录极值
      }
      if (!summary.worst || value < summary.worst.value) {
        summary.worst = { value, label };
      }
    };

    for (const accent of ACCENTS) {
      const ctxAttrs = {
        'data-theme': theme.id,
        'data-accent': accent.id,
        'data-mode': theme.mode,
      };
      const vars = cascade(blocks, ctxAttrs);
      for (const key of REQUIRED_VARS) {
        if (!(key in vars)) {
          failures.push(`[${theme.id}/${accent.id}] 缺少令牌 ${key}`);
        }
      }

      const get = (name) => {
        const v = vars[name];
        if (v === undefined) throw new Error(`缺少令牌 ${name} (${theme.id}/${accent.id})`);
        return v;
      };

      const surfaces = {};
      for (const [key, cn] of SURFACES) {
        surfaces[key] = parseColor(get('--' + key), `${theme.id}/${accent.id} --${key}`);
      }
      const ink = parseColor(get('--ink'), '--ink');
      const ink2 = parseColor(get('--ink-2'), '--ink-2');
      const ink3 = parseColor(get('--ink-3'), '--ink-3');
      const accentCol = parseColor(get('--accent'), '--accent');
      const onAccent = parseColor(get('--on-accent'), '--on-accent');
      const accentSoft = parseColor(get('--accent-soft'), '--accent-soft');
      const danger = parseColor(get('--danger'), '--danger');
      const onDanger = parseColor(get('--on-danger'), '--on-danger');
      const star = parseColor(get('--star'), '--star');
      const control = parseColor(get('--control'), '--control');

      const tag = `${theme.id}（${theme.name}）/${accent.id}（${accent.name}）`;

      for (const [sKey, sCn] of SURFACES) {
        const s = surfaces[sKey];

        // 正文 / 次要 / 三级文字
        for (const [name, col] of [['ink', ink], ['ink-2', ink2], ['ink-3', ink3]]) {
          const ratio = contrast(col, s);
          assert(ratio >= 4.5, `${tag}: ${name} on --${sKey} = ${fmt(ratio)} < 4.5`);
          if (name === 'ink' || name === 'ink-2' || name === 'ink-3') {
            track('text', ratio, `${name} on --${sKey}`);
          }
        }

        // 强调色文字：直接落在表面 + 落在 accent-soft 叠加表面上
        const direct = contrast(accentCol, s);
        assert(direct >= 4.5, `${tag}: accent on --${sKey} = ${fmt(direct)} < 4.5`);
        track('accent', direct, `accent on --${sKey}`);

        const softSurface = composite(accentSoft, s);
        const onSoft = contrast(accentCol, softSurface);
        assert(onSoft >= 4.5, `${tag}: accent on accent-soft over --${sKey} = ${fmt(onSoft)} < 4.5`);
        track('accent', onSoft, `accent on accent-soft@--${sKey}`);

        // danger 文字
        const dRatio = contrast(danger, s);
        assert(dRatio >= 4.5, `${tag}: danger on --${sKey} = ${fmt(dRatio)} < 4.5`);
        track('danger', dRatio, `danger on --${sKey}`);

        // 图形：star / control
        const starRatio = contrast(star, s);
        assert(starRatio >= 3, `${tag}: star on --${sKey} = ${fmt(starRatio)} < 3`);
        track('graphic', starRatio, `star on --${sKey}`);
        const controlRatio = contrast(control, s);
        assert(controlRatio >= 3, `${tag}: control on --${sKey} = ${fmt(controlRatio)} < 3`);
        track('graphic', controlRatio, `control on --${sKey}`);
      }

      // 强调色填充上的文字
      const onAccRatio = contrast(onAccent, accentCol);
      assert(onAccRatio >= 4.5, `${tag}: on-accent on accent = ${fmt(onAccRatio)} < 4.5`);
      track('onAccent', onAccRatio, 'on-accent on accent');

      // 危险按钮上的文字
      const onDangerRatio = contrast(onDanger, danger);
      assert(onDangerRatio >= 4.5, `${tag}: on-danger on danger = ${fmt(onDangerRatio)} < 4.5`);
      track('onDanger', onDangerRatio, 'on-danger on danger');

      summary.accentMins[accent.id] = {
        text: mins.text.v,
        accent: mins.accent.v,
      };
    }

    summary.min = {
      text: mins.text,
      accent: mins.accent,
      onAccent: mins.onAccent,
      danger: mins.danger,
      graphic: mins.graphic,
      onDanger: mins.onDanger,
    };
    summary.mins = mins;
    themeSummaries.push(summary);
  }

  /* ---------------- 输出 ---------------- */

  console.log('ToDoLocal · 方向 A「纸感清单」对比度检查');
  console.log(`令牌来源：${path.relative(process.cwd(), TOKENS_PATH)}`);
  console.log(`组合：${THEMES.length} 主题 × ${ACCENTS.length} 强调色 = ${THEMES.length * ACCENTS.length} 组`);
  console.log('');

  for (const s of themeSummaries) {
    const m = s.mins;
    console.log(`【${s.name} ${s.id}】${s.mode === 'dark' ? '深色' : '浅色'} · 最低值`);
    console.log(`  正文/次要/三级文字 (≥4.5) : ${fmt(m.text.v)}  ${m.text.label}`);
    console.log(`  强调色文字 (≥4.5)         : ${fmt(m.accent.v)}  ${m.accent.label}`);
    console.log(`  on-accent 对 accent (≥4.5): ${fmt(m.onAccent.v)}  ${m.onAccent.label}`);
    console.log(`  danger 文字 (≥4.5)        : ${fmt(m.danger.v)}  ${m.danger.label}`);
    console.log(`  star/control 图形 (≥3)    : ${fmt(m.graphic.v)}  ${m.graphic.label}`);
    console.log(`  on-danger 对 danger (≥4.5): ${fmt(m.onDanger.v)}  ${m.onDanger.label}`);
    const themeMin = Math.min(m.text.v, m.accent.v, m.onAccent.v, m.danger.v, m.onDanger.v);
    console.log(`  → 文本类最低值            : ${fmt(themeMin)}（图形最低 ${fmt(m.graphic.v)}）`);
    console.log('');
  }

  if (failures.length) {
    console.error(`✗ 未通过：${failures.length} 项 / 共 ${assertionCount} 项断言`);
    for (const f of failures) console.error('  - ' + f);
    process.exit(1);
  }

  console.log(`✓ 全部通过：${assertionCount} 项断言，${THEMES.length} 主题 × ${ACCENTS.length} 强调色无低于门槛的组合。`);
  process.exit(0);
}

try {
  main();
} catch (err) {
  console.error('检查失败：' + (err && err.stack ? err.stack : err));
  process.exit(1);
}
