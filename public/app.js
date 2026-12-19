(function () {
  'use strict';

  /* ============================================================
     画同频 · 双人你画我猜（两设备房间版）
     - 前端通过 REST + SSE 与服务端同步
     - 画手与猜画人分屏；猜画人作画阶段的快照里没有答案
     ============================================================ */

  var DATA = window.HUATONGPIN_DATA;
  var root = document.getElementById('screen-root');
  var layerRoot = document.getElementById('layer-root');
  var netRoot = document.getElementById('net-root');
  var toastEl = document.getElementById('toast');
  if (!DATA) {
    root.innerHTML = '<div class="screen screen-loading"><div class="loading-box"><div class="loading-text">游戏数据没有加载成功，请刷新页面再试一次。</div></div></div>';
    return;
  }

  var PROFILE_KEY = 'huatongpin_profile_v1';
  var MEMBER_KEY = 'huatongpin_room_v1';
  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  var COLORS = [
    { name: '墨黑', hex: '#33232c' }, { name: '珊瑚', hex: '#f26b50' }, { name: '暖黄', hex: '#e1a72f' },
    { name: '草绿', hex: '#58a478' }, { name: '天空蓝', hex: '#5c8fdb' }, { name: '葡萄紫', hex: '#9270d3' }, { name: '木棕', hex: '#996a4c' }
  ];
  var ERASER_COLOR = '#fffdf8';
  var BRUSH_SIZES = [8, 16, 28];
  var SIZE_LABELS = { 8: '细笔', 16: '中笔', 28: '粗笔' };
  var TIERS = [
    { min: 4, title: '神笔马良', tag: '你刚下笔，我就知道答案', desc: '四幅画全部猜中！不是画得有多标准，是你们真的懂对方的脑回路。' },
    { min: 2, title: '心有灵犀', tag: '你的奇思妙想，我接住了', desc: '大部分画都被猜中，你们之间有一套只有彼此懂的语言。' },
    { min: 1, title: '灵魂画手', tag: '差一点，就画进心里了', desc: '只猜中了一幅，但每一笔都在认真表达。下一局，默契正在加载。' },
    { min: 0, title: '抽象派搭档', tag: '看不懂，但很好笑', desc: '四幅画都没猜中，却拥有了四张只属于彼此的灵魂作品。下一局，说不定就通了。' }
  ];
  var BURST = [
    { ch: '♥', x: -86, y: -54, r: -28, d: 0, c: '#F26B50', s: 22 }, { ch: '✦', x: 82, y: -70, r: 22, d: 40, c: '#33232C', s: 18 },
    { ch: '●', x: -110, y: 24, r: 0, d: 80, c: '#B5A2E7', s: 13 }, { ch: '♥', x: 104, y: 8, r: 26, d: 20, c: '#33232C', s: 17 },
    { ch: '✦', x: -36, y: -88, r: 18, d: 100, c: '#FFFCF6', s: 20 }, { ch: '●', x: 42, y: 64, r: 0, d: 60, c: '#F26B50', s: 12 },
    { ch: '✦', x: 130, y: -32, r: 32, d: 110, c: '#B5A2E7', s: 16 }, { ch: '♥', x: -140, y: -22, r: -18, d: 50, c: '#33232C', s: 15 },
    { ch: '●', x: -62, y: 66, r: 0, d: 90, c: '#FFD166', s: 14 }, { ch: '✦', x: 64, y: -18, r: -24, d: 120, c: '#FFFCF6', s: 14 }
  ];

  /* ---------- 1. 小工具 ---------- */
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) { return ESC_MAP[ch]; });
  }
  function sanitizeName(value) {
    var text = String(value == null ? '' : value).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
    return Array.from(text).slice(0, 8).join('');
  }
  function fmtDate(date) {
    var d = date instanceof Date && !isNaN(date.getTime()) ? date : new Date();
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate());
  }
  function readLocal(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; } }
  function writeLocal(key, value) {
    try {
      if (value === null || value === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { /* 无痕模式静默降级 */ }
  }
  function loadProfile() {
    var raw = readLocal(PROFILE_KEY); var out = { name: '', last: null };
    if (raw && typeof raw === 'object') {
      out.name = sanitizeName(raw.name);
      if (raw.last && typeof raw.last === 'object') {
        out.last = {
          a: sanitizeName(raw.last.a), b: sanitizeName(raw.last.b),
          score: Math.max(0, Math.min(100, Math.floor(Number(raw.last.score) || 0))),
          hits: Math.max(0, Math.min(4, Math.floor(Number(raw.last.hits) || 0)))
        };
      }
    }
    return out;
  }
  function loadMember() {
    var raw = readLocal(MEMBER_KEY);
    if (!raw || typeof raw !== 'object') return null;
    var code = String(raw.roomCode || '').toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(code) || typeof raw.token !== 'string' || raw.token.length < 8) return null;
    return { roomCode: code, seat: raw.seat === 1 ? 1 : 0, token: raw.token, name: sanitizeName(raw.name) };
  }
  function saveProfile() { writeLocal(PROFILE_KEY, profile); }
  function setMember(next) { member = next; writeLocal(MEMBER_KEY, next); }
  function parseRoomHash() {
    var m = /^#room=([A-Za-z0-9]{4})$/.exec(location.hash || '');
    return m ? m[1].toUpperCase() : '';
  }
  function setHash(code) {
    var next = location.pathname + location.search + (code ? '#room=' + code : '');
    try { history.replaceState(null, '', next); } catch (e) {
      if (code) location.hash = 'room=' + code;
      else if (location.hash) location.hash = '';
    }
  }
  function inviteLink(code) { return location.origin + location.pathname + '#room=' + code; }
  function publicBaseLink() { return /^https?:$/.test(location.protocol) ? location.origin + location.pathname : ''; }
  function copyText(text) {
    return new Promise(function (resolve) {
      function fallback() {
        try {
          var ta = document.createElement('textarea');
          ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
          document.body.appendChild(ta); ta.focus(); ta.select();
          try { ta.setSelectionRange(0, ta.value.length); } catch (e) { /* ignore */ }
          var ok = document.execCommand('copy'); document.body.removeChild(ta); resolve(!!ok);
        } catch (e) { resolve(false); }
      }
      try {
        if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(function () { resolve(true); }).catch(fallback);
        else fallback();
      } catch (e) { fallback(); }
    });
  }

  /* ---------- 2. 图标与插画 ---------- */
  var ICON_PATHS = {
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>', back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.9-3M4 4v5h5M4 13a8 8 0 0 0 14.9 3M20 20v-5h-5"/>',
    sparkle: '<path d="M12 2.5c1.3 5.3 3.7 7.7 9 9-5.3 1.3-7.7 3.7-9 9-1.3-5.3-3.7-7.7-9-9 5.3-1.3 7.7-3.7 9-9Z"/>',
    heart: '<path d="M12 20.5S3.8 15.5 3.8 9.3A4.5 4.5 0 0 1 12 6.6a4.5 4.5 0 0 1 8.2 2.7c0 6.2-8.2 11.2-8.2 11.2Z" fill="currentColor" stroke="none"/>',
    lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
    copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M5 15.5V6.5a2 2 0 0 1 2-2h9"/>',
    chevron: '<path d="M6 9l6 6 6-6"/>', enter: '<path d="M10 17l5-5-5-5M15 12H3M21 4v16"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.3V12l3.2 2"/>',
    brush: '<path d="M14.5 3.5l6 6-8.8 8.8-4.2.6.6-4.2L14.5 3.5Z"/><path d="M11.5 7.5l5 5M5.5 16.5c-2 1.5-2.5 3.5-2 4.5 1 .5 3 0 4.5-2"/>',
    eraser: '<path d="M8 20l-4.5-4.5a2 2 0 0 1 0-2.8l8-8a2 2 0 0 1 2.8 0l4.2 4.2a2 2 0 0 1 0 2.8L12.8 20H8Z"/><path d="M7 11l6.5 6.5M14 20h6"/>',
    undo: '<path d="M9 7L4 12l5 5"/><path d="M4 12h10a6 6 0 0 1 6 6v1"/>',
    trash: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l.8 12a2 2 0 0 0 2 1.8h5.4a2 2 0 0 0 2-1.8l.8-12M10 11v6M14 11v6"/>',
    eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="2.8"/>',
    gallery: '<rect x="3.5" y="4" width="17" height="16" rx="2.5"/><path d="M4 16l4.2-4.5 3.3 3 2.5-2.5L20 17"/><circle cx="15.5" cy="8.8" r="1.3"/>'
  };
  function svgIcon(name, size) {
    return '<svg class="ico" width="' + (size || 20) + '" height="' + (size || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (ICON_PATHS[name] || '') + '</svg>';
  }
  function brandMark() {
    return '<svg class="brand-mark" viewBox="0 0 40 28" aria-hidden="true" focusable="false"><circle cx="14" cy="14" r="10.5" fill="#F26B50" stroke="#33232C" stroke-width="2.6"/><circle cx="26" cy="14" r="10.5" fill="#B5A2E7" stroke="#33232C" stroke-width="2.6"/></svg>';
  }
  function brandHTML(extra) { return '<div class="brand ' + (extra || '') + '">' + brandMark() + '<span>画同频</span></div>'; }
  function blobSVG(who, cls) {
    var p1 = who === 1;
    var fill = p1 ? '#B5A2E7' : '#F36B50'; var shine = p1 ? '#EEE7FF' : '#FFD2C6'; var cheek = p1 ? '#FFC0B8' : '#FFB29F';
    var eyes = p1
      ? '<path d="M39.5 62 Q46 54.5 52.5 62" fill="none" stroke="#33232C" stroke-width="4.5" stroke-linecap="round"/><circle cx="77" cy="61" r="4.6" fill="#33232C"/>'
      : '<circle cx="46" cy="61" r="4.6" fill="#33232C"/><circle cx="77" cy="61" r="4.6" fill="#33232C"/>';
    var mouth = p1
      ? '<ellipse cx="60" cy="80" rx="7.5" ry="9" fill="#33232C"/><ellipse cx="60" cy="84.5" rx="4" ry="2.8" fill="#FF9784"/>'
      : '<path d="M51 77 Q60 87 69 77" fill="none" stroke="#33232C" stroke-width="4.5" stroke-linecap="round"/>';
    return '<svg class="blob-svg ' + (cls || '') + '" viewBox="0 0 120 122" aria-hidden="true" focusable="false">' +
      '<path d="M18 63 C16 36 32 15 60 14 C88 13 105 34 104 63 C104 92 87 108 60 108 C32 109 18 92 18 63Z" fill="' + fill + '" stroke="#33232C" stroke-width="4.5" stroke-linejoin="round"/>' +
      '<path d="M31 43 Q37 29 51 26" fill="none" stroke="' + shine + '" stroke-width="5" stroke-linecap="round"/>' + eyes +
      '<circle cx="31" cy="79" r="7" fill="' + cheek + '" opacity=".9"/><circle cx="88" cy="79" r="7" fill="' + cheek + '" opacity=".9"/>' + mouth + '</svg>';
  }
  function heartIcon(cls) {
    return '<svg class="heart-icon ' + cls + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 20.5S3.8 15.5 3.8 9.3A4.5 4.5 0 0 1 12 6.6a4.5 4.5 0 0 1 8.2 2.7c0 6.2-8.2 11.2-8.2 11.2Z" fill="currentColor"/></svg>';
  }

  function heroSVG() {
    return [
      '<svg class="hero-art" viewBox="0 0 360 238" role="img" aria-label="两个可爱的小团子，一个拿着画笔在画板上画太阳，另一个在旁边猜答案">',
      '<defs><pattern id="artDots" width="18" height="18" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.4" fill="#33232c" opacity=".13"/></pattern><clipPath id="artClip"><rect width="360" height="238"/></clipPath></defs>',
      '<g clip-path="url(#artClip)">',
      '<rect width="360" height="238" fill="#FFD36E"/><rect width="360" height="238" fill="url(#artDots)"/>',
      '<circle cx="62" cy="164" r="84" fill="#FFF1C2" opacity=".55"/><circle cx="302" cy="154" r="78" fill="#FFF1C2" opacity=".44"/>',
      '<g class="twinkle t1" transform="translate(27 108)"><path d="M0 -10 Q1.6 -1.6 10 0 Q1.6 1.6 0 10 Q-1.6 1.6 -10 0 Q-1.6 -1.6 0 -10Z" fill="#FFFCF6"/></g>',
      '<g class="twinkle t2" transform="translate(333 112)"><path d="M0 -10 Q1.6 -1.6 10 0 Q1.6 1.6 0 10 Q-1.6 1.6 -10 0 Q-1.6 -1.6 0 -10Z" fill="#33232c"/></g>',
      '<g class="twinkle t3" transform="translate(329 25)"><path d="M0 -7 Q1.2 -1.2 7 0 Q1.2 1.2 0 7 Q-1.2 1.2 -7 0 Q-1.2 -1.2 0 -7Z" fill="#FFFCF6"/></g>',
      '<g class="bubble-a"><path d="M27 24 H113 Q127 24 127 38 V49 Q127 63 113 63 H64 L50 75 L52 63 H27 Q13 63 13 49 V38 Q13 24 27 24Z" fill="#FFFCF6" stroke="#33232C" stroke-width="3" stroke-linejoin="round"/><text x="70" y="48" text-anchor="middle" font-size="16" font-weight="800" fill="#33232C" font-family="PingFang SC, Microsoft YaHei, Noto Sans SC, sans-serif">看我的！</text></g>',
      '<g class="bubble-b"><path d="M252 30 H329 Q341 30 341 42 V53 Q341 65 329 65 H314 L316 78 L299 65 H252 Q240 65 240 53 V42 Q240 30 252 30Z" fill="#33232C" stroke="#FFFCF6" stroke-width="2.5" stroke-linejoin="round"/><text x="290" y="53" text-anchor="middle" font-size="16" font-weight="800" fill="#FFFCF6" font-family="PingFang SC, Microsoft YaHei, Noto Sans SC, sans-serif">是太阳！</text></g>',
      '<ellipse cx="180" cy="218" rx="135" ry="8" fill="#33232c" opacity=".1"/>',
      '<g transform="translate(18 102) scale(.82)">',
      '<path d="M18 63 C16 36 32 15 60 14 C88 13 105 34 104 63 C104 92 87 108 60 108 C32 109 18 92 18 63Z" fill="#F36B50" stroke="#33232C" stroke-width="5" stroke-linejoin="round"/>',
      '<path d="M31 43 Q37 29 51 26" fill="none" stroke="#FFD2C6" stroke-width="5.5" stroke-linecap="round"/>',
      '<circle cx="46" cy="61" r="5" fill="#33232C"/><circle cx="77" cy="61" r="5" fill="#33232C"/>',
      '<circle cx="31" cy="79" r="7.5" fill="#FFB29F"/><circle cx="88" cy="79" r="7.5" fill="#FFB29F"/>',
      '<path d="M51 77 Q60 88 69 77" fill="none" stroke="#33232C" stroke-width="5" stroke-linecap="round"/>',
      '</g>',
      '<g transform="translate(246 104) scale(.78)">',
      '<path d="M18 63 C16 36 32 15 60 14 C88 13 105 34 104 63 C104 92 87 108 60 108 C32 109 18 92 18 63Z" fill="#B5A2E7" stroke="#33232C" stroke-width="5.5" stroke-linejoin="round"/>',
      '<path d="M31 43 Q37 29 51 26" fill="none" stroke="#EEE7FF" stroke-width="5.5" stroke-linecap="round"/>',
      '<path d="M40 62 Q46 54 53 62" fill="none" stroke="#33232C" stroke-width="5" stroke-linecap="round"/><circle cx="77" cy="61" r="5" fill="#33232C"/>',
      '<circle cx="31" cy="79" r="7.5" fill="#FFC0B8"/><circle cx="88" cy="79" r="7.5" fill="#FFC0B8"/>',
      '<ellipse cx="60" cy="80" rx="8" ry="9.5" fill="#33232C"/><ellipse cx="60" cy="84.5" rx="4" ry="2.8" fill="#FF9784"/>',
      '</g>',
      '<g transform="rotate(-4 180 132)">',
      '<rect x="124" y="68" width="124" height="138" rx="12" fill="#33232c" opacity=".16"/>',
      '<rect x="118" y="62" width="124" height="138" rx="11" fill="#FFFCF6" stroke="#33232C" stroke-width="3.6"/>',
      '<rect x="154" y="52" width="52" height="18" rx="4" fill="#FFE39A" stroke="#33232C" stroke-width="2.2" transform="rotate(-3 180 61)"/>',
      '<circle cx="177" cy="113" r="21" fill="#FFD166" stroke="#33232C" stroke-width="3.6"/>',
      '<g fill="none" stroke="#33232C" stroke-width="3.6" stroke-linecap="round"><path d="M177 80v-9M177 155v-9M144 113h-9M219 113h-9M154 90l-7-7M207 143l-7-7M200 90l7-7M147 143l-7-7"/></g>',
      '<path d="M132 165 Q140 153 152 162 Q163 153 175 163 Q182 158 190 167" fill="none" stroke="#33232C" stroke-width="2.8" stroke-linecap="round"/>',
      '<path d="M125 185 Q153 174 180 185 T239 183" fill="none" stroke="#58a478" stroke-width="3.6" stroke-linecap="round"/>',
      '<circle cx="220" cy="164" r="6" fill="#F26B50" stroke="#33232C" stroke-width="2.5"/><path d="M220 170v10" fill="none" stroke="#33232C" stroke-width="2.5" stroke-linecap="round"/>',
      '</g>',
      '<g transform="rotate(40 113 158)"><rect x="101" y="152" width="37" height="8" rx="4" fill="#996a4c" stroke="#33232C" stroke-width="2.5"/><path d="M138 152 l15 4 -15 4 Z" fill="#5c8fdb" stroke="#33232C" stroke-width="2.5" stroke-linejoin="round"/></g>',
      '<circle cx="105" cy="162" r="8" fill="#F36B50" stroke="#33232C" stroke-width="3.5"/>',
      '</g></svg>'
    ].join('');
  }

  /* ---------- 3. 状态与本地存储 ---------- */
  var profile = loadProfile();
  var member = loadMember();
  var view = { name: 'home' };
  var state = null;
  var ui = {
    layer: null, joinCode: '', joinPreview: null, busy: false, lookupSeq: 0,
    color: '#33232c', size: 16, eraser: false, feed: [], guessDraft: ''
  };
  var eventSource = null;
  var netConnected = false;
  var netError = false;
  var actionPending = false;
  var lastSavedKey = '';
  var toastTimer = 0;
  var countRaf = 0;
  var refreshTimer = 0;

  function showToast(message) {
    clearTimeout(toastTimer);
    toastEl.textContent = message; toastEl.classList.add('show');
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2400);
  }
  function errorText(err) {
    var code = err && err.code;
    var map = {
      ROOM_NOT_FOUND: '这个房间不存在或已经过期了', BAD_TOKEN: '房间身份已失效，请重新加入',
      ROOM_FULL: '这个房间已经满员啦', ROOM_STARTED: '这个房间已经开始了，自己开一局吧',
      NAME_TAKEN: '这个称呼已经有人用了，换一个吧', INVALID_NAME: '先告诉我怎么称呼你吧',
      NOT_ENOUGH_PLAYERS: '等 TA 加入房间后再准备', BAD_STATE: '这一步已经翻篇啦',
      STALE_ROUND: '这一轮已经翻篇啦', NOT_DRAWER: '这一轮只有画手可以动笔哦',
      DRAWER_CANNOT_GUESS: '画手不能猜自己的词哦', EMPTY_GUESS: '先写下你猜的词吧',
      BOARD_FULL: '画板已经画满啦，进入下一轮吧', POKE_COOLDOWN: '刚戳过啦，再等几秒～',
      ROOM_LIMIT: '房间暂时有点多，请稍后再试', TOO_EARLY: '时间还没到呢', BAD_ACTION: '这个操作现在不能用'
    };
    if (code && map[code]) return map[code];
    return (err && err.message) || '出了点小状况，请再试一次';
  }

  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', headers: {} };
    if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    var controller = null; var timer = 0;
    if (typeof AbortController !== 'undefined') {
      controller = new AbortController(); init.signal = controller.signal;
      timer = setTimeout(function () { controller.abort(); }, 12000);
    }
    return fetch(path, init).then(function (response) {
      if (timer) clearTimeout(timer);
      return response.json().catch(function () { return { ok: false, error: 'BAD_RESPONSE' }; }).then(function (data) {
        if (!response.ok || !data || data.ok === false) {
          var err = new Error((data && data.message) || (data && data.error) || '网络请求失败');
          err.code = (data && data.error) || ('HTTP_' + response.status);
          err.status = response.status;
          throw err;
        }
        return data;
      });
    }, function () {
      if (timer) clearTimeout(timer);
      var e = new Error('网络开小差了，请检查网络后重试'); e.code = 'NETWORK'; throw e;
    });
  }

  function reportFor(snapshot) {
    var result = snapshot.result;
    var names = snapshot.players.map(function (p) { return p.name; });
    var tier = TIERS[TIERS.length - 1];
    for (var i = 0; i < TIERS.length; i++) { if (result.hits >= TIERS[i].min) { tier = TIERS[i]; break; } }
    return {
      names: names, hits: result.hits, total: result.total, score: result.score, tier: tier,
      hitList: result.history.map(function (h) { return !!h.solved; }),
      date: fmtDate(new Date(result.finishedAt || Date.now()))
    };
  }

  function screenName() {
    if (view.name !== 'room') return view.name;
    if (!state) return 'loading';
    if (state.phase === 'lobby') return 'room-lobby';
    if (state.phase === 'finished') return 'room-result';
    if (state.phase === 'playing' && state.round) return state.round.stage === 'reveal' ? 'room-reveal' : 'room-drawing';
    return 'room-lobby';
  }
  function roomKey(snapshot) {
    if (!snapshot) return '';
    if (snapshot.phase === 'lobby') return 'lobby';
    if (snapshot.phase === 'finished') return 'result:' + snapshot.gameNumber;
    if (snapshot.phase === 'playing' && snapshot.round) return snapshot.round.stage + ':' + snapshot.gameNumber + ':' + snapshot.roundIndex;
    return snapshot.phase;
  }
  function strokeSignature(snapshot) {
    if (!snapshot || !snapshot.round || !snapshot.round.strokes) return '';
    var strokes = snapshot.round.strokes; var pts = 0;
    for (var i = 0; i < strokes.length; i++) pts += strokes[i].points.length;
    return strokes.length + ':' + pts;
  }

  function renderNet() {
    var show = view.name === 'room' && !!state && !netConnected && netError;
    if (show) {
      if (!netRoot.firstChild) netRoot.innerHTML = '<div class="net-banner"><span class="net-dot"></span><span>网络有点慢，正在重新连接房间…</span></div>';
      netRoot.classList.add('show');
    } else netRoot.classList.remove('show');
  }
  function closeLayer() { ui.layer = null; renderLayer(); }
  function renderLayer() {
    if (!ui.layer) {
      layerRoot.innerHTML = '';
      document.documentElement.classList.remove('layer-open'); document.body.classList.remove('layer-open');
      return;
    }
    var html = '';
    if (ui.layer.type === 'howto') html = howtoHTML();
    else if (ui.layer.type === 'leave') html = leaveHTML();
    else if (ui.layer.type === 'link') html = linkHTML();
    else if (ui.layer.type === 'clear') html = confirmHTML('clear');
    else if (ui.layer.type === 'giveup') html = confirmHTML('giveup');
    layerRoot.innerHTML = html;
    document.documentElement.classList.add('layer-open'); document.body.classList.add('layer-open');
    if (ui.layer.type === 'link') {
      setTimeout(function () {
        var ta = document.getElementById('invite-link-text');
        if (ta) { try { ta.focus(); ta.select(); } catch (e) { /* ignore */ } }
      }, 60);
    }
  }
  function titleFor(name) {
    if (name === 'join' && ui.joinPreview && ui.joinPreview.hostName) return ui.joinPreview.hostName + ' 邀请你来画同频';
    if (name === 'room-lobby' && state && state.players && state.players.length === 1) return (state.players[0].name || 'TA') + ' 邀请你来画同频';
    if (name === 'room-lobby' && state && state.players && state.players.length === 2) return '画同频进行中｜' + state.players[0].name + ' × ' + state.players[1].name;
    return '画同频｜双人你画我猜';
  }
  function render(opts) {
    opts = opts || {};
    if (countRaf) { cancelAnimationFrame(countRaf); countRaf = 0; }
    stopRoundTimer();
    teardownBoard();
    var gi = document.getElementById('guess-input');
    if (gi) ui.guessDraft = gi.value;
    var animate = opts.animate !== false;
    var name = screenName();
    var inner = '';
    if (name === 'home') inner = homeHTML();
    else if (name === 'create') inner = createHTML();
    else if (name === 'join') inner = joinHTML();
    else if (name === 'join-unavailable' || name === 'resume-error') inner = unavailableHTML();
    else if (name === 'room-lobby') inner = lobbyHTML();
    else if (name === 'room-drawing') inner = drawingHTML();
    else if (name === 'room-reveal') inner = revealHTML();
    else if (name === 'room-result') inner = resultHTML();
    else inner = loadingHTML();
    root.innerHTML = '<div class="screen screen-' + name + ' ' + (animate ? 'is-anim' : 'no-motion') + '" data-screen="' + name + '">' + inner + '</div>';
    document.title = titleFor(name);
    if (opts.scroll !== false) window.scrollTo(0, 0);
    renderNet();
    if (name === 'room-drawing') initDrawingScreen();
    else if (name === 'room-reveal' || name === 'room-result') initStaticCanvases();
    if (name === 'room-result' && animate) runScoreCount();
  }
  function runScoreCount() {
    if (!state || state.phase !== 'finished' || !state.result) return;
    var el = document.getElementById('score-value'); if (!el) return;
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var target = state.result.score;
    if (reduce) { el.textContent = String(target); return; }
    var started = 0; el.textContent = '0';
    function tick(now) {
      if (!started) started = now;
      var p = Math.min(1, Math.max(0, (now - started) / 850));
      var eased = 1 - Math.pow(1 - p, 3);
      el.textContent = String(Math.round(target * eased));
      if (p < 1) countRaf = requestAnimationFrame(tick); else { el.textContent = String(target); countRaf = 0; }
    }
    countRaf = requestAnimationFrame(tick);
  }

  /* ---------- 4. 首页 / 创建 / 加入 ---------- */
  function homeHTML() {
    var last = profile.last;
    var lastNote = last && last.a && last.b ? '<p class="last-note">上次画展：' + esc(last.a) + ' × ' + esc(last.b) + ' · 猜中 ' + esc(last.hits) + ' 幅 · ' + esc(last.score) + '%</p>' : '';
    var roomBtn = member ? '<button class="last-room" type="button" data-action="resume-room">' + svgIcon('refresh', 14) + '<span>回到上次的画室 · <b>' + esc(member.roomCode) + '</b></span></button>' : '';
    return '<header class="home-nav">' + brandHTML() + '<button class="text-btn" type="button" data-action="open-howto">怎么玩？</button></header>' +
      '<main class="home-main">' +
        '<p class="eyebrow">你画我猜 · 双人版 · 两台手机</p>' +
        '<h1 class="home-title">你画几笔，<br>我<span class="mark">就懂了</span>？</h1>' +
        '<p class="home-lead">不用共用手机。<br>你画几笔，TA 来猜，<br>看看脑回路能不能接上。</p>' +
        '<button class="btn btn-primary btn-hero" type="button" data-action="start-create"><span>创建房间，喊 TA 来画</span><span class="arrow-badge">' + svgIcon('arrow', 18) + '</span></button>' +
        '<div class="home-meta"><span>两台手机</span><i></i><span>4 轮轮流画</span><i></i><span>约 5 分钟</span></div>' +
        lastNote + roomBtn +
        '<section class="join-box" aria-labelledby="join-box-title">' +
          '<div class="join-box-head"><span class="join-box-icon" aria-hidden="true">' + svgIcon('enter', 16) + '</span><div><strong id="join-box-title">已有房间码？</strong><small>输入 TA 发来的 4 位房间码</small></div></div>' +
          '<div class="join-row"><input class="code-input" id="room-code-input" type="text" maxlength="4" placeholder="例如 7K3P" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="4 位房间码"><button class="btn btn-ghost btn-join" type="button" data-action="join-by-code">加入</button></div>' +
          '<p class="field-error" id="join-code-error" role="alert" hidden></p>' +
        '</section>' +
        '<figure class="art-card"><span class="art-sticker" aria-hidden="true">4 轮 · 每轮 60 秒</span><div class="art-window">' + heroSVG() + '</div><figcaption>画得像不像不重要，你懂我就行。</figcaption></figure>' +
      '</main>';
  }

  function createHTML() {
    return '<header class="game-head"><button class="icon-btn" type="button" data-action="back-home" aria-label="返回首页">' + svgIcon('back', 18) + '</button>' + brandHTML('brand-small') + '<span class="head-spacer" aria-hidden="true"></span></header>' +
      '<main class="setup-main">' +
        '<p class="eyebrow">创建画室</p>' +
        '<h1 class="setup-title">先告诉我，<br>怎么称呼你？</h1>' +
        '<p class="setup-lead">TA 加入房间后，会看到你的名字。</p>' +
        '<div class="name-fields"><div class="name-field theme-p0">' + blobSVG(0, 'field-avatar') +
          '<div class="field-body"><label for="create-name">你的称呼</label><input id="create-name" type="text" maxlength="8" value="' + esc(sanitizeName(profile.name)) + '" placeholder="比如：小满" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" aria-describedby="create-error"></div>' +
          '<span class="field-hint" aria-hidden="true">画手一号</span>' +
        '</div></div>' +
        '<p class="field-error" id="create-error" role="alert" hidden></p>' +
        '<div class="setup-facts" aria-label="游戏信息"><div><strong>2</strong><span>台手机</span></div><i></i><div><strong>4</strong><span>轮轮流画</span></div><i></i><div><strong>60</strong><span>秒每一轮</span></div></div>' +
        '<p class="setup-privacy">' + svgIcon('lock', 13) + '<span>创建后，把邀请链接发给 TA，你们就能各用各的手机开始画。</span></p>' +
      '</main>' +
      '<div class="bottom-bar"><button class="btn btn-primary" type="button" data-action="submit-create"><span>创建房间，喊 TA 来画</span>' + svgIcon('arrow', 20) + '</button></div>';
  }

  function joinHTML() {
    var info = ui.joinPreview || {}; var code = view.code || ui.joinCode; var host = info.hostName || 'TA';
    return '<header class="game-head"><button class="icon-btn" type="button" data-action="back-home" aria-label="返回首页">' + svgIcon('back', 18) + '</button>' + brandHTML('brand-small') + '<span class="head-spacer" aria-hidden="true"></span></header>' +
      '<main class="setup-main join-main">' +
        '<p class="eyebrow">加入画室 · ' + esc(code) + '</p>' +
        '<div class="join-host-card">' + blobSVG(0, 'host-avatar') + '<div class="host-info"><span class="host-kicker">收到一份画同频邀请</span><strong class="host-name">' + esc(host) + ' 在等你</strong><span class="host-code">房间码 <b>' + esc(code) + '</b></span></div></div>' +
        '<h1 class="setup-title join-title">轮到你了，<br>怎么称呼？</h1>' +
        '<p class="setup-lead">填一个 TA 一眼就认得出的昵称。</p>' +
        '<div class="name-fields"><div class="name-field theme-p1">' + blobSVG(1, 'field-avatar') +
          '<div class="field-body"><label for="join-name">你的称呼</label><input id="join-name" type="text" maxlength="8" value="' + esc(sanitizeName(profile.name)) + '" placeholder="比如：小栗" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" aria-describedby="join-error"></div>' +
          '<span class="field-hint" aria-hidden="true">画手二号</span>' +
        '</div></div>' +
        '<p class="field-error" id="join-error" role="alert" hidden></p>' +
        '<p class="setup-privacy">' + svgIcon('lock', 13) + '<span>加入后，你们会轮流当画手，在各自的手机上实时看到同一块画板。</span></p>' +
      '</main>' +
      '<div class="bottom-bar"><button class="btn btn-primary" type="button" data-action="submit-join"><span>加入房间</span>' + svgIcon('arrow', 20) + '</button></div>';
  }

  function unavailableHTML() {
    if (view.name === 'resume-error') {
      return '<header class="game-head"><button class="icon-btn" type="button" data-action="back-home" aria-label="返回首页">' + svgIcon('back', 18) + '</button>' + brandHTML('brand-small') + '<span class="head-spacer" aria-hidden="true"></span></header>' +
        '<main class="unavailable"><div class="unavailable-icon" aria-hidden="true">' + blobSVG(1) + '</div><h1 class="unavailable-title">暂时没连上画室</h1><p class="unavailable-text">' + esc(view.message || '网络开小差了，请检查网络后再试一次。') + '</p>' +
        '<div class="unavailable-actions"><button class="btn btn-primary" type="button" data-action="resume-room">再试一次</button><button class="btn btn-ghost" type="button" data-action="back-home">先回首页</button></div></main>';
    }
    var reason = view.reason || 'NOT_FOUND';
    var copy = {
      ROOM_FULL: { title: '这个房间已经满员啦', text: '一张画桌刚好坐下两个人。你也可以自己开一局，邀请想玩的人。' },
      ROOM_STARTED: { title: '他们已经开画了', text: '这一局已经开始，不能再中途加入。不如自己开个新画室，玩一局属于你们的。' },
      NOT_FOUND: { title: '没有找到这个房间', text: '房间码可能输错了，或者这个房间已经过期。检查一下链接，再试一次吧。' },
      NETWORK: { title: '网络开小差了', text: '暂时没能打开这个房间。检查一下网络，再点一次试试。' }
    }[reason] || { title: '没能打开这个房间', text: '可能链接已经过期了，自己开一局新的吧。' };
    var primary = reason === 'NETWORK' ? '<button class="btn btn-primary" type="button" data-action="retry-join">再试一次</button>' : '<button class="btn btn-primary" type="button" data-action="start-create">自己开一局</button>';
    var secondary = reason === 'NETWORK' ? '<button class="btn btn-ghost" type="button" data-action="back-home">回到首页</button>' : '<button class="btn btn-ghost" type="button" data-action="back-home">重新输入房间码</button>';
    return '<header class="game-head"><button class="icon-btn" type="button" data-action="back-home" aria-label="返回首页">' + svgIcon('back', 18) + '</button>' + brandHTML('brand-small') + '<span class="head-spacer" aria-hidden="true"></span></header>' +
      '<main class="unavailable"><div class="unavailable-icon" aria-hidden="true">' + blobSVG(1) + '</div><h1 class="unavailable-title">' + copy.title + '</h1><p class="unavailable-text">' + copy.text + '</p><div class="unavailable-actions">' + primary + secondary + '</div></main>';
  }
  function loadingHTML() {
    return '<div class="loading-box">' + brandHTML() + '<div class="loading-dots" aria-hidden="true"><i></i><i></i><i></i></div><p class="loading-text">' + esc(view.text || '正在加载…') + '</p></div>';
  }

  /* ---------- 5. 画室大厅 ---------- */
  function roomHead() {
    var total = state.totalRounds;
    var current = state.phase === 'playing' ? state.roundIndex : (state.phase === 'finished' ? total - 1 : 0);
    var dots = '';
    for (var i = 0; i < total; i++) {
      var cls = '';
      if (state.phase === 'finished') cls = 'done';
      else if (state.phase === 'playing') cls = i < current ? 'done' : (i === current ? 'active' : '');
      dots += '<span class="step-dot ' + cls + '"></span>';
    }
    var label = state.phase === 'lobby' ? '等待开始' : (state.phase === 'finished' ? '我们的画展' : '第 ' + (current + 1) + ' 轮，共 ' + total + ' 轮');
    return '<header class="game-head"><div class="brand brand-small">' + brandMark() + '<span>画同频</span></div><div class="step-dots" role="img" aria-label="' + label + '">' + dots + '</div><button class="icon-btn" type="button" data-action="ask-leave" aria-label="暂时离开房间">' + svgIcon('close', 17) + '</button></header>';
  }
  function playerSlot(player, seat) {
    if (!player) return '';
    var isMe = state.youSeat === seat;
    var statusClass = player.ready ? 'slot-status ready-text' : (player.online ? 'slot-status' : 'slot-status offline');
    var statusText = player.ready ? '已准备' : (player.online ? '在线' : '暂时离线');
    return '<div class="player-slot' + (player.ready ? ' is-ready' : '') + '"><div class="slot-avatar">' + blobSVG(seat) + '</div><div class="slot-info"><div class="slot-name-line"><span class="slot-name">' + esc(player.name) + '</span>' + (isMe ? '<span class="you-tag">我</span>' : '') + '</div><span class="' + statusClass + '"><i class="status-dot"></i>' + statusText + '</span></div></div>';
  }
  function waitingSlot() {
    return '<div class="player-slot is-waiting"><div class="waiting-avatar" aria-hidden="true">' + blobSVG(1) + '</div><div class="waiting-copy"><b>等 TA 加入</b>邀请已发出</div></div>';
  }
  function lobbyHTML() {
    var code = state.roomCode; var meSeat = state.youSeat; var me = state.players[meSeat]; var other = state.players[1 - meSeat];
    var joined = state.players.length === 2; var myReady = !!(me && me.ready); var otherReady = !!(other && other.ready);
    var slot0 = playerSlot(state.players[0], 0); var slot1 = playerSlot(state.players[1], 1) || waitingSlot();
    var hint = '';
    if (joined) {
      if (myReady && !otherReady) hint = other.online ? '等 TA 也准备好，两个人都好就开画…' : 'TA 暂时离线了，等 TA 回来房间会自动继续。';
      else if (!myReady && otherReady) hint = 'TA 已经准备好啦，等你点头。';
      else if (!other.online) hint = 'TA 暂时离线了，等 TA 回来再一起开画。';
      else hint = '两个人都准备好，才会一起开画。';
    }
    var inviteCard = '<section class="invite-card' + (joined ? ' is-compact' : '') + '" aria-label="房间邀请">' +
      '<div class="invite-head"><div><span class="mini-label">房间码</span><strong class="room-code">' + esc(code) + '</strong></div>' +
      (joined ? '<span class="invite-status">' + svgIcon('check', 13) + '已到齐</span>' : '<button class="copy-mini" type="button" data-action="copy-code">复制房间码</button>') + '</div>' +
      (joined ? '<p class="invite-copy">' + esc(other ? other.name : 'TA') + ' 已经加入，准备好就开画。</p>' :
        '<p class="invite-copy">把邀请链接发到微信，TA 打开后就能加入你的画室。</p><button class="btn btn-primary invite-btn" type="button" data-action="copy-invite">' + svgIcon('copy', 18) + '<span>复制邀请链接</span></button><p class="invite-tip">也可以点右上角「···」，直接把本页转发给 TA。</p>') +
    '</section>';
    var bottom = joined
      ? '<div class="bottom-bar' + (hint ? ' has-hint' : '') + '">' + (hint ? '<p class="ready-hint">' + hint + '</p>' : '') + '<button class="btn btn-primary" type="button" data-action="ready"' + (myReady ? ' disabled' : '') + '><span>' + (myReady ? '等 TA 也准备好…' : '我准备好了') + '</span>' + (myReady ? '' : svgIcon('arrow', 20)) + '</button></div>'
      : '';
    return roomHead() +
      '<main class="lobby">' +
        '<p class="eyebrow">' + (joined ? '画室已就绪' : '画室已开好') + '</p>' +
        '<h1 class="lobby-title">' + (joined ? '两个人都到齐啦。<br>准备，开画！' : '等 TA 推门进来。') + '</h1>' +
        '<p class="lobby-lead">' + (joined ? '各自在自己的手机上点「我准备好了」，<br>两个人都好就开画。' : '把邀请链接发到微信给 TA，<br>TA 打开就能加入你的画室。') + '</p>' +
        inviteCard +
        '<div class="players-row" aria-label="房间成员">' + slot0 + '<span class="players-link" aria-hidden="true">' + svgIcon('heart', 17) + '</span>' + slot1 + '</div>' +
        '<p class="lobby-foot">4 轮轮流画 · 每轮 ' + (state.roundSeconds || 60) + ' 秒 · 猜中才算数</p>' +
      '</main>' + bottom;
  }

  /* ---------- 6. 作画 / 猜词页 ---------- */
  var CIRC = 2 * Math.PI * 70;

  function feedContainerHTML() {
    var has = ui.feed.length > 0;
    var chips = '';
    if (has) {
      chips = '<span class="feed-label">猜错记录</span>' + ui.feed.slice(-3).map(function (f) {
        return '<span class="feed-chip is-wrong"><b>' + esc(f.name) + '</b>：' + esc(f.text) + '</span>';
      }).join('');
    }
    return '<div class="guess-feed" id="guess-feed" aria-live="polite"' + (has ? '' : ' hidden') + '>' + chips + '</div>';
  }

  function drawingHTML() {
    if (!state || state.phase !== 'playing' || !state.round) return '';
    var r = state.round;
    var isDrawer = r.role === 'drawer';
    var drawer = state.players[r.drawerSeat];
    var guesser = state.players[1 - r.drawerSeat];
    var secs = r.endsAt ? Math.max(0, Math.ceil((r.endsAt - r.serverNow) / 1000)) : (state.roundSeconds || 60);
    var topCard;
    if (isDrawer) {
      topCard = '<section class="word-card" aria-label="你要画的词">' +
        '<div class="word-card-top"><span class="mini-label">你要画的是</span><span class="word-hint">' + esc(r.categoryLabel) + ' · ' + r.charCount + ' 个字</span></div>' +
        '<strong class="secret-word">' + esc(r.word) + '</strong>' +
        '<p class="word-tip">提示：' + esc(r.hint) + '</p>' +
      '</section>';
    } else {
      topCard = '<section class="hint-card" aria-label="猜词提示">' +
        '<div class="hint-card-top"><span class="hint-label">TA 正在画</span><span class="tag-chip tag-' + r.category + '">' + esc(r.categoryLabel) + '</span><strong class="hint-text">' + r.charCount + ' 个字</strong></div>' +
        '<p class="hint-tip">提示：' + esc(r.hint) + '</p>' +
      '</section>';
    }
    var board = '<div class="board-card">' +
      '<div class="board-top"><span class="board-label">' + svgIcon('brush', 14) + '画板</span><span class="board-note">' + (isDrawer ? '用手指或鼠标画' : '实时同步 · 看 ' + esc(drawer.name) + ' 的画慢慢出现') + '</span></div>' +
      '<div class="canvas-wrap"><canvas id="draw-canvas" class="draw-canvas' + (isDrawer ? '' : ' is-locked') + '" aria-label="' + (isDrawer ? '你的画板' : '对方正在画的画板') + '"></canvas></div>' +
    '</div>';
    var controls;
    if (isDrawer) {
      var hasStrokes = r.strokes && r.strokes.length > 0;
      controls = '<div class="draw-tools" aria-label="画笔工具">' +
        '<div class="tool-row">' +
          COLORS.map(function (c) {
            return '<button type="button" class="color-btn" data-action="tool-color" data-color="' + c.hex + '" aria-label="' + c.name + '画笔" aria-pressed="false"><i style="background:' + c.hex + '"></i></button>';
          }).join('') +
          '<span class="tool-spacer"></span>' +
          '<button type="button" class="tool-btn" data-action="tool-eraser" aria-pressed="false">' + svgIcon('eraser', 15) + '橡皮</button>' +
        '</div>' +
        '<div class="tool-row">' +
          BRUSH_SIZES.map(function (s) {
            return '<button type="button" class="tool-btn size-btn" data-action="tool-size" data-size="' + s + '" aria-label="' + SIZE_LABELS[s] + '" aria-pressed="false"><i></i></button>';
          }).join('') +
          '<span class="tool-spacer"></span>' +
          '<button type="button" class="tool-btn" data-action="undo"' + (hasStrokes ? '' : ' disabled') + '>' + svgIcon('undo', 15) + '撤销</button>' +
          '<button type="button" class="tool-btn" data-action="ask-clear"' + (hasStrokes ? '' : ' disabled') + '>' + svgIcon('trash', 15) + '清空</button>' +
        '</div>' +
      '</div>' +
      '<div class="skip-row"><button class="skip-btn" type="button" data-action="ask-giveup">画不下去了？跳过这一轮</button></div>';
    } else {
      controls = '<div class="guess-panel">' +
        '<div class="guess-row"><input class="guess-input" id="guess-input" type="text" maxlength="16" placeholder="把答案写在这里…" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="send" value="' + esc(ui.guessDraft) + '" aria-label="输入你猜的词"><button class="btn btn-primary guess-btn" type="button" data-action="submit-guess">猜！</button></div>' +
        '<p class="guess-help">猜到就直接写下来，按「猜！」提交。</p>' +
      '</div>' +
      '<div class="skip-row"><button class="skip-btn" type="button" data-action="ask-giveup">猜不出来，跳过这一轮</button></div>';
    }
    return roomHead() +
      '<main class="draw-main">' +
        '<div class="round-top"><span class="role-chip ' + (isDrawer ? 'role-drawer' : 'role-guesser') + '">' + svgIcon(isDrawer ? 'brush' : 'eye', 14) + (isDrawer ? '你是画手' : '你是猜画人') + '</span><span class="round-count">第 ' + r.number + ' / ' + state.totalRounds + ' 轮</span></div>' +
        '<div class="timer-row"><div class="timer-pill" id="timer-pill">' + svgIcon('clock', 14) + '<span><b class="timer-seconds">' + secs + '</b> 秒</span><span class="timer-track"><i class="timer-fill" id="timer-fill"></i></span></div><span class="drawer-note"><b>' + esc(drawer.name) + '</b> 正在画</span></div>' +
        topCard + board + feedContainerHTML() + controls +
      '</main>';
  }

  function revealHTML() {
    if (!state || state.phase !== 'playing' || !state.round) return '';
    var r = state.round;
    var solved = !!r.solved;
    var drawer = state.players[r.drawerSeat];
    var guesser = state.players[1 - r.drawerSeat];
    var guessPlayer = r.guesserSeat != null ? state.players[r.guesserSeat] : null;
    var mine = state.youSeat;
    var myReady = !!state.players[mine].ready;
    var other = state.players[1 - mine];
    var otherReady = !!(other && other.ready);
    var isLast = state.roundIndex >= state.totalRounds - 1;
    var title = solved ? '猜中啦！' : (r.endReason === 'giveup' ? '这轮先放过' : '时间到！');
    var copy = solved ? esc(guessPlayer.name) + ' 猜中了 ' + esc(drawer.name) + ' 的画。' : (r.endReason === 'giveup' ? '没关系，下一幅画再战。' : '时间到啦，下一幅画再战。');
    var burst = '';
    if (solved) {
      burst = '<div class="burst" aria-hidden="true">' + BURST.map(function (p) {
        return '<span style="--x:' + p.x + 'px;--y:' + p.y + 'px;--r:' + p.r + 'deg;--d:' + p.d + 'ms;--c:' + p.c + ';--s:' + p.s + 'px">' + p.ch + '</span>';
      }).join('') + '</div>';
    }
    var idea = solved ? '这都被猜到了，快夸夸 TA 的脑回路。' : (r.endReason === 'giveup' ? '画得像不像不重要，先夸一句 TA 的勇气。' : '时间不够也没关系，夸一句 TA 的认真。');
    var hint;
    if (myReady) hint = otherReady ? 'TA 也准备好了，马上继续…' : (other.online ? '等 TA 也准备好…' : 'TA 暂时离线了，等 TA 回来房间会自动继续。');
    else if (otherReady) hint = 'TA 已经准备好啦，等你点头。';
    else if (!other.online) hint = 'TA 暂时离线了，等 TA 回来再一起继续。';
    else hint = '两个人都准备好，才继续下一轮。';
    var label = myReady ? (isLast ? '等 TA 一起看画展…' : '等 TA 也准备好…') : (isLast ? '一起去看画展' : '下一轮');
    return roomHead() +
      '<main class="reveal">' +
        '<div class="round-meta"><span class="tag-chip tag-' + r.category + '">' + esc(r.categoryLabel) + '</span><span class="round-count">第 ' + r.number + ' / ' + state.totalRounds + ' 轮</span></div>' +
        '<div class="verdict ' + (solved ? 'hit' : 'miss') + '">' +
          '<div class="verdict-icon" aria-hidden="true">' + svgIcon(solved ? 'check' : 'clock', 26) + '</div>' +
          '<div class="verdict-copy"><h1>' + title + '</h1><p>' + copy + '</p></div>' + burst +
        '</div>' +
        '<div class="reveal-stage">' +
          '<div class="reveal-art"><div class="reveal-art-frame"><canvas id="reveal-canvas" class="reveal-canvas" aria-label="这一轮的画作"></canvas></div></div>' +
          '<div class="reveal-info">' +
            '<span class="tag-chip tag-' + r.category + '">' + esc(r.categoryLabel) + ' · ' + r.charCount + ' 个字</span>' +
            '<span class="reveal-label">答案是</span>' +
            '<strong class="answer-word">' + esc(r.word) + '</strong>' +
            '<p class="reveal-hint">提示：' + esc(r.hint) + '</p>' +
            '<p class="reveal-by">' + esc(drawer.name) + ' 画 · ' + esc(guesser.name) + ' 猜</p>' +
          '</div>' +
        '</div>' +
        '<section class="chat-idea"><span class="card-label">顺便夸一句</span><p>' + idea + '</p></section>' +
      '</main>' +
      '<div class="bottom-bar has-hint"><p class="ready-hint">' + hint + '</p><button class="btn btn-primary" type="button" data-action="next-ready"' + (myReady ? ' disabled' : '') + '><span>' + label + '</span>' + (myReady ? '' : svgIcon('arrow', 20)) + '</button></div>';
  }

  /* ---------- 7. 画展结果页 ---------- */
  function resultHTML() {
    if (!state || state.phase !== 'finished' || !state.result) return '';
    var report = reportFor(state);
    var offset = (CIRC * (1 - report.score / 100)).toFixed(2);
    var hearts = report.hitList.map(function (hit) { return heartIcon(hit ? 'filled' : 'empty'); }).join('');
    var hits = report.hits; var misses = report.total - report.hits;
    var recordCaption = misses > 0 ? '4 轮里，猜中 <b>' + hits + '</b> 次，还有 <b>' + misses + '</b> 幅画没猜出来。' : '4 轮里，猜中 <b>4</b> 次，一幅都没落下。';
    var gallery = state.result.history.map(function (item, i) {
      var drawer = state.players[item.drawerSeat] || { name: '' };
      return '<article class="gallery-item">' +
        '<div class="gallery-frame"><canvas class="gallery-canvas" data-index="' + i + '" aria-label="第 ' + (i + 1) + ' 幅画：' + esc(item.word) + '"></canvas></div>' +
        '<div class="gallery-caption"><span class="gallery-word">' + esc(item.word) + '</span><span class="gallery-badge' + (item.solved ? '' : ' miss') + '">' + (item.solved ? '猜中' : '没猜中') + '</span></div>' +
        '<p class="gallery-meta">' + esc(drawer.name) + ' 画 · ' + esc(item.categoryLabel) + '</p>' +
      '</article>';
    }).join('');
    var rows = state.result.history.map(function (item, i) {
      var drawer = state.players[item.drawerSeat] || { name: '' };
      var guesser = item.guesserSeat != null ? state.players[item.guesserSeat] : null;
      var detail = item.solved ? esc(guesser ? guesser.name : '') + ' 猜中' : (item.endReason === 'giveup' ? '这一轮被跳过了' : '时间到了，没猜出来');
      return '<div class="recap-row"><p class="recap-q">' + (i + 1) + '. ' + esc(item.word) + ' <span class="recap-status ' + (item.solved ? 'hit' : 'miss') + '">' + (item.solved ? '猜中' : '没猜中') + '</span></p><p class="recap-a">' + esc(drawer.name) + ' 画 · ' + detail + '<br>提示：' + esc(item.hint) + '</p></div>';
    }).join('');
    var myRematch = !!state.rematch[state.youSeat]; var otherRematch = !!state.rematch[1 - state.youSeat];
    var rematchLabel = myRematch ? '等 TA 同意再来一局…' : (otherRematch ? 'TA 想再来一局！' : '再来一局');
    return '<main class="result">' +
      '<header class="result-head">' + brandHTML('brand-small') + '<button class="text-btn" type="button" data-action="leave-room">回到首页</button></header>' +
      '<p class="eyebrow">画展报告 · ' + esc(report.date) + '</p>' +
      '<div class="report-hero">' +
        '<div class="score-ring-wrap" role="img" aria-label="同频指数 ' + report.score + '%">' +
          '<svg class="score-ring" viewBox="0 0 160 160" aria-hidden="true" focusable="false"><circle class="ring-bg" cx="80" cy="80" r="70"/><circle class="ring-val" cx="80" cy="80" r="70" style="--offset:' + offset + 'px"/></svg>' +
          '<div class="score-center" aria-hidden="true"><div class="score-num"><span id="score-value">' + report.score + '</span><small>%</small></div><div class="score-label">同频指数</div></div>' +
        '</div>' +
        '<div class="tier-copy"><p class="eyebrow">你们的画展称号</p><h1 class="tier-title">' + esc(report.tier.title) + '</h1><p class="tier-tag">' + esc(report.tier.tag) + '</p></div>' +
      '</div>' +
      '<p class="tier-desc">' + esc(report.tier.desc) + '</p>' +
      '<div class="record-card">' +
        '<div class="record-top"><div class="record-names"><span><i class="record-dot" style="background:var(--p0)"></i>' + esc(state.players[0].name) + '</span><span class="record-x">×</span><span><i class="record-dot" style="background:var(--p1)"></i>' + esc(state.players[1].name) + '</span></div><div class="record-hearts" role="img" aria-label="4 轮猜中 ' + hits + ' 次">' + hearts + '</div></div>' +
        '<p class="record-caption">' + recordCaption + '</p>' +
      '</div>' +
      '<section class="gallery-card" aria-labelledby="gallery-title">' +
        '<div class="gallery-head"><h2 class="gallery-title" id="gallery-title">' + svgIcon('gallery', 18) + '我们的画展</h2><span class="gallery-sub">4 幅画 · 今日限量版</span></div>' +
        '<div class="gallery-grid">' + gallery + '</div>' +
        '<p class="gallery-foot">' + (misses === 0 ? '每一幅都被接住了，这就是心有灵犀吧。' : '画得像不像不重要，重要的是有人认真在看。') + '</p>' +
      '</section>' +
      '<div class="result-actions">' +
        '<button class="btn btn-primary" type="button" data-action="rematch"' + (myRematch ? ' disabled' : '') + '><span>' + rematchLabel + '</span>' + (myRematch ? '' : svgIcon('refresh', 19)) + '</button>' +
        '<div class="result-sub-actions"><button class="btn btn-ghost" type="button" data-action="copy-share">复制战绩</button><button class="btn btn-ghost" type="button" data-action="leave-room">回到首页</button></div>' +
      '</div>' +
      '<details class="recap"><summary><span>回看这 4 幅画的答案</span>' + svgIcon('chevron', 18) + '</summary><div class="recap-list">' + rows + '</div></details>' +
      '<p class="result-foot">画和答案都在这个房间里 · 愿你们总有接得住对方的梗</p>' +
    '</main>';
  }

  /* ---------- 8. 弹层 ---------- */
  function howtoHTML() {
    return '<div class="overlay"><section class="sheet" role="dialog" aria-modal="true" aria-labelledby="howto-title">' +
      '<button class="icon-btn sheet-close" type="button" data-action="close-layer" aria-label="关闭玩法说明">' + svgIcon('close', 17) + '</button>' +
      '<p class="eyebrow">玩法说明</p>' +
      '<h2 class="sheet-title" id="howto-title">你画几笔，<br>我就懂了。</h2>' +
      '<ol class="steps">' +
        '<li><span class="step-num" aria-hidden="true">01</span><div><h3>开画室，喊 TA 来</h3><p>填好称呼就能开房。复制邀请链接发到微信，或者让 TA 输入 4 位房间码加入。</p></div></li>' +
        '<li><span class="step-num" aria-hidden="true">02</span><div><h3>轮流当画手</h3><p>每局 4 轮，一人画、一人猜，下一轮交换。题库有生活小物、美食、动物、动作、自然想象，还有带提示的成语。</p></div></li>' +
        '<li><span class="step-num" aria-hidden="true">03</span><div><h3>猜到就算数</h3><p>画手看到词和提示，猜画人看到类别、字数和提示。每轮 60 秒，猜中直接进入揭晓；4 轮之后一起看「我们的画展」。</p></div></li>' +
      '</ol>' +
      '<div class="sheet-note">' + svgIcon('lock', 14) + '<span>不用注册，不用登录。昵称和战绩只保存在这台手机的浏览器里；画作实时同步，不保存到你的相册。</span></div>' +
      '<button class="btn btn-primary btn-block" type="button" data-action="howto-start"><span>知道啦，开一间画室</span>' + svgIcon('arrow', 20) + '</button>' +
    '</section></div>';
  }
  function leaveHTML() {
    return '<div class="overlay center"><section class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="leave-title" aria-describedby="leave-desc">' +
      '<div class="dialog-icon" aria-hidden="true">' + svgIcon('brush', 24) + '</div>' +
      '<h2 id="leave-title">要暂时离开画室吗？</h2>' +
      '<p id="leave-desc">房间和画还会保留，你们随时可以继续。想回来时，重新打开 TA 的邀请链接，或点首页的「回到上次的画室」。</p>' +
      '<div class="dialog-actions"><button class="btn btn-primary btn-block" type="button" data-action="close-layer">继续玩</button><button class="btn btn-plain" type="button" data-action="leave-room">暂时离开</button></div>' +
    '</section></div>';
  }
  function confirmHTML(kind) {
    var isClear = kind === 'clear';
    return '<div class="overlay center"><section class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-desc">' +
      '<div class="dialog-icon" aria-hidden="true">' + svgIcon(isClear ? 'trash' : 'clock', 24) + '</div>' +
      '<h2 id="confirm-title">' + (isClear ? '清空整块画板？' : '跳过这一轮？') + '</h2>' +
      '<p id="confirm-desc">' + (isClear ? '这一轮已经画的内容会被清空，没办法恢复。' : '这一轮不会计分，会直接公布答案。等两个人都准备好后进入下一轮。') + '</p>' +
      '<div class="dialog-actions"><button class="btn btn-primary btn-block" type="button" data-action="close-layer">再想想</button><button class="btn btn-plain" type="button" data-action="' + (isClear ? 'confirm-clear' : 'confirm-giveup') + '">' + (isClear ? '清空画板' : '跳过本轮') + '</button></div>' +
    '</section></div>';
  }
  function linkHTML() {
    var link = (ui.layer && ui.layer.text) || '';
    return '<div class="overlay"><section class="sheet link-sheet" role="dialog" aria-modal="true" aria-labelledby="link-title">' +
      '<button class="icon-btn sheet-close" type="button" data-action="close-layer" aria-label="关闭邀请链接">' + svgIcon('close', 17) + '</button>' +
      '<p class="eyebrow">邀请链接</p><h2 class="sheet-title" id="link-title">复制链接，<br>去微信喊 TA 来画。</h2>' +
      '<div class="sheet-note">' + svgIcon('lock', 14) + '<span>自动复制没有成功。长按下面的链接全选复制，再粘贴到微信发给 TA。</span></div>' +
      '<textarea class="link-textarea" id="invite-link-text" readonly rows="3" aria-label="邀请链接">' + esc(link) + '</textarea>' +
      '<button class="btn btn-primary btn-block" type="button" data-action="close-layer">我已经复制好啦</button>' +
    '</section></div>';
  }

  /* ---------- 9. 画板引擎：本地作画 + 远端实时落笔 ---------- */
  var staticCanvases = [];
  var roundTimerInterval = 0;
  var roundTimerDeadline = 0;
  var timeUpSentKey = '';
  var board = {
    gen: 0, canvas: null, ctx: null, px: 0, strokes: [], isDrawer: false,
    drawing: false, activeStroke: null, pointerId: null, pending: [], queue: [],
    sending: false, flushTimer: 0, localSeq: 0
  };
  var resizeTimer = 0;

  function cloneStrokes(list) {
    return (list || []).map(function (s) {
      return { id: s.id, color: s.color, size: Number(s.size), points: (s.points || []).map(function (p) { return [Number(p[0]), Number(p[1])]; }) };
    });
  }
  function drawStroke(ctx, stroke) {
    var pts = stroke.points;
    if (!pts || !pts.length) return;
    ctx.strokeStyle = stroke.color; ctx.fillStyle = stroke.color; ctx.lineWidth = stroke.size;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (pts.length === 1) {
      ctx.beginPath(); ctx.arc(pts[0][0], pts[0][1], stroke.size / 2, 0, Math.PI * 2); ctx.fill(); return;
    }
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length - 1; i++) {
      var midX = (pts[i][0] + pts[i + 1][0]) / 2;
      var midY = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], midX, midY);
    }
    var last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
    ctx.stroke();
  }
  function paintCanvas(canvas, strokes) {
    if (!canvas) return null;
    var rect = canvas.getBoundingClientRect();
    if (!rect.width) return null;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var px = Math.max(120, Math.round(rect.width * dpr));
    canvas.width = px; canvas.height = px;
    var ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.setTransform(px / 1000, 0, 0, px / 1000, 0, 0);
    ctx.fillStyle = '#fffdf8'; ctx.fillRect(0, 0, 1000, 1000);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (var i = 0; i < strokes.length; i++) drawStroke(ctx, strokes[i]);
    return ctx;
  }
  function initStaticCanvases() {
    staticCanvases = [];
    var revealCanvas = document.getElementById('reveal-canvas');
    if (revealCanvas && state && state.round) {
      var revealStrokes = cloneStrokes(state.round.strokes || []);
      if (paintCanvas(revealCanvas, revealStrokes)) staticCanvases.push({ canvas: revealCanvas, strokes: revealStrokes });
    }
    if (state && state.phase === 'finished' && state.result) {
      var list = document.querySelectorAll('.gallery-canvas');
      for (var i = 0; i < list.length; i++) {
        var item = state.result.history[Number(list[i].getAttribute('data-index'))];
        if (!item) continue;
        var strokes = cloneStrokes(item.strokes || []);
        if (paintCanvas(list[i], strokes)) staticCanvases.push({ canvas: list[i], strokes: strokes });
      }
    }
  }
  function repaintStaticCanvases() {
    for (var i = 0; i < staticCanvases.length; i++) {
      var item = staticCanvases[i];
      if (item.canvas.isConnected) paintCanvas(item.canvas, item.strokes);
    }
  }
  function teardownBoard() {
    board.gen += 1;
    if (board.flushTimer) { clearInterval(board.flushTimer); board.flushTimer = 0; }
    board.canvas = null; board.ctx = null; board.px = 0; board.strokes = []; board.isDrawer = false;
    board.drawing = false; board.activeStroke = null; board.pointerId = null;
    board.pending = []; board.queue = []; board.sending = false;
  }
  function redrawBoard() {
    if (!board.canvas || !board.ctx) return;
    var c = board.ctx;
    c.setTransform(board.px / 1000, 0, 0, board.px / 1000, 0, 0);
    c.fillStyle = '#fffdf8'; c.fillRect(0, 0, 1000, 1000);
    c.lineCap = 'round'; c.lineJoin = 'round';
    for (var i = 0; i < board.strokes.length; i++) drawStroke(c, board.strokes[i]);
  }
  function resizeBoardCanvas() {
    if (!board.canvas || !state || !state.round) return;
    var ctx = paintCanvas(board.canvas, board.strokes);
    if (ctx) { board.ctx = ctx; board.px = board.canvas.width; }
  }
  function setupBoardCanvas() {
    var canvas = document.getElementById('draw-canvas');
    if (!canvas || !state || !state.round) return;
    board.canvas = canvas;
    board.strokes = cloneStrokes(state.round.strokes || []);
    board.isDrawer = state.round.role === 'drawer' && state.round.stage === 'drawing';
    var ctx = paintCanvas(canvas, board.strokes);
    board.ctx = ctx; board.px = canvas.width;
    board.drawing = false; board.activeStroke = null; board.pointerId = null;
    board.pending = []; board.queue = []; board.sending = false;
    board.gen += 1;
    if (board.isDrawer && ctx) {
      canvas.addEventListener('pointerdown', onPointerDown);
      canvas.addEventListener('pointermove', onPointerMove);
      canvas.addEventListener('pointerup', onPointerUp);
      canvas.addEventListener('pointercancel', onPointerUp);
      canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    }
  }
  function initDrawingScreen() {
    stopRoundTimer();
    setupBoardCanvas();
    startRoundTimer();
    updateToolbar();
  }
  function updateToolbar() {
    var colors = root.querySelectorAll('[data-action="tool-color"]');
    for (var i = 0; i < colors.length; i++) {
      var on = !ui.eraser && colors[i].getAttribute('data-color') === ui.color;
      colors[i].classList.toggle('active', on);
      colors[i].setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    var eraser = root.querySelector('[data-action="tool-eraser"]');
    if (eraser) { eraser.classList.toggle('active', ui.eraser); eraser.setAttribute('aria-pressed', ui.eraser ? 'true' : 'false'); }
    var sizes = root.querySelectorAll('[data-action="tool-size"]');
    for (var j = 0; j < sizes.length; j++) {
      var sizeOn = Number(sizes[j].getAttribute('data-size')) === ui.size;
      sizes[j].classList.toggle('active', sizeOn);
      sizes[j].setAttribute('aria-pressed', sizeOn ? 'true' : 'false');
    }
  }

  function stopRoundTimer() {
    if (roundTimerInterval) { clearInterval(roundTimerInterval); roundTimerInterval = 0; }
  }
  function updateTimerDom(remMs, totalMs) {
    var secs = Math.max(0, Math.ceil(remMs / 1000));
    var nodes = document.querySelectorAll('.timer-seconds');
    for (var i = 0; i < nodes.length; i++) nodes[i].textContent = String(secs);
    var fill = document.getElementById('timer-fill');
    if (fill) fill.style.width = Math.max(0, Math.min(100, remMs / totalMs * 100)) + '%';
    var pill = document.getElementById('timer-pill');
    if (pill) pill.classList.toggle('is-low', remMs <= 10000);
  }
  function startRoundTimer() {
    stopRoundTimer();
    if (!state || !state.round || state.round.stage !== 'drawing') return;
    var round = state.round;
    var total = (state.roundSeconds || 60) * 1000;
    var remaining = Math.max(0, (round.endsAt - round.serverNow) - 120);
    roundTimerDeadline = performance.now() + remaining;
    updateTimerDom(remaining, total);
    roundTimerInterval = setInterval(function () {
      if (!state || !state.round || state.round.stage !== 'drawing') { stopRoundTimer(); return; }
      var rem = Math.max(0, roundTimerDeadline - performance.now());
      updateTimerDom(rem, total);
      if (rem <= 0) { stopRoundTimer(); sendTimeUp(); }
    }, 200);
  }
  async function sendTimeUp() {
    if (!state || !state.round || !member || state.round.stage !== 'drawing') return;
    var key = state.roomCode + ':' + state.gameNumber + ':' + state.roundIndex;
    if (timeUpSentKey === key) return;
    timeUpSentKey = key;
    try {
      var res = await api('/api/rooms/' + encodeURIComponent(member.roomCode) + '/action', { method: 'POST', body: { token: member.token, type: 'timeUp' } });
      if (res.state) applyState(res.state);
    } catch (e) {
      if (e.code === 'TOO_EARLY') setTimeout(function () { if (timeUpSentKey === key) timeUpSentKey = ''; }, 500);
    }
  }

  function eventPoint(e) {
    if (!board.canvas) return null;
    var rect = board.canvas.getBoundingClientRect();
    if (!rect.width) return null;
    var x = Math.round((e.clientX - rect.left) / rect.width * 1000);
    var y = Math.round((e.clientY - rect.top) / rect.width * 1000);
    return [Math.max(0, Math.min(1000, x)), Math.max(0, Math.min(1000, y))];
  }
  function flushPendingPoints() {
    if (!board.activeStroke || !board.pending.length) return;
    var id = board.activeStroke.id;
    var ri = state ? state.roundIndex : -1;
    var last = board.queue[board.queue.length - 1];
    if (last && last.type === 'drawAppend' && last.id === id && last.roundIndex === ri) last.points = last.points.concat(board.pending);
    else board.queue.push({ type: 'drawAppend', roundIndex: ri, id: id, points: board.pending.slice() });
    board.pending = [];
    pumpDrawQueue();
  }
  function queueDraw(item) {
    board.queue.push(item);
    pumpDrawQueue();
  }
  async function pumpDrawQueue() {
    if (board.sending || !board.queue.length || !member) return;
    var gen = board.gen;
    board.sending = true;
    while (board.gen === gen && board.queue.length) {
      var item = board.queue.shift();
      var payload = Object.assign({ token: member.token }, item);
      try {
        await fetch('/api/rooms/' + encodeURIComponent(member.roomCode) + '/action', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
        });
      } catch (e) { /* 断线时忽略，重连后的状态快照补回已接受的笔画 */ }
    }
    if (board.gen === gen) board.sending = false;
  }
  function onPointerDown(e) {
    if (!board.canvas || !board.ctx || !board.isDrawer || board.drawing || actionPending) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try { board.canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    var pt = eventPoint(e); if (!pt) return;
    var id = 's' + (++board.localSeq).toString(36) + Date.now().toString(36);
    var color = ui.eraser ? ERASER_COLOR : ui.color;
    var stroke = { id: id, color: color, size: ui.size, points: [pt] };
    board.strokes.push(stroke);
    board.activeStroke = stroke; board.drawing = true; board.pointerId = e.pointerId; board.pending = [];
    var c = board.ctx;
    c.fillStyle = color; c.beginPath(); c.arc(pt[0], pt[1], ui.size / 2, 0, Math.PI * 2); c.fill();
    queueDraw({ type: 'drawBegin', roundIndex: state.roundIndex, stroke: { id: id, color: color, size: ui.size, points: [pt] } });
    if (!board.flushTimer) {
      board.flushTimer = setInterval(function () {
        if (!board.drawing) { clearInterval(board.flushTimer); board.flushTimer = 0; return; }
        flushPendingPoints();
      }, 35);
    }
  }
  function onPointerMove(e) {
    if (!board.drawing || !board.activeStroke || e.pointerId !== board.pointerId) return;
    e.preventDefault();
    var pt = eventPoint(e); if (!pt) return;
    var stroke = board.activeStroke;
    var pts = stroke.points; var prev = pts[pts.length - 1];
    if (prev && prev[0] === pt[0] && prev[1] === pt[1]) return;
    pts.push(pt); board.pending.push(pt);
    var c = board.ctx;
    c.strokeStyle = stroke.color; c.lineWidth = stroke.size; c.lineCap = 'round'; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(prev[0], prev[1]); c.lineTo(pt[0], pt[1]); c.stroke();
  }
  function onPointerUp(e) {
    if (!board.drawing || !board.activeStroke || e.pointerId !== board.pointerId) return;
    if (e.cancelable) e.preventDefault();
    flushPendingPoints();
    var id = board.activeStroke.id; var ri = state.roundIndex;
    board.queue.push({ type: 'drawEnd', roundIndex: ri, id: id });
    pumpDrawQueue();
    board.drawing = false; board.activeStroke = null; board.pointerId = null; board.pending = [];
    if (board.flushTimer) { clearInterval(board.flushTimer); board.flushTimer = 0; }
    redrawBoard();
  }
  function handleDrawEvent(data) {
    if (!board.canvas || !board.strokes || !state || !state.round || state.round.stage !== 'drawing' || board.isDrawer) return;
    if (data.op === 'begin' && data.stroke) {
      board.strokes.push({
        id: String(data.stroke.id), color: String(data.stroke.color), size: Number(data.stroke.size),
        points: (data.stroke.points || []).map(function (p) { return [Number(p[0]), Number(p[1])]; })
      });
      redrawBoard();
    } else if (data.op === 'append' && Array.isArray(data.points)) {
      var target = null;
      for (var i = 0; i < board.strokes.length; i++) if (board.strokes[i].id === String(data.id)) { target = board.strokes[i]; break; }
      if (!target) return;
      for (var j = 0; j < data.points.length; j++) target.points.push([Number(data.points[j][0]), Number(data.points[j][1])]);
      redrawBoard();
    } else if (data.op === 'end') {
      redrawBoard();
    }
  }
  function handleWrongGuess(data) {
    if (!state || state.phase !== 'playing' || !state.round || state.round.stage !== 'drawing') return;
    if (Number(data.roundIndex) !== state.roundIndex) return;
    ui.feed.push({ name: String(data.fromName || ''), text: String(data.text || '') });
    ui.feed = ui.feed.slice(-12);
    var box = document.getElementById('guess-feed');
    if (box) {
      box.innerHTML = '<span class="feed-label">猜错记录</span>' + ui.feed.slice(-3).map(function (f) {
        return '<span class="feed-chip is-wrong"><b>' + esc(f.name) + '</b>：' + esc(f.text) + '</span>';
      }).join('');
      box.hidden = false;
    }
  }

  /* ---------- 10. 房间连接与状态同步 ---------- */
  function clearMember() { setMember(null); }
  function closeStream() {
    if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = 0; }
    if (eventSource) {
      try { eventSource.onopen = null; eventSource.onerror = null; eventSource.close(); } catch (e) { /* ignore */ }
      eventSource = null;
    }
    netConnected = false; netError = false; renderNet();
  }
  function connectStream() {
    closeStream();
    if (!member || view.name !== 'room') return;
    var src = new EventSource('/api/rooms/' + encodeURIComponent(member.roomCode) + '/stream?token=' + encodeURIComponent(member.token));
    eventSource = src;
    src.onopen = function () {
      if (eventSource !== src) return;
      netConnected = true; netError = false; renderNet();
      refreshState();
    };
    src.onerror = function () {
      if (eventSource !== src) return;
      netConnected = false; netError = true; renderNet();
      scheduleRoomCheck();
    };
    src.addEventListener('state', function (event) {
      if (eventSource !== src) return;
      var payload; try { payload = JSON.parse(event.data); } catch (e) { return; }
      applyState(payload);
    });
    src.addEventListener('draw', function (event) {
      if (eventSource !== src) return;
      var payload; try { payload = JSON.parse(event.data); } catch (e) { return; }
      handleDrawEvent(payload);
    });
    src.addEventListener('wrongGuess', function (event) {
      if (eventSource !== src) return;
      var payload; try { payload = JSON.parse(event.data); } catch (e) { return; }
      handleWrongGuess(payload);
    });
  }
  function scheduleRoomCheck() {
    if (refreshTimer) return;
    refreshTimer = setTimeout(function () { refreshTimer = 0; refreshState(); }, 1000);
  }
  function refreshState() {
    if (!member || view.name !== 'room') return Promise.resolve();
    var snapshotMember = member;
    return api('/api/rooms/' + encodeURIComponent(snapshotMember.roomCode) + '/state?token=' + encodeURIComponent(snapshotMember.token))
      .then(function (res) { if (!member || member.token !== snapshotMember.token) return; applyState(res.state); })
      .catch(function (err) {
        if (!member || member.token !== snapshotMember.token) return;
        if (err.code === 'ROOM_NOT_FOUND' || err.code === 'BAD_TOKEN') {
          clearMember(); leaveToHome('');
          showToast(err.code === 'ROOM_NOT_FOUND' ? '这个房间已经过期了，再开一局吧' : '房间身份失效了，重新加入吧');
        }
      });
  }
  function applyState(next) {
    if (!next || !member || next.roomCode !== member.roomCode) return;
    if (state && next.version < state.version) return;
    var prev = state;
    var prevKey = roomKey(prev); var nextKey = roomKey(next);
    var sameDrawing = !!prev && prevKey === nextKey && next.phase === 'playing' && next.round && prev.round && next.round.stage === 'drawing' && prev.round.stage === 'drawing';
    var sigChanged = strokeSignature(prev) !== strokeSignature(next);
    var keyChanged = prevKey !== nextKey || !prev;
    state = next;
    if (member.seat !== state.youSeat) { member.seat = state.youSeat; setMember(member); }
    var me = state.players[state.youSeat];
    if (me) {
      if (me.name && member.name !== me.name) { member.name = me.name; setMember(member); }
      if (me.name && profile.name !== me.name) { profile.name = me.name; saveProfile(); }
    }
    if (keyChanged) { ui.feed = []; ui.guessDraft = ''; }
    if (state.phase === 'finished' && state.result) {
      var saveKey = state.roomCode + ':' + state.gameNumber + ':' + state.result.finishedAt;
      if (lastSavedKey !== saveKey) {
        lastSavedKey = saveKey;
        var names = state.players.map(function (p) { return p.name; });
        profile.last = { a: names[0] || '', b: names[1] || '', score: state.result.score, hits: state.result.hits };
        saveProfile();
      }
    }
    if (view.name === 'room') {
      if (sameDrawing) {
        if (sigChanged) render({ animate: false, scroll: false });
      } else {
        render({ animate: keyChanged, scroll: keyChanged });
      }
    }
  }
  function enterRoomWithState(nextState) {
    state = null; lastSavedKey = ''; ui.feed = []; ui.guessDraft = ''; ui.layer = null;
    renderLayer(); view = { name: 'room' };
    if (nextState && nextState.roomCode) setHash(nextState.roomCode);
    applyState(nextState);
    connectStream(); renderNet();
  }
  function leaveToHome(message) {
    ui.lookupSeq += 1; closeStream(); state = null; ui.feed = []; ui.guessDraft = ''; ui.layer = null;
    renderLayer(); view = { name: 'home' }; setHash(''); render();
    if (message) showToast(message);
  }
  function resumeExisting(code) {
    var snapshotMember = member;
    if (!snapshotMember) { view = { name: 'home' }; setHash(''); render(); return; }
    api('/api/rooms/' + encodeURIComponent(code) + '/state?token=' + encodeURIComponent(snapshotMember.token))
      .then(function (res) { if (!member || member.token !== snapshotMember.token) return; enterRoomWithState(res.state); })
      .catch(function (err) {
        if (!member || member.token !== snapshotMember.token) return;
        if (err.code === 'ROOM_NOT_FOUND') { clearMember(); setHash(''); view = { name: 'home' }; render(); showToast('这个房间已经过期了，再开一局吧'); }
        else if (err.code === 'BAD_TOKEN') { clearMember(); ui.joinCode = code; openJoinLookup(code); }
        else { view = { name: 'resume-error', code: code, message: errorText(err) }; render(); }
      });
  }
  function resumeFromHome() {
    if (!member) { leaveToHome(''); return; }
    var code = member.roomCode; setHash(code); view = { name: 'loading', text: '正在回到你们的画室…' }; render(); resumeExisting(code);
  }
  function openJoinLookup(code) {
    var seq = ++ui.lookupSeq; ui.joinCode = code; view = { name: 'loading', text: '正在看看房间…' }; render();
    api('/api/rooms/' + encodeURIComponent(code) + '/public')
      .then(function (res) {
        if (seq !== ui.lookupSeq) return;
        var room = res.room || {};
        if (room.phase !== 'lobby') { view = { name: 'join-unavailable', code: code, reason: 'ROOM_STARTED' }; render(); return; }
        if (room.joined >= 2) { view = { name: 'join-unavailable', code: code, reason: 'ROOM_FULL' }; render(); return; }
        ui.joinPreview = { code: room.code, hostName: room.hostName || 'TA' }; ui.joinCode = code; setHash(code);
        view = { name: 'join', code: room.code }; render();
      })
      .catch(function (err) {
        if (seq !== ui.lookupSeq) return;
        view = { name: 'join-unavailable', code: code, reason: err.code === 'ROOM_NOT_FOUND' ? 'NOT_FOUND' : 'NETWORK' };
        render();
      });
  }
  function startCreateScreen() {
    ui.lookupSeq += 1; ui.layer = null; renderLayer(); setHash(''); view = { name: 'create' }; render();
  }
  function showFieldError(errorId, message, inputId) {
    var err = document.getElementById(errorId); if (err) { err.textContent = message; err.hidden = false; }
    var input = inputId ? document.getElementById(inputId) : null;
    if (input) {
      if (input.classList.contains('code-input')) input.classList.add('has-error');
      else { input.setAttribute('aria-invalid', 'true'); var field = input.closest ? input.closest('.name-field') : null; if (field) field.classList.add('has-error'); }
    }
  }
  function clearFieldError(errorId, inputId) {
    var err = document.getElementById(errorId); if (err) err.hidden = true;
    var input = inputId ? document.getElementById(inputId) : null;
    if (input) {
      input.classList.remove('has-error'); input.removeAttribute('aria-invalid');
      var field = input.closest ? input.closest('.name-field') : null; if (field) field.classList.remove('has-error');
    }
  }
  async function submitCreate(btn) {
    if (ui.busy) return;
    var input = document.getElementById('create-name'); var name = sanitizeName(input ? input.value : '');
    if (!name) { showFieldError('create-error', '先告诉我怎么称呼你吧。', 'create-name'); if (input) { try { input.focus(); } catch (e) {} } return; }
    clearFieldError('create-error', 'create-name'); ui.busy = true;
    var oldHtml = btn ? btn.innerHTML : '';
    if (btn && btn.isConnected) { btn.disabled = true; btn.classList.add('is-pending'); btn.innerHTML = '<span>正在开门…</span>'; }
    try {
      var res = await api('/api/rooms', { method: 'POST', body: { name: name } });
      profile.name = name; saveProfile();
      setMember({ roomCode: res.roomCode, seat: res.seat, token: res.token, name: name });
      ui.busy = false; enterRoomWithState(res.state);
    } catch (err) {
      ui.busy = false; showFieldError('create-error', errorText(err), 'create-name');
      if (btn && btn.isConnected) { btn.innerHTML = oldHtml; btn.disabled = false; btn.classList.remove('is-pending'); }
    }
  }
  async function submitJoin(btn) {
    if (ui.busy) return;
    var code = view.name === 'join' ? view.code : ui.joinCode;
    var input = document.getElementById('join-name'); var name = sanitizeName(input ? input.value : '');
    if (!name) { showFieldError('join-error', '先告诉我怎么称呼你吧。', 'join-name'); if (input) { try { input.focus(); } catch (e) {} } return; }
    clearFieldError('join-error', 'join-name'); ui.busy = true;
    var oldHtml = btn ? btn.innerHTML : '';
    if (btn && btn.isConnected) { btn.disabled = true; btn.classList.add('is-pending'); btn.innerHTML = '<span>正在加入…</span>'; }
    try {
      var res = await api('/api/rooms/' + encodeURIComponent(code) + '/join', { method: 'POST', body: { name: name } });
      profile.name = name; saveProfile();
      setMember({ roomCode: res.roomCode, seat: res.seat, token: res.token, name: name });
      ui.busy = false; enterRoomWithState(res.state);
    } catch (err) {
      ui.busy = false;
      if (err.code === 'ROOM_FULL' || err.code === 'ROOM_STARTED' || err.code === 'ROOM_NOT_FOUND') { view = { name: 'join-unavailable', code: code, reason: err.code }; render(); }
      else { showFieldError('join-error', errorText(err), 'join-name'); if (btn && btn.isConnected) { btn.innerHTML = oldHtml; btn.disabled = false; btn.classList.remove('is-pending'); } }
    }
  }
  function submitJoinCode() {
    var input = document.getElementById('room-code-input'); var code = String(input ? input.value : '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    if (input) input.value = code;
    if (code.length !== 4) { showFieldError('join-code-error', '房间码是 4 位字母或数字哦。', 'room-code-input'); if (input) { try { input.focus(); } catch (e) {} } return; }
    clearFieldError('join-code-error', 'room-code-input'); openJoinLookup(code);
  }

  /* ---------- 11. 动作与分享 ---------- */
  async function act(body, btn) {
    if (actionPending || !member) return null;
    actionPending = true;
    var oldHtml = null; var wasDisabled = false;
    if (btn && btn.isConnected) {
      oldHtml = btn.innerHTML; wasDisabled = btn.disabled; btn.disabled = true; btn.classList.add('is-pending');
      if (!btn.classList.contains('tool-btn')) btn.innerHTML = '<span>稍等一下…</span>';
    }
    try {
      var res = await api('/api/rooms/' + encodeURIComponent(member.roomCode) + '/action', { method: 'POST', body: Object.assign({ token: member.token }, body) });
      if (res.state) applyState(res.state);
      if (btn && btn.isConnected && oldHtml !== null) { btn.innerHTML = oldHtml; btn.disabled = wasDisabled; btn.classList.remove('is-pending'); }
      return res;
    } catch (err) {
      if (err.code === 'ROOM_NOT_FOUND' || err.code === 'BAD_TOKEN') {
        if (err.code === 'ROOM_NOT_FOUND') clearMember();
        leaveToHome(''); showToast(err.code === 'ROOM_NOT_FOUND' ? '这个房间已经过期了，再开一局吧' : '房间身份失效了，重新加入吧');
        return null;
      }
      showToast(errorText(err));
      if (btn && btn.isConnected && oldHtml !== null) { btn.innerHTML = oldHtml; btn.disabled = wasDisabled; btn.classList.remove('is-pending'); }
      refreshState(); return null;
    } finally { actionPending = false; }
  }
  async function submitGuess(btn) {
    if (actionPending || !state || !state.round || state.round.role !== 'guesser' || state.round.stage !== 'drawing') return;
    var input = document.getElementById('guess-input');
    var raw = String(input ? input.value : '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
    var text = Array.from(raw).slice(0, 16).join('');
    if (!text) { showToast('先写下你猜的词吧'); if (input) { try { input.focus(); } catch (e) {} } return; }
    actionPending = true;
    var oldHtml = btn ? btn.innerHTML : '';
    if (btn && btn.isConnected) { btn.disabled = true; btn.classList.add('is-pending'); btn.innerHTML = '<span>稍等…</span>'; }
    try {
      var res = await api('/api/rooms/' + encodeURIComponent(member.roomCode) + '/action', { method: 'POST', body: { token: member.token, type: 'guess', roundIndex: state.roundIndex, text: text } });
      if (res.state) { ui.guessDraft = ''; applyState(res.state); }
      else { ui.guessDraft = ''; if (input && input.isConnected) input.value = ''; var fresh = document.getElementById('guess-input'); if (fresh) { try { fresh.focus(); } catch (e) {} } }
    } catch (err) {
      if (err.code === 'ROOM_NOT_FOUND' || err.code === 'BAD_TOKEN') {
        if (err.code === 'ROOM_NOT_FOUND') clearMember();
        leaveToHome(''); showToast(err.code === 'ROOM_NOT_FOUND' ? '这个房间已经过期了，再开一局吧' : '房间身份失效了，重新加入吧');
        return;
      }
      showToast(errorText(err)); refreshState();
    } finally {
      actionPending = false;
      if (btn && btn.isConnected && oldHtml !== null) { btn.innerHTML = oldHtml; btn.disabled = false; btn.classList.remove('is-pending'); }
    }
  }
  function copyInvite() {
    if (!state) return;
    var link = inviteLink(state.roomCode);
    copyText(link).then(function (ok) {
      if (!ok) { ui.layer = { type: 'link', text: link }; renderLayer(); return; }
      if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/.test(location.hostname)) showToast('已复制；本机预览链接只能当前设备打开，正式分享请用公网地址');
      else showToast('邀请链接已复制，去微信粘贴发给 TA 吧');
    });
  }
  function copyRoomCode() {
    if (!state) return;
    copyText(state.roomCode).then(function (ok) { showToast(ok ? '房间码已复制' : '复制没成功，直接告诉 TA 房间码 ' + state.roomCode + ' 吧'); });
  }
  function copyShare() {
    if (!state || state.phase !== 'finished' || !state.result) return;
    var report = reportFor(state);
    var lines = [
      report.names[0] + ' × ' + report.names[1] + ' 在「画同频」办了场双人画展！',
      '4 轮猜中 ' + report.hits + ' 幅，同频指数 ' + report.score + '%，称号是「' + report.tier.title + '」。'
    ];
    var base = publicBaseLink();
    if (base && !/^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/.test(location.hostname)) lines.push('你们也来画一局：' + base);
    copyText(lines.join('\n')).then(function (ok) { showToast(ok ? '战绩文案已复制，去微信发给 TA 吧' : '复制没成功，截图发给 TA 也可以'); });
  }

  function isDrawerNow() {
    return !!(state && state.phase === 'playing' && state.round && state.round.stage === 'drawing' && state.round.role === 'drawer');
  }
  function handleAction(action, el) {
    switch (action) {
      case 'open-howto': ui.layer = { type: 'howto' }; renderLayer(); break;
      case 'close-layer': closeLayer(); break;
      case 'howto-start': closeLayer(); startCreateScreen(); break;
      case 'start-create': startCreateScreen(); break;
      case 'back-home': leaveToHome(''); break;
      case 'resume-room': resumeFromHome(); break;
      case 'join-by-code': submitJoinCode(); break;
      case 'submit-create': submitCreate(el); break;
      case 'submit-join': submitJoin(el); break;
      case 'retry-join': openJoinLookup(ui.joinCode || (view && view.code) || ''); break;
      case 'copy-invite': copyInvite(); break;
      case 'copy-code': copyRoomCode(); break;
      case 'ready': if (!el.disabled) act({ type: 'ready', value: true }, el); break;
      case 'tool-color':
        if (!isDrawerNow()) break;
        ui.color = el.getAttribute('data-color') || '#33232c'; ui.eraser = false; updateToolbar(); break;
      case 'tool-size':
        if (!isDrawerNow()) break;
        if (ui.size === Number(el.getAttribute('data-size'))) break;
        ui.size = Number(el.getAttribute('data-size')) || 16; updateToolbar(); break;
      case 'tool-eraser':
        if (!isDrawerNow()) break;
        ui.eraser = !ui.eraser; updateToolbar(); break;
      case 'undo':
        if (!isDrawerNow() || actionPending || el.disabled) break;
        act({ type: 'drawUndo' }, el); break;
      case 'ask-clear':
        if (!isDrawerNow()) break;
        if (!state.round.strokes.length) { showToast('画板还是空的呢'); break; }
        ui.layer = { type: 'clear' }; renderLayer(); break;
      case 'confirm-clear': closeLayer(); act({ type: 'drawClear' }, null); break;
      case 'ask-giveup':
        if (!state || state.phase !== 'playing' || !state.round || state.round.stage !== 'drawing') break;
        ui.layer = { type: 'giveup' }; renderLayer(); break;
      case 'confirm-giveup': closeLayer(); act({ type: 'giveUp' }, null); break;
      case 'submit-guess': submitGuess(el); break;
      case 'next-ready': if (!el.disabled) act({ type: 'ready', value: true }, el); break;
      case 'rematch':
        if (state && state.phase === 'finished' && !state.rematch[state.youSeat] && !el.disabled) act({ type: 'rematch' }, el);
        break;
      case 'copy-share': copyShare(); break;
      case 'leave-room': {
        var leavingMessage = ui.layer && ui.layer.type === 'leave' ? '已暂时离开，画室还在等你回来～' : '';
        leaveToHome(leavingMessage); break;
      }
      case 'ask-leave':
        if (state) { ui.layer = { type: 'leave' }; renderLayer(); } else leaveToHome('');
        break;
      default: break;
    }
  }
  function handleClick(event) {
    var target = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
    if (target) { handleAction(target.getAttribute('data-action'), target, event); return; }
    if (event.target && event.target.classList && event.target.classList.contains('overlay')) closeLayer();
  }
  function handleInput(event) {
    var t = event.target; if (!t) return;
    if (t.id === 'room-code-input') {
      var clean = String(t.value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
      if (t.value !== clean) t.value = clean;
      clearFieldError('join-code-error', 'room-code-input');
    } else if (t.id === 'create-name') clearFieldError('create-error', 'create-name');
    else if (t.id === 'join-name') clearFieldError('join-error', 'join-name');
    else if (t.id === 'guess-input') ui.guessDraft = t.value;
  }
  function handleKeydown(event) {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && ui.layer) { closeLayer(); return; }
    var t = event.target;
    if (event.key === 'Enter' && t && t.id === 'room-code-input') { event.preventDefault(); submitJoinCode(); return; }
    if (event.key === 'Enter' && t && t.id === 'create-name') {
      event.preventDefault(); var createBtn = root.querySelector('[data-action="submit-create"]'); if (createBtn) submitCreate(createBtn); return;
    }
    if (event.key === 'Enter' && t && t.id === 'join-name') {
      event.preventDefault(); var joinBtn = root.querySelector('[data-action="submit-join"]'); if (joinBtn) submitJoin(joinBtn); return;
    }
    if (event.key === 'Enter' && t && t.id === 'guess-input') {
      event.preventDefault(); var guessBtn = root.querySelector('[data-action="submit-guess"]'); if (guessBtn) submitGuess(guessBtn); return;
    }
  }
  function wakeUp() {
    if (view.name === 'room' && member && state) {
      if (!eventSource || eventSource.readyState === 2) connectStream(); else refreshState();
    }
  }
  function onHashChange() {
    if (view.name === 'room') return;
    var code = parseRoomHash();
    if (code) {
      if (member && member.roomCode === code) { view = { name: 'loading', text: '正在回到你们的画室…' }; render(); resumeExisting(code); }
      else openJoinLookup(code);
    } else if (view.name === 'join' || view.name === 'join-unavailable' || view.name === 'loading') {
      ui.lookupSeq += 1; view = { name: 'home' }; render();
    }
  }
  function routeOnLoad() {
    var code = parseRoomHash();
    if (code) {
      if (member && member.roomCode === code) { view = { name: 'loading', text: '正在回到你们的画室…' }; render(); resumeExisting(code); }
      else openJoinLookup(code);
    } else { view = { name: 'home' }; render(); }
  }

  root.addEventListener('click', handleClick);
  layerRoot.addEventListener('click', handleClick);
  root.addEventListener('input', handleInput);
  document.addEventListener('keydown', handleKeydown);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) wakeUp(); });
  window.addEventListener('online', wakeUp);
  window.addEventListener('pageshow', function () { wakeUp(); });
  window.addEventListener('hashchange', onHashChange);
  window.addEventListener('resize', function () {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { resizeTimer = 0; resizeBoardCanvas(); repaintStaticCanvases(); }, 140);
  });

  routeOnLoad();
})();
