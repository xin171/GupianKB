// ==UserScript==
// @name         五资产行情复制（GupianKB）
// @namespace    gupiankb.quotes
// @version      1.0.0
// @description  获取五只 ETF 最新价，复制为看板可直接导入的 JSON
// @match        *://*/*
// @grant        none
// @run-at       document-idle
// @noframes
// ==/UserScript==

/*
 * 用法：
 *   1. 在 X 浏览器的用户脚本管理中添加本文件。
 *   2. 打开任意网页，右下角会出现「复制行情」按钮。
 *   3. 点击按钮，五只 ETF 最新价会以 JSON 复制到剪贴板，例如：
 *      [{"code":"sh563020","name":"红利低波ETF易方达","price":1.217}, ...]
 *   4. 打开看板 → 行情导入 → 粘贴行情 → 解析并填入。
 *
 * 数据来源：东方财富行情接口（JSONP，无需额外权限）。
 * 若自动复制失败，会弹出文本框，长按全选复制即可。
 */

(function () {
  'use strict';

  if (window.top !== window.self) return;
  if (document.getElementById('__gupian_quote_btn')) return;

  var ITEMS = [
    { secid: '1.563020', code: 'sh563020' },
    { secid: '1.513100', code: 'sh513100' },
    { secid: '1.511130', code: 'sh511130' },
    { secid: '0.159985', code: 'sz159985' },
    { secid: '1.518880', code: 'sh518880' }
  ];

  var ENDPOINT = 'https://push2.eastmoney.com/api/qt/ulist.np/get';
  var BTN_ID = '__gupian_quote_btn';

  // ---------- 获取行情（JSONP，绕过跨域限制） ----------
  function fetchQuotes() {
    return new Promise(function (resolve, reject) {
      var cb = '__gupianQuote_' + Date.now() + '_' + Math.floor(Math.random() * 1e6);
      var script = document.createElement('script');
      var timer = null;
      var done = false;

      function cleanup() {
        done = true;
        if (timer) clearTimeout(timer);
        try { delete window[cb]; } catch (e) { window[cb] = undefined; }
        if (script && script.parentNode) script.parentNode.removeChild(script);
      }

      timer = setTimeout(function () {
        if (done) return;
        cleanup();
        reject(new Error('请求超时'));
      }, 12000);

      window[cb] = function (data) {
        if (done) return;
        cleanup();
        resolve(data);
      };

      script.async = true;
      script.onerror = function () {
        if (done) return;
        cleanup();
        reject(new Error('网络请求失败'));
      };
      script.src = ENDPOINT +
        '?cb=' + cb +
        '&fltt=2' +
        '&secids=' + ITEMS.map(function (x) { return x.secid; }).join(',') +
        '&fields=f12,f14,f2' +
        '&_=' + Date.now();

      (document.head || document.documentElement).appendChild(script);
    });
  }

  // ---------- 转成看板需要的格式 ----------
  function normalize(data) {
    var diff = (data && data.data && Array.isArray(data.data.diff)) ? data.data.diff : [];
    var byCode = {};
    diff.forEach(function (item) {
      var code = String(item.f12 || '');
      var price = Number(item.f2);
      if (code && isFinite(price)) {
        byCode[code] = { name: String(item.f14 || ''), price: price };
      }
    });

    return ITEMS.map(function (item) {
      var digits = item.code.slice(2);
      var q = byCode[digits];
      if (!q || !(q.price > 0)) return null;
      return { code: item.code, name: q.name || digits, price: q.price };
    }).filter(Boolean);
  }

  // ---------- 复制到剪贴板 ----------
  function copyText(text) {
    if (typeof GM_setClipboard === 'function') {
      try { GM_setClipboard(text, 'text'); return Promise.resolve(true); } catch (e) { /* 继续尝试 */ }
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        return navigator.clipboard.writeText(text).then(function () { return true; }, function () {
          return legacyCopy(text);
        });
      } catch (e) { /* 继续尝试 */ }
    }

    return Promise.resolve(legacyCopy(text));
  }

  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    if (ta.parentNode) ta.parentNode.removeChild(ta);
    return ok;
  }

  // ---------- 复制失败时的兜底面板 ----------
  function showPanel(text, message) {
    var old = document.getElementById('__gupian_quote_panel');
    if (old && old.parentNode) old.parentNode.removeChild(old);

    var panel = document.createElement('div');
    panel.id = '__gupian_quote_panel';
    panel.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:16px;';

    var box = document.createElement('div');
    box.style.cssText = 'background:#fff;border-radius:12px;padding:14px;width:100%;max-width:440px;box-shadow:0 10px 34px rgba(0,0,0,.25);';

    var title = document.createElement('div');
    title.style.cssText = 'font-size:14px;font-weight:600;color:#333;margin-bottom:8px;line-height:1.5;';
    title.textContent = message;

    box.appendChild(title);

    var ta = null;
    if (text) {
      ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'width:100%;height:170px;padding:8px;border:1px solid #ddd;border-radius:8px;font-size:12px;font-family:monospace;line-height:1.5;';
      box.appendChild(ta);
    }

    var actions = document.createElement('div');
    actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:10px;';

    if (text) {
      var copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.textContent = '再试一次复制';
      copyBtn.style.cssText = 'padding:8px 12px;border:none;border-radius:8px;background:#3498db;color:#fff;font-size:13px;';
      copyBtn.onclick = function () {
        copyText(text).then(function (ok) {
          if (ok) copyBtn.textContent = '已复制';
        });
      };
      actions.appendChild(copyBtn);
    }

    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '关闭';
    closeBtn.style.cssText = 'padding:8px 12px;border:none;border-radius:8px;background:#eef1f4;color:#333;font-size:13px;';
    closeBtn.onclick = function () {
      if (panel.parentNode) panel.parentNode.removeChild(panel);
    };
    actions.appendChild(closeBtn);

    box.appendChild(actions);
    panel.appendChild(box);
    document.body.appendChild(panel);

    if (ta) { ta.focus(); ta.select(); }
  }

  // ---------- 按钮主流程 ----------
  function run() {
    var btn = document.getElementById(BTN_ID);
    if (!btn || btn.disabled) return;

    btn.disabled = true;
    btn.textContent = '获取中…';

    fetchQuotes().then(function (data) {
      var quotes = normalize(data);
      if (!quotes.length) throw new Error('未获取到行情');

      var text = JSON.stringify(quotes);
      return copyText(text).then(function (ok) {
        if (ok) {
          btn.textContent = '已复制 ' + quotes.length + ' 条 ✓';
          setTimeout(function () {
            btn.textContent = '复制行情';
            btn.disabled = false;
          }, 2200);
        } else {
          btn.textContent = '复制行情';
          btn.disabled = false;
          showPanel(text, '自动复制失败，请长按下方内容全选复制：');
        }
      });
    }).catch(function (err) {
      btn.textContent = '复制行情';
      btn.disabled = false;
      showPanel('', '获取行情失败：' + (err && err.message ? err.message : '未知错误'));
    });
  }

  // ---------- 挂载按钮 ----------
  function mount() {
    if (!document.body || document.getElementById(BTN_ID)) return;

    var btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.textContent = '复制行情';
    btn.style.cssText = [
      'position:fixed',
      'right:14px',
      'bottom:calc(84px + env(safe-area-inset-bottom, 0px))',
      'z-index:2147483646',
      'padding:10px 14px',
      'border:none',
      'border-radius:22px',
      'background:#3498db',
      'color:#fff',
      'font-size:13px',
      'font-weight:600',
      'box-shadow:0 3px 12px rgba(0,0,0,.28)',
      'opacity:.94'
    ].join(';');
    btn.addEventListener('click', run);
    document.body.appendChild(btn);
  }

  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
})();
