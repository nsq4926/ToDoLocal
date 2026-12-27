'use strict';

/* electron-builder afterPack 钩子：裁剪打包产物里用不到的文件，减小绿色版体积。
 * - 删除 resources/default_app.asar（Electron 自带演示应用）。
 * - 兜底语言包：locales 只保留 zh-CN.pak、en-US.pak，其余删除
 *   （即使 electronLanguages 配置未生效或被后续步骤覆盖也能裁剪）。
 */
const fs = require('fs');
const path = require('path');

const KEEP_LOCALES = new Set(['zh-CN.pak', 'en-US.pak']);

function trimLocales(localesDir, removedCounter) {
  try {
    if (!fs.existsSync(localesDir)) return false;
    const entries = fs.readdirSync(localesDir);
    const presentKept = [];
    for (const name of KEEP_LOCALES) {
      if (!entries.includes(name)) continue;
      try {
        if (fs.statSync(path.join(localesDir, name)).isFile()) presentKept.push(name);
      } catch (_) { /* 忽略单个文件 */ }
    }
    if (!presentKept.length) {
      console.log(`[after-pack] locales 目录未找到 zh-CN.pak / en-US.pak，跳过裁剪（${localesDir}）`);
      return true;
    }
    for (const name of KEEP_LOCALES) {
      if (!presentKept.includes(name)) console.warn(`[after-pack] 未找到语言包 ${name}，仍继续裁剪其余 .pak`);
    }
    let deleted = 0;
    for (const name of entries) {
      if (!/\.pak$/i.test(name) || KEEP_LOCALES.has(name)) continue;
      const full = path.join(localesDir, name);
      try {
        const st = fs.statSync(full);
        // 只删 .pak 普通文件，其它文件与目录一律不动。
        if (!st.isFile()) continue;
        fs.rmSync(full, { force: true });
        deleted += 1;
        removedCounter.count += 1;
      } catch (err) {
        console.warn(`[after-pack] 删除 ${name} 失败：${err.message}`);
      }
    }
    console.log(`[after-pack] locales 裁剪完成（${localesDir}）：保留 ${presentKept.join(' / ')}，删除 ${deleted} 个 .pak`);
    return true;
  } catch (err) {
    console.warn(`[after-pack] 裁剪 locales 失败（${localesDir}）：${err.message}`);
    return false;
  }
}

async function afterPack(context) {
  const appOutDir = context && context.appOutDir;
  if (!appOutDir) {
    console.log('[after-pack] 缺少 appOutDir，跳过裁剪');
    return;
  }
  const resources = path.join(appOutDir, 'resources');
  const removed = { count: 0 };

  const defaultApp = path.join(resources, 'default_app.asar');
  try {
    if (fs.existsSync(defaultApp)) {
      const size = fs.statSync(defaultApp).size;
      fs.rmSync(defaultApp, { force: true });
      removed.count += 1;
      console.log(`[after-pack] 已删除 default_app.asar（${size} 字节）`);
    } else {
      console.log('[after-pack] 未找到 default_app.asar，跳过');
    }
  } catch (err) {
    console.warn(`[after-pack] 删除 default_app.asar 失败：${err.message}`);
  }

  // Windows / Linux 的 locales 在 appOutDir/locales；顺带兼容 resources/locales 的结构。
  const localesA = path.join(appOutDir, 'locales');
  const localesB = path.join(resources, 'locales');
  let trimmed = trimLocales(localesA, removed);
  if (localesB !== localesA && fs.existsSync(localesB)) trimmed = trimLocales(localesB, removed) || trimmed;
  if (!trimmed) console.log('[after-pack] 未找到 locales 目录，跳过语言包裁剪');
  if (removed.count) console.log(`[after-pack] 裁剪完成，共删除 ${removed.count} 项`);
}

module.exports = afterPack;
module.exports.afterPack = afterPack;
