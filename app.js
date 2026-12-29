/*
 * هم‌نگاه — اپلیکیشن تست شخصیت و مقایسه دونفره
 * دارای پروفایل اختصاصی علیرضا و فاطمه
 * دو حالت ذخیره‌سازی هوشمند:
 *   ۱) همگام‌سازی زنده با سرور محلی/میزبانی‌شده (/api/profiles) برای مشاهده آنی روی دو گوشی
 *   ۲) حالت بدون سرور (localStorage + لینک/کد اختصاصی) روی فایل محلی یا هاست استاتیک
 */
(function () {
  'use strict';

  const DATA = window.HAMNEGAH_DATA;
  const DIMENSIONS = DATA.dimensions;
  const QUESTIONS = DATA.questions;
  const LIKERT = DATA.likertOptions;

  const PROFILES_META = {
    alireza: {
      id: 'alireza',
      name: 'علیرضا',
      initial: 'ع',
      color: '#0F766E',
      btnClass: 'btn-primary',
      cardClass: 'profile-alireza',
      avatarClass: 'profile-avatar-alireza'
    },
    fatemeh: {
      id: 'fatemeh',
      name: 'فاطمه',
      initial: 'ف',
      color: '#6D4C7D',
      btnClass: 'btn-plum',
      cardClass: 'profile-fatemeh',
      avatarClass: 'profile-avatar-fatemeh'
    }
  };
  const PROFILE_IDS = ['alireza', 'fatemeh'];
  const LOCAL_PROFILES_KEY = 'hamnegah_profiles_v2';
  const DRAFT_KEY = 'hamnegah_draft_v2';

  const appRoot = document.getElementById('appRoot');
  const topbarMeta = document.getElementById('topbarMeta');
  const brandHomeBtn = document.getElementById('brandHomeBtn');
  const toastEl = document.getElementById('toast');

  let toastTimer = null;
  let pollTimer = null;
  let advanceLock = false;

  const state = {
    view: 'home', // 'home' | 'quiz' | 'single' | 'pair'
    syncMode: 'local', // 'local' | 'server'
    profiles: {
      alireza: null,
      fatemeh: null
    },
    activeProfileId: null, // 'alireza' | 'fatemeh'
    currentIndex: 0,
    answers: {},
    startedAt: 0
  };

  /* -------------------- Utilities -------------------- */
  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function toFaDigits(value) {
    return String(value).replace(/\d/g, function (d) {
      return '۰۱۲۳۴۵۶۷۸۹'[Number(d)];
    });
  }

  function formatRelativeDate(ts) {
    if (!ts) return 'تکمیل شده';
    try {
      const d = new Date(ts);
      return d.toLocaleDateString('fa-IR', { month: 'short', day: 'numeric' });
    } catch (e) {
      return 'تکمیل شده';
    }
  }

  function getOtherId(pid) {
    return pid === 'alireza' ? 'fatemeh' : 'alireza';
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('show');
    }, 2600);
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { showToast(successMsg || 'کپی شد'); },
        function () { fallbackCopy(text, successMsg); }
      );
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try {
      document.execCommand('copy');
      showToast(successMsg || 'کپی شد');
    } catch (e) {
      showToast('کپی خودکار نشد؛ متن را دستی انتخاب و کپی کنید.');
    }
    document.body.removeChild(ta);
  }

  /* -------------------- UTF-8 Safe URL-Base64 Codec -------------------- */
  function encodeJson(obj) {
    const json = JSON.stringify(obj);
    const bytes = new TextEncoder().encode(json);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function decodeJson(b64url) {
    const padLen = (4 - (b64url.length % 4)) % 4;
    const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function validatePayload(obj, fallbackId) {
    if (!obj || typeof obj !== 'object') return null;
    const pid = (obj.id === 'alireza' || obj.id === 'fatemeh')
      ? obj.id
      : (fallbackId || (obj.n && obj.n.indexOf('فاطمه') !== -1 ? 'fatemeh' : 'alireza'));
    if (!Array.isArray(obj.s) || obj.s.length !== DIMENSIONS.length) return null;
    const cleanScores = obj.s.map(function (v) {
      const n = Math.round(Number(v));
      return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 50;
    });
    return {
      v: 2,
      id: pid,
      n: PROFILES_META[pid].name,
      s: cleanScores,
      r: Math.max(0, Math.min(100, Math.round(Number(obj.r) || 85))),
      fl: Math.max(0, Math.round(Number(obj.fl) || 0)),
      ts: Number(obj.ts) || Date.now()
    };
  }

  function buildUrlWithHash(hashValue) {
    const base = window.location.href.split('#')[0];
    return base + '#' + hashValue;
  }

  function parseIncomingString(raw) {
    if (!raw) return null;
    let text = String(raw).trim();
    const hashIdx = text.indexOf('#');
    if (hashIdx !== -1) text = text.slice(hashIdx + 1).trim();

    if (text.startsWith('p1=')) text = 'H1.' + text.slice(3);
    else if (text.startsWith('pair=')) text = 'H2.' + text.slice(5);

    try {
      if (text.startsWith('H1.')) {
        const p = validatePayload(decodeJson(text.slice(3)));
        if (p) return { kind: 'single', profiles: [p] };
      } else if (text.startsWith('H2.')) {
        const parts = text.slice(3).split('.');
        if (parts.length === 2) {
          const p1 = validatePayload(decodeJson(parts[0]), 'alireza');
          const p2 = validatePayload(decodeJson(parts[1]), 'fatemeh');
          if (p1 && p2) return { kind: 'pair', profiles: [p1, p2] };
        }
      }
    } catch (e) {
      return null;
    }
    return null;
  }

  /* -------------------- Storage & Live Server Sync -------------------- */
  function loadLocalProfiles() {
    try {
      const raw = localStorage.getItem(LOCAL_PROFILES_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      PROFILE_IDS.forEach(function (pid) {
        if (parsed && parsed[pid]) {
          const valid = validatePayload(parsed[pid], pid);
          if (valid) state.profiles[pid] = valid;
        }
      });
    } catch (e) { /* ignore */ }
  }

  function saveLocalProfiles() {
    try {
      localStorage.setItem(LOCAL_PROFILES_KEY, JSON.stringify(state.profiles));
    } catch (e) { /* ignore */ }
  }

  function saveDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({
        profileId: state.activeProfileId,
        answers: state.answers,
        index: state.currentIndex,
        startedAt: state.startedAt
      }));
    } catch (e) { /* ignore */ }
  }

  function clearDraft() {
    try {
      localStorage.removeItem(DRAFT_KEY);
      localStorage.removeItem('hamnegah_draft_v1');
    } catch (e) { /* ignore */ }
  }

  function applyServerProfiles(data) {
    let changed = false;
    PROFILE_IDS.forEach(function (pid) {
      const incoming = data && data[pid] ? validatePayload(data[pid], pid) : null;
      const current = state.profiles[pid];
      const incomingKey = incoming ? (incoming.ts + ':' + incoming.s.join(',')) : 'null';
      const currentKey = current ? (current.ts + ':' + current.s.join(',')) : 'null';
      if (incomingKey !== currentKey) {
        state.profiles[pid] = incoming;
        changed = true;
      }
    });
    if (changed) {
      saveLocalProfiles();
      if (state.view === 'home' || state.view === 'single' || state.view === 'pair') {
        render();
      }
    }
  }

  function detectAndFetchServer() {
    if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') {
      return;
    }
    fetch('/api/profiles', { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('no backend');
        return res.json();
      })
      .then(function (data) {
        if (!data || typeof data !== 'object' || !('alireza' in data) || !('fatemeh' in data)) {
          return;
        }
        state.syncMode = 'server';
        applyServerProfiles(data);
        render();
        startPolling();
      })
      .catch(function () {
        state.syncMode = 'local';
      });
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      if (state.syncMode !== 'server') return;
      if (state.view === 'quiz') return;
      fetch('/api/profiles', { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (data) {
          if (data) applyServerProfiles(data);
        })
        .catch(function () { /* ignore transient error */ });
    }, 6000);
  }

  function persistProfile(pid, payload) {
    state.profiles[pid] = payload;
    saveLocalProfiles();

    if (state.syncMode === 'server') {
      return fetch('/api/profiles/' + encodeURIComponent(pid), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
        .then(function (r) {
          if (r.ok) return r.json();
          throw new Error('save failed');
        })
        .then(function (data) {
          if (data && data.profiles) applyServerProfiles(data.profiles);
          showToast('نتیجه ' + PROFILES_META[pid].name + ' روی سرور ذخیره و همگام شد!');
        })
        .catch(function () {
          showToast('ذخیره محلی انجام شد؛ ارتباط با سرور برقرار نشد.');
        });
    }
    return Promise.resolve();
  }

  function resetAllProfiles() {
    state.profiles = { alireza: null, fatemeh: null };
    saveLocalProfiles();
    clearDraft();
    history.replaceState(null, '', window.location.pathname + window.location.search);

    if (state.syncMode === 'server') {
      fetch('/api/reset', { method: 'POST' })
        .then(function () { showToast('هر دو پروفایل پاک شدند.'); })
        .catch(function () { showToast('پروفایل‌های محلی پاک شدند.'); });
    } else {
      showToast('هر دو پروفایل پاک شدند.');
    }
    state.view = 'home';
    render();
  }

  /* -------------------- Scoring & Consistency Engine -------------------- */
  function computePayload(pid, answers, elapsedMs) {
    const dimScores = DIMENSIONS.map(function (dim) {
      const items = QUESTIONS.filter(function (q) { return q.dim === dim.id; });
      let sum = 0;
      items.forEach(function (q) {
        const rawVal = Number(answers[q.id] || 3);
        const oriented = q.dir === -1 ? (6 - rawVal) : rawVal;
        sum += oriented;
      });
      const minSum = items.length * 1;
      const maxSum = items.length * 5;
      return Math.round(((sum - minSum) / (maxSum - minSum)) * 100);
    });

    const pairs = ['c1', 'c2', 'c3'];
    let totalDiff = 0;
    pairs.forEach(function (pairId) {
      const aItem = QUESTIONS.find(function (q) { return q.pair === pairId && q.dir === 1; });
      const bItem = QUESTIONS.find(function (q) { return q.pair === pairId && q.dir === -1; });
      if (aItem && bItem) {
        const va = Number(answers[aItem.id] || 3);
        const vb = 6 - Number(answers[bItem.id] || 3);
        totalDiff += Math.abs(va - vb);
      }
    });

    let reliability = Math.round(100 - (totalDiff / 12) * 55);
    let flags = 0;
    if (totalDiff >= 5) flags |= 1;

    const allVals = QUESTIONS.map(function (q) { return Number(answers[q.id] || 3); });
    const counts = {};
    let maxCount = 0;
    allVals.forEach(function (v) {
      counts[v] = (counts[v] || 0) + 1;
      if (counts[v] > maxCount) maxCount = counts[v];
    });
    if (maxCount / allVals.length >= 0.72) {
      flags |= 2;
      reliability -= 28;
    }

    if (elapsedMs > 0 && elapsedMs < 40000) {
      flags |= 4;
      reliability -= 12;
    }

    reliability = Math.max(15, Math.min(100, reliability));
    return {
      v: 2,
      id: pid,
      n: PROFILES_META[pid].name,
      s: dimScores,
      r: reliability,
      fl: flags,
      ts: Date.now()
    };
  }

  function reliabilityInfo(payload) {
    const issues = [];
    if (payload.fl & 1) issues.push('تفاوت محسوسی بین چند سؤال هم‌معنی دیده می‌شود');
    if (payload.fl & 2) issues.push('پاسخ‌ها بیش‌ازحد یکنواخت ثبت شده‌اند');
    if (payload.fl & 4) issues.push('تست خیلی سریع پر شده است');

    if (payload.r >= 78 && issues.length === 0) {
      return { badgeClass: 'badge-ok', label: 'ثبات بالا', note: 'پاسخ‌ها منسجم و با دقت ثبت شده‌اند.' };
    }
    if (payload.r >= 58) {
      return {
        badgeClass: 'badge-warn',
        label: 'ثبات متوسط',
        note: issues.length ? issues.join('؛ ') + '.' : 'نتیجه قابل استفاده است، اما خوب است نکات مهم را با هم مرور کنید.'
      };
    }
    return {
      badgeClass: 'badge-talk',
      label: 'نیاز به تکرار با دقت بیشتر',
      note: (issues.length ? issues.join('؛ ') + '. ' : '') + 'توصیه می‌شود در زمان آرام دوباره پاسخ داده شود.'
    };
  }

  function getDimensionSingleText(dim, score) {
    if (score >= 68) return dim.descriptionHigh;
    if (score <= 34) return dim.descriptionLow;
    return dim.descriptionMid;
  }

  /* -------------------- Pair Analysis -------------------- */
  function analyzePair(p1, p2) {
    const weights = {
      stability: 1.25,
      conscientiousness: 1.0,
      extraversion: 0.8,
      agreeableness: 1.2,
      openness: 0.9,
      communication: 1.45
    };

    let weightedSum = 0;
    let weightTotal = 0;
    const dimsAnalysis = DIMENSIONS.map(function (dim, idx) {
      const a = p1.s[idx];
      const b = p2.s[idx];
      const gap = Math.abs(a - b);
      const avg = Math.round((a + b) / 2);
      const w = weights[dim.id] || 1;

      let dimAlign = 100 - gap;
      if (dim.id === 'communication' || dim.id === 'agreeableness' || dim.id === 'stability') {
        if (avg < 45) dimAlign -= (45 - avg) * 0.9;
        else if (avg >= 70 && gap <= 25) dimAlign += 6;
      } else if (dim.id === 'extraversion') {
        dimAlign = 100 - gap * 0.72;
      }
      dimAlign = Math.max(12, Math.min(100, Math.round(dimAlign)));

      weightedSum += dimAlign * w;
      weightTotal += w;

      let status = 'aligned';
      let badgeText = 'هم‌جهت';
      let badgeClass = 'badge-ok';
      let note = '';

      if ((dim.id === 'communication' || dim.id === 'stability' || dim.id === 'agreeableness') && avg < 45) {
        status = 'talk';
        badgeText = 'نیازمند توجه مشترک';
        badgeClass = 'badge-talk';
        note = 'در این بخش هر دوی شما ممکن است چالش مشابهی تجربه کنید؛ آگاهی و داشتن یک توافق مشخص خیلی کمک‌کننده است.';
      } else if (gap <= 18) {
        status = 'aligned';
        badgeText = 'هم‌جهت';
        badgeClass = 'badge-ok';
        note = avg >= 62
          ? 'هر دو در این ویژگی در سطح بالا و نزدیک به هم هستید؛ این یکی از تکیه‌گاه‌های خوب رابطه شماست.'
          : 'نگاه شما دو نفر در این موضوع به هم نزدیک است و سوءتفاهم کمتری پیش می‌آید.';
      } else if (gap <= 34) {
        status = 'complementary';
        badgeText = 'متفاوت / مکمل';
        badgeClass = 'badge-warn';
        const higher = a > b ? p1.n : p2.n;
        const lower = a > b ? p2.n : p1.n;
        note = '«' + higher + '» در این بُعد امتیاز بالاتری دارد و «' + lower + '» نگاه متفاوت‌تری دارد. اگر به سبک هم احترام بگذارید می‌تواند مکمل خوبی باشد.';
      } else {
        status = 'talk';
        badgeText = 'نیازمند گفت‌وگو';
        badgeClass = 'badge-talk';
        const higher = a > b ? p1.n : p2.n;
        const lower = a > b ? p2.n : p1.n;
        note = 'فاصله میان «' + higher + '» و «' + lower + '» در این بخش قابل توجه است؛ بهتر است پیش از بروز دلخوری، درباره انتظارهایتان از هم توافق روشن بسازید.';
      }

      return {
        dim: dim,
        a: a,
        b: b,
        gap: gap,
        avg: avg,
        dimAlign: dimAlign,
        status: status,
        badgeText: badgeText,
        badgeClass: badgeClass,
        note: note
      };
    });

    const overall = Math.round(weightedSum / weightTotal);
    let verdictTitle = '';
    let verdictSubtitle = '';
    let ringColor = '#15803D';

    if (overall >= 76) {
      verdictTitle = 'هم‌راستایی قوی و پایه‌ی سالم';
      verdictSubtitle = 'در اکثر محورهای کلیدی به هم نزدیک هستید یا تفاوت‌های قابل مدیریت دارید. این نتیجه جایگزین شناخت واقعی و گفت‌وگو نیست، اما نقطه شروع بسیار خوبی است.';
      ringColor = '#15803D';
    } else if (overall >= 58) {
      verdictTitle = 'ترکیب متعادل با چند تفاوت مهم';
      verdictSubtitle = 'پایه‌های خوبی دارید، اما در چند بخش اختلاف سلیقه یا واکنش دیده می‌شود که با توافق و گفت‌وگوی روشن کاملاً قابل مدیریت است.';
      ringColor = '#B45309';
    } else {
      verdictTitle = 'تفاوت‌های پررنگ — نیاز به گفت‌وگوی جدی';
      verdictSubtitle = 'تفاوت‌های قابل توجهی در سبک ارتباط یا شخصیت شما دیده می‌شود. این به معنی «نه» قطعی نیست، اما بهتر است پیش از تصمیم‌های بزرگ درباره این موارد عمیق‌تر حرف بزنید یا با مشاور مشورت کنید.';
      ringColor = '#BE123C';
    }

    const strengths = dimsAnalysis
      .filter(function (d) { return d.status === 'aligned'; })
      .sort(function (x, y) { return y.avg - x.avg; })
      .slice(0, 3)
      .map(function (d) { return d.dim.label + ' (فاصله فقط ' + toFaDigits(d.gap) + '٪)'; });

    const watches = dimsAnalysis
      .filter(function (d) { return d.status !== 'aligned'; })
      .sort(function (x, y) {
        if (x.status === 'talk' && y.status !== 'talk') return -1;
        if (y.status === 'talk' && x.status !== 'talk') return 1;
        return y.gap - x.gap;
      })
      .slice(0, 3)
      .map(function (d) { return d.dim.label + ': ' + d.badgeText; });

    const prompts = dimsAnalysis
      .slice()
      .sort(function (x, y) { return x.dimAlign - y.dimAlign; })
      .slice(0, 3)
      .map(function (d) { return { label: d.dim.label, text: d.dim.pairPrompt }; });

    return {
      overall: overall,
      verdictTitle: verdictTitle,
      verdictSubtitle: verdictSubtitle,
      ringColor: ringColor,
      dims: dimsAnalysis,
      strengths: strengths.length ? strengths : ['با شناخت بیشتر می‌توان نقاط مشترک عملی ساخت'],
      watches: watches.length ? watches : ['چالش حادی در پاسخ‌ها دیده نشد؛ تداوم گفت‌وگوی شفاف کافی است'],
      prompts: prompts
    };
  }

  /* -------------------- SVG Radar Chart -------------------- */
  function buildRadarSvg(p1, p2) {
    const size = 400;
    const cx = size / 2;
    const cy = size / 2;
    const maxR = 122;
    const levels = [0.25, 0.5, 0.75, 1];
    const count = DIMENSIONS.length;

    function pointAt(idx, ratio) {
      const angle = (Math.PI * 2 * idx) / count - Math.PI / 2;
      return {
        x: cx + Math.cos(angle) * maxR * ratio,
        y: cy + Math.sin(angle) * maxR * ratio
      };
    }

    function polyPoints(scores) {
      return scores.map(function (score, idx) {
        const pt = pointAt(idx, Math.max(0.06, score / 100));
        return pt.x.toFixed(1) + ',' + pt.y.toFixed(1);
      }).join(' ');
    }

    let grid = '';
    levels.forEach(function (lvl) {
      const pts = [];
      for (let i = 0; i < count; i++) {
        const p = pointAt(i, lvl);
        pts.push(p.x.toFixed(1) + ',' + p.y.toFixed(1));
      }
      grid += '<polygon points="' + pts.join(' ') + '" fill="none" stroke="#DCE4E2" stroke-width="' + (lvl === 1 ? '1.5' : '1') + '" />';
    });

    let axes = '';
    let labels = '';
    DIMENSIONS.forEach(function (dim, i) {
      const end = pointAt(i, 1);
      axes += '<line x1="' + cx + '" y1="' + cy + '" x2="' + end.x.toFixed(1) + '" y2="' + end.y.toFixed(1) + '" stroke="#DCE4E2" stroke-width="1" />';
      const lp = pointAt(i, 1.27);
      let anchor = 'middle';
      if (lp.x > cx + 24) anchor = 'start';
      if (lp.x < cx - 24) anchor = 'end';
      const dy = lp.y < cy - maxR * 0.9 ? -4 : (lp.y > cy + maxR * 0.9 ? 14 : 5);
      labels += '<text x="' + lp.x.toFixed(1) + '" y="' + (lp.y + dy).toFixed(1) + '" text-anchor="' + anchor + '" fill="#142321" font-size="13" font-weight="600">' + escapeHtml(dim.shortLabel) + '</text>';
    });

    let shapes = '';
    if (p1) {
      const c1 = PROFILES_META[p1.id].color;
      const fill1 = p1.id === 'fatemeh' ? 'rgba(109,76,125,0.18)' : 'rgba(15,118,110,0.18)';
      shapes += '<polygon points="' + polyPoints(p1.s) + '" fill="' + fill1 + '" stroke="' + c1 + '" stroke-width="2.5" stroke-linejoin="round" />';
      p1.s.forEach(function (s, i) {
        const pt = pointAt(i, Math.max(0.06, s / 100));
        shapes += '<circle cx="' + pt.x.toFixed(1) + '" cy="' + pt.y.toFixed(1) + '" r="4.5" fill="' + c1 + '" stroke="#fff" stroke-width="1.5" />';
      });
    }
    if (p2) {
      const c2 = PROFILES_META[p2.id].color;
      const fill2 = p2.id === 'fatemeh' ? 'rgba(109,76,125,0.16)' : 'rgba(15,118,110,0.16)';
      shapes += '<polygon points="' + polyPoints(p2.s) + '" fill="' + fill2 + '" stroke="' + c2 + '" stroke-width="2.5" stroke-linejoin="round" />';
      p2.s.forEach(function (s, i) {
        const pt = pointAt(i, Math.max(0.06, s / 100));
        shapes += '<circle cx="' + pt.x.toFixed(1) + '" cy="' + pt.y.toFixed(1) + '" r="4.5" fill="' + c2 + '" stroke="#fff" stroke-width="1.5" />';
      });
    }

    return (
      '<svg class="radar-svg" viewBox="-36 -18 472 436" role="img" aria-label="نمودار رادار ۶ بُعد شخصیت">' +
      grid + axes + shapes + labels +
      '</svg>'
    );
  }

  /* -------------------- Views -------------------- */
  function renderProfileCard(pid) {
    const meta = PROFILES_META[pid];
    const data = state.profiles[pid];
    const done = Boolean(data);
    const rel = done ? reliabilityInfo(data) : null;

    const statusBadge = done
      ? '<span class="badge ' + rel.badgeClass + '">تکمیل شد</span>'
      : '<span class="badge badge-neutral">در انتظار تست</span>';

    const summaryHtml = done
      ? '<div class="profile-summary-bar">' +
          '<span>ثبات پاسخ: <strong>' + toFaDigits(data.r) + '٪</strong></span>' +
          '<span>' + escapeHtml(formatRelativeDate(data.ts)) + '</span>' +
        '</div>'
      : '<div class="profile-summary-bar">' +
          '<span>۳۶ سؤال کوتاه</span>' +
          '<span>حدود ۵ دقیقه</span>' +
        '</div>';

    const actionsHtml = done
      ? '<button type="button" class="btn ' + meta.btnClass + ' btn-block" data-view-profile="' + pid + '">مشاهده پروفایل ' + meta.name + '</button>' +
        '<button type="button" class="btn btn-secondary btn-block" data-start-profile="' + pid + '">تکرار تست</button>'
      : '<button type="button" class="btn ' + meta.btnClass + ' btn-block" data-start-profile="' + pid + '">ورود به پروفایل و شروع تست</button>';

    return (
      '<article class="profile-card ' + meta.cardClass + '">' +
        '<div class="profile-card-head">' +
          '<div class="profile-avatar ' + meta.avatarClass + '" aria-hidden="true">' + meta.initial + '</div>' +
          '<div class="profile-title-wrap">' +
            '<h2 class="profile-name">' + meta.name + '</h2>' +
            '<p class="profile-meta">' + statusBadge + '</p>' +
          '</div>' +
        '</div>' +
        summaryHtml +
        '<div class="profile-actions">' + actionsHtml + '</div>' +
      '</article>'
    );
  }

  function renderHome() {
    const aDone = Boolean(state.profiles.alireza);
    const fDone = Boolean(state.profiles.fatemeh);
    const doneCount = (aDone ? 1 : 0) + (fDone ? 1 : 0);
    const bothDone = aDone && fDone;

    topbarMeta.textContent = 'علیرضا و فاطمه';

    const syncLabel = state.syncMode === 'server'
      ? '<div class="sync-pill"><span class="sync-dot" aria-hidden="true"></span><span>همگام‌سازی زنده فعال — هر دو گوشی مستقیم متصل‌اند</span></div>'
      : '<div class="sync-pill"><span class="sync-dot local" aria-hidden="true"></span><span>حالت آفلاین/لینک — برای دو گوشی از دکمه لینک داخل پروفایل استفاده کنید</span></div>';

    let pairCardHtml = '';
    if (bothDone) {
      const analysis = analyzePair(state.profiles.alireza, state.profiles.fatemeh);
      pairCardHtml =
        '<section class="pair-status-card ready">' +
          '<div>' +
            '<span class="badge badge-ok" style="margin-bottom:6px;">هر دو پروفایل کامل شد</span>' +
            '<h2 style="margin-bottom:4px;">نتیجه مقایسه علیرضا و فاطمه آماده‌ست</h2>' +
            '<p class="muted" style="margin:0;">شاخص هم‌راستایی: <strong style="color:var(--ink);">' + toFaDigits(analysis.overall) + '٪</strong> — ' + escapeHtml(analysis.verdictTitle) + '</p>' +
          '</div>' +
          '<button type="button" class="btn btn-primary" id="openPairBtn">دیدن نتیجه مقایسه</button>' +
        '</section>';
    } else {
      const waitingName = aDone ? 'فاطمه' : (fDone ? 'علیرضا' : 'علیرضا و فاطمه');
      pairCardHtml =
        '<section class="pair-status-card">' +
          '<div>' +
            '<span class="badge badge-neutral" style="margin-bottom:6px;">' + toFaDigits(doneCount) + ' از ۲ پروفایل تکمیل شده</span>' +
            '<h2 style="margin-bottom:4px;">نتیجه مقایسه مشترک</h2>' +
            '<p class="muted" style="margin:0;">به‌محض اینکه ' + waitingName + ' تست را تمام کند، مقایسه کامل همین‌جا باز می‌شود.</p>' +
          '</div>' +
          '<span class="badge badge-warn">قفل تا تکمیل هر دو</span>' +
        '</section>';
    }

    const importSection = state.syncMode === 'server'
      ? ''
      : '<div class="panel-subtle">' +
          '<button type="button" class="disclosure-toggle" id="toggleCodeBtn" aria-expanded="false">' +
            '<span>کد یا لینک نتیجه از گوشی دیگر داری؟</span>' +
            '<span aria-hidden="true">▾</span>' +
          '</button>' +
          '<div id="codeDrawer" class="disclosure-body hidden">' +
            '<div class="field" style="margin-bottom:10px;">' +
              '<label for="pasteCodeInput">کد یا لینک دریافتی را بچسبان تا داخل پروفایل‌ها ثبت شود:</label>' +
              '<textarea id="pasteCodeInput" class="textarea" placeholder="H1.eyJ..."></textarea>' +
              '<p id="codeError" class="input-error hidden"></p>' +
            '</div>' +
            '<button type="button" class="btn btn-secondary" id="applyCodeBtn">وارد کردن به پروفایل</button>' +
          '</div>' +
        '</div>';

    const resetBtnHtml = doneCount > 0
      ? '<div class="btn-row no-print" style="justify-content:center;margin-top:8px;">' +
          '<button type="button" class="btn btn-ghost" id="resetAllBtn">پاک کردن هر دو پروفایل و شروع از نو</button>' +
        '</div>'
      : '';

    appRoot.innerHTML =
      '<div style="text-align:center;margin-bottom:18px;">' +
        '<h1 style="margin-bottom:8px;">پروفایل‌های علیرضا و فاطمه</h1>' +
        '<p class="lead" style="max-width:520px;margin:0 auto 14px;">هر کدوم روی پروفایل خودتون کلیک کنید و به ۳۶ سؤال کوتاه جواب بدید. بعد از تموم شدن هر دو، مقایسه کامل باز می‌شه.</p>' +
        syncLabel +
      '</div>' +

      '<div class="profiles-grid">' +
        renderProfileCard('alireza') +
        renderProfileCard('fatemeh') +
      '</div>' +

      pairCardHtml +
      importSection +

      '<div class="disclaimer-box">' +
        '<strong>یادآوری شفاف:</strong> پرسش‌های اصلی تست کلینیکی MMPI دارای حق‌کپی‌رایت هستند و تفسیر تخصصی می‌خواهند. این سایت بر پایه مدل علمی آزاد <strong>۵ عامل بزرگ شخصیت</strong>، سبک ارتباطی و ۳ جفت سؤال کنترل ثبات ساخته شده تا به شناخت بهتر و گفت‌وگو کمک کند — جایگزین تشخیص پزشکی نیست.' +
      '</div>' +
      resetBtnHtml;

    appRoot.querySelectorAll('[data-start-profile]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const pid = btn.getAttribute('data-start-profile');
        startProfileQuiz(pid);
      });
    });

    appRoot.querySelectorAll('[data-view-profile]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const pid = btn.getAttribute('data-view-profile');
        state.activeProfileId = pid;
        state.view = 'single';
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });

    const openPairBtn = document.getElementById('openPairBtn');
    if (openPairBtn) {
      openPairBtn.addEventListener('click', function () {
        state.view = 'pair';
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    const resetAllBtn = document.getElementById('resetAllBtn');
    if (resetAllBtn) {
      resetAllBtn.addEventListener('click', function () {
        if (window.confirm('هر دو پروفایل علیرضا و فاطمه پاک شوند؟')) {
          resetAllProfiles();
        }
      });
    }

    const toggleCodeBtn = document.getElementById('toggleCodeBtn');
    const codeDrawer = document.getElementById('codeDrawer');
    if (toggleCodeBtn && codeDrawer) {
      toggleCodeBtn.addEventListener('click', function () {
        const isHidden = codeDrawer.classList.toggle('hidden');
        toggleCodeBtn.setAttribute('aria-expanded', String(!isHidden));
      });
    }

    const applyCodeBtn = document.getElementById('applyCodeBtn');
    if (applyCodeBtn) {
      applyCodeBtn.addEventListener('click', function () {
        const input = document.getElementById('pasteCodeInput');
        const err = document.getElementById('codeError');
        const parsed = parseIncomingString(input.value);
        if (!parsed) {
          err.textContent = 'کد یا لینک معتبر نیست. مطمئن شو کامل کپی شده باشد.';
          err.classList.remove('hidden');
          return;
        }
        err.classList.add('hidden');
        parsed.profiles.forEach(function (p) {
          state.profiles[p.id] = p;
        });
        saveLocalProfiles();
        if (state.profiles.alireza && state.profiles.fatemeh) {
          state.view = 'pair';
          showToast('هر دو پروفایل آماده شدند!');
        } else {
          state.view = 'home';
          showToast('پروفایل ' + parsed.profiles[0].n + ' ثبت شد!');
        }
        render();
      });
    }
  }

  function startProfileQuiz(pid) {
    state.activeProfileId = pid;
    state.answers = {};
    state.currentIndex = 0;
    state.startedAt = Date.now();
    state.view = 'quiz';
    saveDraft();
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderQuiz() {
    const pid = state.activeProfileId || 'alireza';
    const meta = PROFILES_META[pid];
    const total = QUESTIONS.length;
    const idx = state.currentIndex;
    const q = QUESTIONS[idx];
    const currentAnswer = state.answers[q.id];
    const pct = Math.round(((idx + (currentAnswer ? 1 : 0)) / total) * 100);

    topbarMeta.textContent = 'پروفایل ' + meta.name;

    const optionsHtml = LIKERT.map(function (opt) {
      const selClass = Number(currentAnswer) === opt.value ? ' selected' : '';
      const styleOverride = (Number(currentAnswer) === opt.value && pid === 'fatemeh')
        ? ' style="background:var(--p2);border-color:var(--p2);"'
        : '';
      return (
        '<button type="button" class="likert-btn' + selClass + '" data-value="' + opt.value + '"' + styleOverride + '>' +
          '<span>' + escapeHtml(opt.label) + '</span>' +
          '<span class="likert-key">' + toFaDigits(opt.value) + '</span>' +
        '</button>'
      );
    }).join('');

    appRoot.innerHTML =
      '<div class="narrow">' +
        '<div class="profile-switch-row">' +
          '<span class="legend-item"><span class="swatch" style="background:' + meta.color + ';"></span>پروفایل <strong>' + meta.name + '</strong></span>' +
          '<span class="num muted">سؤال <strong>' + toFaDigits(idx + 1) + '</strong> از ' + toFaDigits(total) + ' (' + toFaDigits(pct) + '٪)</span>' +
        '</div>' +
        '<div class="progress-track" aria-hidden="true">' +
          '<div class="progress-fill" style="width:' + pct + '%;background:' + meta.color + ';"></div>' +
        '</div>' +
        '<section class="panel question-card">' +
          '<p class="question-text">' + escapeHtml(q.text) + '</p>' +
          '<div class="likert-list" role="radiogroup" aria-label="گزینه‌های پاسخ">' +
            optionsHtml +
          '</div>' +
        '</section>' +
        '<div class="quiz-nav">' +
          '<button type="button" class="btn btn-ghost" id="prevBtn"' + (idx === 0 ? ' disabled style="opacity:0.4;cursor:not-allowed;"' : '') + '>سؤال قبلی</button>' +
          '<span class="quiz-hint">کلیدهای ۱ تا ۵ هم کار می‌کنن</span>' +
          '<button type="button" class="btn btn-ghost" id="backHomeFromQuiz">بازگشت</button>' +
        '</div>' +
      '</div>';

    appRoot.querySelectorAll('.likert-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        selectAnswer(Number(btn.getAttribute('data-value')));
      });
    });

    document.getElementById('prevBtn').addEventListener('click', function () {
      if (state.currentIndex > 0) {
        state.currentIndex -= 1;
        saveDraft();
        renderQuiz();
      }
    });

    document.getElementById('backHomeFromQuiz').addEventListener('click', function () {
      if (window.confirm('از تست خارج شوی؟ اگر دوباره شروع کنی پاسخ‌های فعلی پاک می‌شوند.')) {
        clearDraft();
        state.answers = {};
        state.currentIndex = 0;
        state.view = 'home';
        render();
      }
    });
  }

  function selectAnswer(value) {
    if (advanceLock) return;
    advanceLock = true;
    const pid = state.activeProfileId || 'alireza';
    const q = QUESTIONS[state.currentIndex];
    state.answers[q.id] = value;
    saveDraft();

    appRoot.querySelectorAll('.likert-btn').forEach(function (b) {
      const isSel = Number(b.getAttribute('data-value')) === value;
      b.classList.toggle('selected', isSel);
      if (isSel && pid === 'fatemeh') {
        b.style.background = 'var(--p2)';
        b.style.borderColor = 'var(--p2)';
      } else {
        b.style.background = '';
        b.style.borderColor = '';
      }
    });

    setTimeout(function () {
      advanceLock = false;
      if (state.currentIndex < QUESTIONS.length - 1) {
        state.currentIndex += 1;
        saveDraft();
        renderQuiz();
      } else {
        finishQuiz();
      }
    }, 170);
  }

  function finishQuiz() {
    const pid = state.activeProfileId || 'alireza';
    const elapsed = Date.now() - state.startedAt;
    const payload = computePayload(pid, state.answers, elapsed);
    clearDraft();

    persistProfile(pid, payload).then(function () {
      const otherId = getOtherId(pid);
      if (state.profiles[otherId]) {
        state.view = 'pair';
        if (state.syncMode !== 'server') {
          window.location.hash = 'pair=' + encodeJson(state.profiles.alireza) + '.' + encodeJson(state.profiles.fatemeh);
        }
      } else {
        state.activeProfileId = pid;
        state.view = 'single';
        if (state.syncMode !== 'server') {
          window.location.hash = 'p1=' + encodeJson(payload);
        }
      }
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  function renderSingle() {
    const pid = state.activeProfileId || (state.profiles.alireza ? 'alireza' : 'fatemeh');
    const p = state.profiles[pid];
    if (!p) {
      state.view = 'home';
      renderHome();
      return;
    }

    const meta = PROFILES_META[pid];
    const otherId = getOtherId(pid);
    const otherMeta = PROFILES_META[otherId];
    const otherDone = Boolean(state.profiles[otherId]);
    const rel = reliabilityInfo(p);

    const shareUrl = buildUrlWithHash('p1=' + encodeJson(p));
    const shareCode = 'H1.' + encodeJson(p);
    const canNativeShare = typeof navigator.share === 'function';

    topbarMeta.textContent = 'پروفایل ' + meta.name;

    const nextStepBox = otherDone
      ? '<section class="pair-status-card ready">' +
          '<div>' +
            '<h2 style="margin-bottom:4px;">نتیجه مقایسه آماده‌ست</h2>' +
            '<p class="muted" style="margin:0;">پروفایل ' + otherMeta.name + ' هم تکمیل شده است.</p>' +
          '</div>' +
          '<button type="button" class="btn btn-primary" id="goPairBtn">مشاهده مقایسه</button>' +
        '</section>'
      : (state.syncMode === 'server'
          ? '<section class="panel share-box">' +
              '<h2>نتیجه ' + meta.name + ' ذخیره شد</h2>' +
              '<p class="muted" style="margin-bottom:0;">به‌محض اینکه <strong>' + otherMeta.name + '</strong> روی گوشی خودش وارد همین آدرس شود و پروفایلش را تکمیل کند، نتیجه مقایسه برای هر دوتان همین‌جا باز می‌شود.</p>' +
            '</section>'
          : '<section class="panel share-box">' +
              '<h2>این لینک را برای ' + otherMeta.name + ' بفرست</h2>' +
              '<p class="muted">چون سایت الان بدون سرور باز شده، با فرستادن این لینک پروفایل تو روی گوشی ' + otherMeta.name + ' هم همگام می‌شود و بعد از تست او نتیجه مشترک باز می‌شود.</p>' +
              '<div class="copy-field">' +
                '<input type="text" readonly id="shareLinkInput" value="' + escapeHtml(shareUrl) + '" aria-label="لینک پروفایل" />' +
                '<button type="button" class="btn ' + meta.btnClass + '" id="copyLinkBtn">کپی لینک</button>' +
              '</div>' +
              '<div class="btn-row">' +
                (canNativeShare ? '<button type="button" class="btn btn-secondary" id="nativeShareBtn">ارسال مستقیم</button>' : '') +
                '<button type="button" class="btn btn-secondary" id="copyCodeBtn">کپی کد کوتاه</button>' +
              '</div>' +
            '</section>');

    const traitsHtml = DIMENSIONS.map(function (dim, idx) {
      const score = p.s[idx];
      return (
        '<div class="trait-row">' +
          '<div class="trait-top">' +
            '<span class="trait-name">' + escapeHtml(dim.label) + '</span>' +
            '<span class="trait-score" style="color:' + meta.color + ';">' + toFaDigits(score) + '٪</span>' +
          '</div>' +
          '<div class="bar-track" aria-hidden="true">' +
            '<div class="bar-fill" style="width:' + score + '%;background:' + meta.color + ';"></div>' +
          '</div>' +
          '<p class="trait-desc">' + escapeHtml(getDimensionSingleText(dim, score)) + '</p>' +
        '</div>'
      );
    }).join('');

    appRoot.innerHTML =
      '<div class="narrow">' +
        '<div class="profile-switch-row no-print">' +
          '<button type="button" class="btn btn-ghost" id="backToProfilesBtn">بازگشت به پروفایل‌ها</button>' +
          '<button type="button" class="btn btn-ghost" id="retakeSelfBtn">تکرار تست ' + meta.name + '</button>' +
        '</div>' +

        nextStepBox +

        '<section class="panel">' +
          '<div class="dual-head">' +
            '<div class="profile-card-head">' +
              '<div class="profile-avatar ' + meta.avatarClass + '" aria-hidden="true">' + meta.initial + '</div>' +
              '<div>' +
                '<h1 style="font-size:1.45rem;margin-bottom:2px;">پروفایل ' + meta.name + '</h1>' +
                '<p class="muted" style="margin:0;">آخرین ثبت: ' + escapeHtml(formatRelativeDate(p.ts)) + '</p>' +
              '</div>' +
            '</div>' +
            '<span class="badge ' + rel.badgeClass + '">' + escapeHtml(rel.label) + '</span>' +
          '</div>' +
          '<div class="radar-wrap">' + buildRadarSvg(p, null) + '</div>' +
          '<p class="muted" style="margin:4px 0 0;text-align:center;">ثبات پاسخ‌ها: ' + toFaDigits(p.r) + '٪ — ' + escapeHtml(rel.note) + '</p>' +
        '</section>' +

        '<section class="panel">' +
          '<h2>جزئیات ۶ بُعد شخصیت</h2>' +
          '<div class="trait-list">' + traitsHtml + '</div>' +
        '</section>' +
      '</div>';

    document.getElementById('backToProfilesBtn').addEventListener('click', function () {
      state.view = 'home';
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    document.getElementById('retakeSelfBtn').addEventListener('click', function () {
      startProfileQuiz(pid);
    });

    const goPairBtn = document.getElementById('goPairBtn');
    if (goPairBtn) {
      goPairBtn.addEventListener('click', function () {
        state.view = 'pair';
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    const copyLinkBtn = document.getElementById('copyLinkBtn');
    if (copyLinkBtn) {
      copyLinkBtn.addEventListener('click', function () {
        copyText(shareUrl, 'لینک کپی شد — بفرست برای ' + otherMeta.name);
      });
    }

    const copyCodeBtn = document.getElementById('copyCodeBtn');
    if (copyCodeBtn) {
      copyCodeBtn.addEventListener('click', function () {
        copyText(shareCode, 'کد کوتاه کپی شد');
      });
    }

    const nativeBtn = document.getElementById('nativeShareBtn');
    if (nativeBtn) {
      nativeBtn.addEventListener('click', function () {
        navigator.share({
          title: 'هم‌نگاه — پروفایل ' + meta.name,
          text: meta.name + ' تست خودش رو توی هم‌نگاه تموم کرد. نوبت توئه:',
          url: shareUrl
        }).catch(function () { /* canceled */ });
      });
    }
  }

  function renderPair() {
    const p1 = state.profiles.alireza;
    const p2 = state.profiles.fatemeh;
    if (!p1 || !p2) {
      state.view = 'home';
      renderHome();
      return;
    }

    const analysis = analyzePair(p1, p2);
    const rel1 = reliabilityInfo(p1);
    const rel2 = reliabilityInfo(p2);

    const shareUrl = buildUrlWithHash('pair=' + encodeJson(p1) + '.' + encodeJson(p2));
    const shareCode = 'H2.' + encodeJson(p1) + '.' + encodeJson(p2);
    const canNativeShare = typeof navigator.share === 'function';

    const circumference = 2 * Math.PI * 52;
    const dashOffset = circumference * (1 - analysis.overall / 100);

    topbarMeta.textContent = 'علیرضا و فاطمه';

    const dimsHtml = analysis.dims.map(function (d) {
      const leftPos = Math.min(d.a, d.b);
      const widthPct = Math.abs(d.a - d.b);
      return (
        '<div class="dual-card">' +
          '<div class="dual-head">' +
            '<h3>' + escapeHtml(d.dim.label) + '</h3>' +
            '<span class="badge ' + d.badgeClass + '">' + escapeHtml(d.badgeText) + '</span>' +
          '</div>' +
          '<div class="dual-scores">' +
            '<span class="score-p1">علیرضا: ' + toFaDigits(d.a) + '٪</span>' +
            '<span class="score-p2">فاطمه: ' + toFaDigits(d.b) + '٪</span>' +
            '<span class="muted">فاصله: ' + toFaDigits(d.gap) + '٪</span>' +
          '</div>' +
          '<div class="dual-track" aria-hidden="true">' +
            '<div class="dual-connector" style="left:' + leftPos + '%;width:' + widthPct + '%;"></div>' +
            '<div class="dual-dot dual-dot-p1" style="left:' + d.a + '%;"></div>' +
            '<div class="dual-dot dual-dot-p2" style="left:' + d.b + '%;"></div>' +
          '</div>' +
          '<div class="dual-scale-labels">' +
            '<span>' + escapeHtml(d.dim.highLabel) + '</span>' +
            '<span>' + escapeHtml(d.dim.lowLabel) + '</span>' +
          '</div>' +
          '<p class="dual-note">' + escapeHtml(d.note) + '</p>' +
        '</div>'
      );
    }).join('');

    const strengthsHtml = analysis.strengths.map(function (s) { return '<li>' + escapeHtml(s) + '</li>'; }).join('');
    const watchesHtml = analysis.watches.map(function (w) { return '<li>' + escapeHtml(w) + '</li>'; }).join('');
    const promptsHtml = analysis.prompts.map(function (pr) {
      return '<li><strong>' + escapeHtml(pr.label) + ':</strong> ' + escapeHtml(pr.text) + '</li>';
    }).join('');

    const shareSection = state.syncMode === 'server'
      ? '<div class="btn-row no-print" style="justify-content:center;margin-bottom:18px;">' +
          '<button type="button" class="btn btn-secondary" id="printResultBtn">چاپ / ذخیره PDF</button>' +
          '<button type="button" class="btn btn-ghost" id="viewAlirezaBtn">پروفایل علیرضا</button>' +
          '<button type="button" class="btn btn-ghost" id="viewFatemehBtn">پروفایل فاطمه</button>' +
        '</div>'
      : '<section class="panel share-box pair-share">' +
          '<h2>اشتراک‌گذاری نتیجه مشترک</h2>' +
          '<p class="muted">این لینک را برای هم بفرستید تا روی هر دو گوشی همین مقایسه باز شود:</p>' +
          '<div class="copy-field">' +
            '<input type="text" readonly id="pairLinkInput" value="' + escapeHtml(shareUrl) + '" aria-label="لینک نتیجه مشترک" />' +
            '<button type="button" class="btn btn-plum" id="copyPairLinkBtn">کپی لینک نتیجه</button>' +
          '</div>' +
          '<div class="btn-row">' +
            (canNativeShare ? '<button type="button" class="btn btn-secondary" id="nativeSharePairBtn">ارسال مستقیم</button>' : '') +
            '<button type="button" class="btn btn-secondary" id="copyPairCodeBtn">کپی کد نتیجه</button>' +
            '<button type="button" class="btn btn-ghost no-print" id="printResultBtn">چاپ / ذخیره PDF</button>' +
          '</div>' +
        '</section>';

    appRoot.innerHTML =
      '<div class="profile-switch-row no-print">' +
        '<button type="button" class="btn btn-ghost" id="backToProfilesFromPair">بازگشت به پروفایل‌ها</button>' +
        '<span class="muted">مقایسه علیرضا و فاطمه</span>' +
      '</div>' +

      '<section class="panel">' +
        '<div class="pair-hero">' +
          '<div>' +
            '<h1>' + escapeHtml(analysis.verdictTitle) + '</h1>' +
            '<p class="lead" style="margin-bottom:0;">' + escapeHtml(analysis.verdictSubtitle) + '</p>' +
          '</div>' +
          '<div class="score-ring" aria-label="شاخص هم‌راستایی ' + toFaDigits(analysis.overall) + ' درصد">' +
            '<svg viewBox="0 0 120 120">' +
              '<circle cx="60" cy="60" r="52" fill="none" stroke="#E2E9E7" stroke-width="10" />' +
              '<circle cx="60" cy="60" r="52" fill="none" stroke="' + analysis.ringColor + '" stroke-width="10" stroke-linecap="round" stroke-dasharray="' + circumference.toFixed(1) + '" stroke-dashoffset="' + dashOffset.toFixed(1) + '" />' +
            '</svg>' +
            '<div class="score-ring-value">' +
              '<strong>' + toFaDigits(analysis.overall) + '٪</strong>' +
              '<span>شاخص هم‌راستایی</span>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</section>' +

      shareSection +

      '<section class="panel">' +
        '<h2>نمودار مقایسه‌ای علیرضا و فاطمه</h2>' +
        '<div class="radar-wrap">' +
          buildRadarSvg(p1, p2) +
          '<div class="legend">' +
            '<span class="legend-item"><span class="swatch swatch-p1"></span>علیرضا</span>' +
            '<span class="legend-item"><span class="swatch swatch-p2"></span>فاطمه</span>' +
          '</div>' +
        '</div>' +
      '</section>' +

      '<div class="insight-grid">' +
        '<section class="panel" style="margin-bottom:0;">' +
          '<h2 style="color:var(--ok);">نقاط قوت مشترک</h2>' +
          '<ul class="insight-list">' + strengthsHtml + '</ul>' +
        '</section>' +
        '<section class="panel" style="margin-bottom:0;">' +
          '<h2 style="color:var(--warn);">جاهایی که نیاز به توجه دارد</h2>' +
          '<ul class="insight-list">' + watchesHtml + '</ul>' +
        '</section>' +
      '</div>' +

      '<section class="panel">' +
        '<h2>مقایسه دقیق در هر ۶ بُعد</h2>' +
        '<div class="dual-list">' + dimsHtml + '</div>' +
      '</section>' +

      '<section class="panel">' +
        '<h2>۳ سؤال پیشنهادی برای گفت‌وگو با هم</h2>' +
        '<p class="muted">بر اساس نزدیک‌ترین یا حساس‌ترین تفاوت‌های شما انتخاب شده‌اند:</p>' +
        '<ul class="prompts-list">' + promptsHtml + '</ul>' +
      '</section>' +

      '<section class="panel">' +
        '<h2>بررسی ثبات و دقت پاسخ‌ها</h2>' +
        '<div class="validity-grid">' +
          '<div class="validity-item">' +
            '<strong>علیرضا — ' + toFaDigits(p1.r) + '٪ <span class="badge ' + rel1.badgeClass + '">' + escapeHtml(rel1.label) + '</span></strong>' +
            '<span class="muted">' + escapeHtml(rel1.note) + '</span>' +
          '</div>' +
          '<div class="validity-item">' +
            '<strong>فاطمه — ' + toFaDigits(p2.r) + '٪ <span class="badge ' + rel2.badgeClass + '">' + escapeHtml(rel2.label) + '</span></strong>' +
            '<span class="muted">' + escapeHtml(rel2.note) + '</span>' +
          '</div>' +
        '</div>' +
      '</section>' +

      '<div class="disclaimer-box">' +
        '<strong>نکته مهم:</strong> عدد هم‌راستایی برای کمک به شناخت بهتر و شروع گفت‌وگو است، نه حکم قطعی درباره آینده رابطه. در کنار این ابزار، گفت‌وگوی صریح یا مشاوره پیش از ازدواج بسیار ارزشمند است.' +
      '</div>';

    document.getElementById('backToProfilesFromPair').addEventListener('click', function () {
      state.view = 'home';
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    const viewA = document.getElementById('viewAlirezaBtn');
    if (viewA) {
      viewA.addEventListener('click', function () {
        state.activeProfileId = 'alireza';
        state.view = 'single';
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    const viewF = document.getElementById('viewFatemehBtn');
    if (viewF) {
      viewF.addEventListener('click', function () {
        state.activeProfileId = 'fatemeh';
        state.view = 'single';
        render();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    const copyPairLinkBtn = document.getElementById('copyPairLinkBtn');
    if (copyPairLinkBtn) {
      copyPairLinkBtn.addEventListener('click', function () {
        copyText(shareUrl, 'لینک نتیجه مشترک کپی شد');
      });
    }

    const copyPairCodeBtn = document.getElementById('copyPairCodeBtn');
    if (copyPairCodeBtn) {
      copyPairCodeBtn.addEventListener('click', function () {
        copyText(shareCode, 'کد نتیجه کپی شد');
      });
    }

    const nativePairBtn = document.getElementById('nativeSharePairBtn');
    if (nativePairBtn) {
      nativePairBtn.addEventListener('click', function () {
        navigator.share({
          title: 'نتیجه مقایسه علیرضا و فاطمه',
          text: 'نتیجه تست دونفره هم‌نگاه آماده شد:',
          url: shareUrl
        }).catch(function () { /* canceled */ });
      });
    }

    document.getElementById('printResultBtn').addEventListener('click', function () {
      window.print();
    });
  }

  function render() {
    if (state.view === 'home') renderHome();
    else if (state.view === 'quiz') renderQuiz();
    else if (state.view === 'single') renderSingle();
    else if (state.view === 'pair') renderPair();
  }

  /* -------------------- Events & Boot -------------------- */
  document.addEventListener('keydown', function (e) {
    if (state.view !== 'quiz') return;
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (['1', '2', '3', '4', '5'].indexOf(e.key) !== -1) {
      e.preventDefault();
      selectAnswer(Number(e.key));
    } else if (e.key === 'ArrowRight' && state.currentIndex > 0) {
      state.currentIndex -= 1;
      saveDraft();
      renderQuiz();
    }
  });

  brandHomeBtn.addEventListener('click', function () {
    if (state.view === 'quiz') {
      if (!window.confirm('می‌خواهی به صفحه پروفایل‌ها برگردی؟ اگر تست را از نو شروع کنی، پاسخ‌های فعلی پاک می‌شوند.')) return;
    }
    state.view = 'home';
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  function loadFromLocation() {
    const parsed = parseIncomingString(window.location.hash) || parseIncomingString(window.location.search.replace(/^\?/, ''));
    if (!parsed) return false;
    parsed.profiles.forEach(function (p) {
      state.profiles[p.id] = p;
    });
    saveLocalProfiles();
    if (parsed.kind === 'pair' && state.profiles.alireza && state.profiles.fatemeh) {
      state.view = 'pair';
    } else {
      state.view = 'home';
    }
    return true;
  }

  window.addEventListener('hashchange', function () {
    if (loadFromLocation()) {
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  function checkUrlReset() {
    const search = window.location.search || '';
    const hash = window.location.hash || '';
    const wantsReset = /[?&]reset=1\b/.test(search) || hash === '#reset';
    if (!wantsReset) return false;
    state.profiles = { alireza: null, fatemeh: null };
    state.activeProfileId = null;
    state.answers = {};
    state.currentIndex = 0;
    try {
      localStorage.removeItem(LOCAL_PROFILES_KEY);
      localStorage.removeItem(DRAFT_KEY);
      localStorage.removeItem('hamnegah_draft_v1');
    } catch (e) { /* ignore */ }
    history.replaceState(null, '', window.location.pathname);
    state.view = 'home';
    showToast('هر دو پروفایل ریست و خام شدند.');
    return true;
  }

  if (!checkUrlReset()) {
    loadLocalProfiles();
    loadFromLocation();
  }
  render();
  detectAndFetchServer();
})();
