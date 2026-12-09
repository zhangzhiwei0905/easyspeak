(function () {
  'use strict';

  var DATA = window.EASYSPEAK_DEMO_DATA;
  if (!DATA) return;

  var STORAGE_COLS_KEY = 'easyspeak_admin_users_demo_cols_v1';
  var STORAGE_THEME_KEY = 'easyspeak_admin_demo_theme_v1';

  var DEFAULT_MIDDLE_ORDER = DATA.COLUMN_DEFS
    .filter(function (c) { return !c.pinned; })
    .map(function (c) { return c.id; });

  var DEFAULT_VISIBLE_MIDDLE = DATA.COLUMN_DEFS
    .filter(function (c) { return !c.pinned && c.defaultVisible; })
    .map(function (c) { return c.id; });

  function loadColPrefs() {
    try {
      var raw = localStorage.getItem(STORAGE_COLS_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.order) || !Array.isArray(parsed.visible)) return null;
      var validSet = {};
      DEFAULT_MIDDLE_ORDER.forEach(function (id) { validSet[id] = true; });
      var order = parsed.order.filter(function (id) { return validSet[id]; });
      DEFAULT_MIDDLE_ORDER.forEach(function (id) {
        if (order.indexOf(id) === -1) order.push(id);
      });
      var visible = parsed.visible.filter(function (id) { return validSet[id]; });
      if (visible.length === 0) visible = DEFAULT_VISIBLE_MIDDLE.slice();
      return {
        order: order,
        visible: visible,
        preset: typeof parsed.preset === 'string' ? parsed.preset : 'custom',
      };
    } catch (_e) {
      return null;
    }
  }

  function saveColPrefs() {
    try {
      localStorage.setItem(STORAGE_COLS_KEY, JSON.stringify({
        order: state.columnOrder,
        visible: state.visibleColumns,
        preset: state.activePreset,
      }));
    } catch (_e) {
      /* ignore storage failure */
    }
  }

  function loadInitialTheme() {
    try {
      var saved = localStorage.getItem(STORAGE_THEME_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch (_e) { /* ignore */ }
    return 'light';
  }

  var colPrefs = loadColPrefs();

  var state = {
    theme: loadInitialTheme(),
    users: DATA.users.slice(),
    activeTab: 'analytics',
    analyticsDays: 14,
    funnelDays: 7,
    funnelDailyMode: 'chart',
    dropoffTypeFilter: 'all',
    trendSeriesVisible: {
      new_users: true,
      active_users: true,
      checkins: true,
    },
    funnelSeriesVisible: {
      home_viewed: true,
      lesson_started: true,
      lesson_completed: true,
      checkins: true,
    },
    filters: {
      q: '',
      onlyNew: false,
      activity: 'all',
      platform: 'all',
      difficulty: 'all',
      version: 'all',
      hasConversation: 'all',
      quotaBucket: 'all',
      reminder: 'all',
      survey: 'all',
      streakBucket: 'all',
    },
    sort: {
      key: null,
      dir: null,
    },
    page: 1,
    pageSize: 20,
    columnOrder: colPrefs ? colPrefs.order : DEFAULT_MIDDLE_ORDER.slice(),
    visibleColumns: colPrefs ? colPrefs.visible : DEFAULT_VISIBLE_MIDDLE.slice(),
    activePreset: colPrefs ? colPrefs.preset : 'default',
    openPopover: null,
    drawerUserId: null,
    drawerTab: 'overview',
    quotaModalUserId: null,
    quotaMode: 'delta',
    quotaMinutes: 15,
    quotaNote: '',
    deleteModalUserId: null,
    dragColId: null,
  };

  /* ==================== Utilities ==================== */
  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function ico(name, extraClass) {
    return '<svg class="ico' + (extraClass ? ' ' + extraClass : '') + '" aria-hidden="true"><use href="#ico-' + name + '" /></svg>';
  }

  function durationText(seconds) {
    var sec = Math.max(0, Math.round(seconds || 0));
    if (sec === 0) return '0 分钟';
    if (sec < 60) return sec + ' 秒';
    var mins = Math.round(sec / 60);
    if (mins < 60) return mins + ' 分钟';
    var hrs = Math.floor(mins / 60);
    var rem = mins % 60;
    return rem > 0 ? hrs + ' 小时 ' + rem + ' 分' : hrs + ' 小时';
  }

  function fmtDateTime(iso) {
    if (!iso) return '暂无';
    var clean = String(iso).replace('T', ' ');
    if (clean.length >= 16) return clean.slice(5, 16);
    return clean;
  }

  function shortDate(iso) {
    if (!iso) return '-';
    return iso.length >= 10 ? iso.slice(5, 10) : iso;
  }

  function pct(part, total) {
    return total > 0 ? Math.round((part / total) * 100) : 0;
  }

  function userIdentity(u) {
    return u.phone || u.email || u.nickname || u.account_label || u.openid;
  }

  function platformLabel(p) {
    if (p === 'ios') return 'iOS';
    if (p === 'android') return 'Android';
    if (p === 'web') return 'Web';
    return '未知';
  }

  function accountTypeLabel(t) {
    if (t === 'sms') return '手机短信';
    if (t === 'email') return '邮箱账号';
    if (t === 'web') return '网页访客';
    if (t === 'wechat') return '微信';
    return '其他';
  }

  function diffMeta(tier) {
    return DATA.DIFFICULTY_META[tier] || { tier: 'unset', label: '未设置', cefr: '未选', badgeText: '未选难度' };
  }

  function scenarioTitle(id) {
    var found = DATA.LEARNING_SCENARIOS.find(function (s) { return s.id === id; });
    return found ? found.title : id;
  }

  var toastTimer = null;
  function showToast(msg) {
    var root = document.getElementById('toast-root');
    if (!root) return;
    root.innerHTML = '';
    if (toastTimer) window.clearTimeout(toastTimer);
    var el = document.createElement('div');
    el.className = 'toast-item';
    el.textContent = msg;
    root.appendChild(el);
    toastTimer = window.setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 2000);
  }

  var tooltipEl = document.getElementById('chart-tooltip');
  function showTooltip(html, clientX, clientY) {
    if (!tooltipEl) return;
    tooltipEl.innerHTML = html;
    tooltipEl.hidden = false;
    var pad = 14;
    var rect = tooltipEl.getBoundingClientRect();
    var left = clientX + pad;
    var top = clientY - rect.height - 10;
    if (left + rect.width > window.innerWidth - 12) {
      left = clientX - rect.width - pad;
    }
    if (top < 12) {
      top = clientY + 16;
    }
    tooltipEl.style.left = Math.max(8, left) + 'px';
    tooltipEl.style.top = Math.max(8, top) + 'px';
  }

  function hideTooltip() {
    if (tooltipEl) tooltipEl.hidden = true;
  }

  /* ==================== Theme ==================== */
  function applyTheme() {
    var root = document.documentElement;
    if (state.theme === 'dark') {
      root.setAttribute('data-theme', 'dark');
    } else {
      root.removeAttribute('data-theme');
    }
    var iconEl = document.getElementById('theme-toggle-icon');
    var labelEl = document.getElementById('theme-toggle-label');
    if (iconEl) {
      iconEl.innerHTML = '<use href="#ico-' + (state.theme === 'dark' ? 'sun' : 'moon') + '" />';
    }
    if (labelEl) {
      labelEl.textContent = state.theme === 'dark' ? '浅色' : '深色';
    }
  }

  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(STORAGE_THEME_KEY, state.theme); } catch (_e) { /* ignore */ }
    applyTheme();
  }

  /* ==================== Filtering & Sorting ==================== */
  function createCleanFilters() {
    return {
      q: '',
      onlyNew: false,
      activity: 'all',
      platform: 'all',
      difficulty: 'all',
      version: 'all',
      hasConversation: 'all',
      quotaBucket: 'all',
      reminder: 'all',
      survey: 'all',
      streakBucket: 'all',
    };
  }

  function resetAllFilters() {
    state.filters = createCleanFilters();
    state.page = 1;
  }

  function drillDownToUsers(patch, toastMsg) {
    state.filters = Object.assign(createCleanFilters(), patch || {});
    state.activeTab = 'users';
    state.page = 1;
    state.openPopover = null;
    renderAll();
    if (toastMsg) showToast(toastMsg);
  }

  function matchesVersion(u, verFilter) {
    var cv = u.client_version || {};
    var hasAny = Boolean(cv.native_version || cv.ota_version || cv.web_version);
    if (verFilter === 'outdated_native') return cv.native_latest === false;
    if (verFilter === 'outdated_ota') return cv.ota_latest === false;
    if (verFilter === 'pending_report') return !hasAny;
    if (verFilter === 'latest') {
      if (cv.web_version) return cv.web_version === DATA.latestOtaVersion;
      if (cv.native_version) return cv.native_latest === true && cv.ota_latest !== false;
      return false;
    }
    return true;
  }

  function matchesQuotaBucket(u, bucket) {
    if (bucket === 'uninitialized') return u.quota_initialized === false;
    if (bucket === 'zero') return u.quota_initialized !== false && u.balance_seconds === 0;
    if (bucket === 'low') return u.quota_initialized !== false && u.balance_seconds > 0 && u.balance_seconds < 300;
    if (bucket === 'mid') return u.balance_seconds >= 300 && u.balance_seconds < 1800;
    if (bucket === 'high') return u.balance_seconds >= 1800;
    return true;
  }

  function getFilteredUsers() {
    var f = state.filters;
    var q = f.q.trim().toLowerCase();
    return state.users.filter(function (u) {
      if (f.onlyNew && !u.is_new) return false;

      if (f.activity === 'registered_today' && !u.registered_today) return false;
      if (f.activity === 'checked_in_today' && !u.checked_in_today) return false;
      if (f.activity === 'active_today' && !u.active_today) return false;
      if (f.activity === 'active_7d' && !u.active_7d) return false;
      if (f.activity === 'dormant' && u.active_7d) return false;

      if (f.streakBucket === '0' && (u.active_streak_days || 0) !== 0) return false;
      if (f.streakBucket === '1' && (u.active_streak_days || 0) !== 1) return false;
      if (f.streakBucket === '2_6' && ((u.active_streak_days || 0) < 2 || (u.active_streak_days || 0) > 6)) return false;
      if (f.streakBucket === '2_plus' && (u.active_streak_days || 0) < 2) return false;
      if (f.streakBucket === '7_plus' && (u.active_streak_days || 0) < 7) return false;

      if (f.platform !== 'all') {
        if (f.platform === 'unknown') {
          if (u.register_platform != null) return false;
        } else {
          var uses = u.register_platform === f.platform
            || u.last_study_platform === f.platform
            || (u.study_platforms || []).indexOf(f.platform) !== -1;
          if (!uses) return false;
        }
      }

      if (f.difficulty !== 'all') {
        if (f.difficulty === 'unset' && u.difficulty_preference) return false;
        if (f.difficulty !== 'unset' && u.difficulty_preference !== f.difficulty) return false;
      }

      if (f.version !== 'all' && !matchesVersion(u, f.version)) return false;

      if (f.hasConversation === 'yes' && (u.conversation_seconds || 0) <= 0) return false;
      if (f.hasConversation === 'no' && (u.conversation_seconds || 0) > 0) return false;

      if (f.quotaBucket !== 'all' && !matchesQuotaBucket(u, f.quotaBucket)) return false;

      if (f.reminder === 'on' && !u.reminder_settings.reminder_enabled) return false;
      if (f.reminder === 'off' && u.reminder_settings.reminder_enabled) return false;
      if (f.reminder === 'denied' && u.reminder_settings.permission_state !== 'denied') return false;

      if (f.survey === 'completed' && !u.survey_completed) return false;
      if (f.survey === 'skipped' && !u.survey_skipped) return false;
      if (f.survey === 'pending' && (u.survey_completed || u.survey_skipped)) return false;

      if (q) {
        var cv = u.client_version || {};
        var hay = [
          u.phone || '',
          u.email || '',
          u.account_label || '',
          u.openid || '',
          u.nickname || '',
          platformLabel(u.register_platform),
          (u.study_platforms || []).map(platformLabel).join(' '),
          cv.native_version || '',
          cv.ota_version || '',
          cv.web_version || '',
        ].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function sortValue(u, key) {
    if (key === 'active_streak_days') return u.active_streak_days || 0;
    if (key === 'learned_items') return u.learned_items || 0;
    if (key === 'balance_seconds') return u.balance_seconds || 0;
    if (key === 'conversation_seconds') return u.conversation_seconds || 0;
    if (key === 'avg_mastery') return u.avg_mastery == null ? -1 : u.avg_mastery;
    if (key === 'difficulty_rank') {
      return u.difficulty_preference === 'advanced' ? 3
        : u.difficulty_preference === 'intermediate' ? 2
        : u.difficulty_preference === 'beginner' ? 1 : 0;
    }
    if (key === 'last_active_ts') return u.last_learn_at ? Date.parse(u.last_learn_at) : 0;
    if (key === 'created_at_ts') return u.created_at ? Date.parse(u.created_at) : 0;
    return 0;
  }

  function getSortedUsers() {
    var list = getFilteredUsers().slice();
    if (!state.sort.key || !state.sort.dir) return list;
    var key = state.sort.key;
    var mul = state.sort.dir === 'asc' ? 1 : -1;
    list.sort(function (a, b) {
      var va = sortValue(a, key);
      var vb = sortValue(b, key);
      if (va === vb) return 0;
      return va > vb ? mul : -mul;
    });
    return list;
  }

  function buildActiveFilterTags() {
    var f = state.filters;
    var tags = [];
    if (f.q.trim()) tags.push({ key: 'q', label: '搜索', value: f.q.trim() });
    if (f.onlyNew) tags.push({ key: 'onlyNew', label: '注册', value: '仅新注册未读' });

    var actMap = {
      registered_today: '今日注册',
      checked_in_today: '今日已打卡',
      active_today: '今日活跃',
      active_7d: '近 7 日活跃',
      dormant: '沉睡 (>7日)',
    };
    if (f.activity !== 'all') tags.push({ key: 'activity', label: '活跃', value: actMap[f.activity] || f.activity });

    var streakMap = { '0': '0 天', '1': '1 天', '2_6': '2-6 天', '2_plus': '>= 2 天', '7_plus': '>= 7 天' };
    if (f.streakBucket !== 'all') tags.push({ key: 'streakBucket', label: '连续', value: streakMap[f.streakBucket] || f.streakBucket });

    if (f.platform !== 'all') tags.push({ key: 'platform', label: '端来源', value: f.platform === 'unknown' ? '历史未知' : platformLabel(f.platform) });

    if (f.difficulty !== 'all') tags.push({ key: 'difficulty', label: '难度', value: diffMeta(f.difficulty).badgeText });

    var verMap = { latest: '已是最新', outdated_native: '底座待更新', outdated_ota: 'OTA 待更新', pending_report: '待上报' };
    if (f.version !== 'all') tags.push({ key: 'version', label: '版本', value: verMap[f.version] || f.version });

    if (f.hasConversation !== 'all') tags.push({ key: 'hasConversation', label: 'AI 对话', value: f.hasConversation === 'yes' ? '已使用' : '未使用' });

    var quotaMap = { uninitialized: '未激活赠送', zero: '余额耗尽 (0分)', low: '低余额 (<5分)', mid: '常规 (5-30分)', high: '充裕 (>=30分)' };
    if (f.quotaBucket !== 'all') tags.push({ key: 'quotaBucket', label: 'AI 额度', value: quotaMap[f.quotaBucket] || f.quotaBucket });

    var remMap = { on: '已开启', off: '已关闭', denied: '系统权限未开' };
    if (f.reminder !== 'all') tags.push({ key: 'reminder', label: '通知', value: remMap[f.reminder] || f.reminder });

    var survMap = { completed: '已完成', skipped: '已跳过', pending: '待填写' };
    if (f.survey !== 'all') tags.push({ key: 'survey', label: '问卷', value: survMap[f.survey] || f.survey });

    return tags;
  }

  /* ==================== Top Header & KPI Strip ==================== */
  function renderHeaderAndKpis() {
    var users = state.users;
    var total = users.length;
    var newUnread = users.filter(function (u) { return u.is_new; }).length;
    var regToday = users.filter(function (u) { return u.registered_today; }).length;
    var reg7d = users.filter(function (u) { return u.created_at >= '2026-12-03'; }).length;
    var checkinToday = users.filter(function (u) { return u.checked_in_today; }).length;
    var totalCheckinUsers = users.filter(function (u) { return u.checkin_days > 0; }).length;
    var activeToday = users.filter(function (u) { return u.active_today; }).length;
    var active7d = users.filter(function (u) { return u.active_7d; }).length;
    var streak2Plus = users.filter(function (u) { return (u.active_streak_days || 0) >= 2; }).length;
    var streak3Plus = users.filter(function (u) { return (u.active_streak_days || 0) >= 3; }).length;
    var streak7Plus = users.filter(function (u) { return (u.active_streak_days || 0) >= 7; }).length;
    var maxStreak = users.reduce(function (m, u) { return Math.max(m, u.active_streak_days || 0); }, 0);

    var yestPt = DATA.dailyTrend30[DATA.dailyTrend30.length - 2] || { new_users: 0, active_users: 0, checkins: 0 };

    var subEl = document.getElementById('workspace-sub');
    if (subEl) {
      subEl.textContent = '共 ' + total + ' 位注册用户 · 近 7 日活跃 ' + active7d + ' 人 (' + pct(active7d, total) + '%) · 已合并学习漏斗与全量名录';
    }

    var pillEl = document.getElementById('new-users-pill');
    var pillTextEl = document.getElementById('new-users-pill-text');
    var sideBadge = document.getElementById('sidebar-new-badge');
    if (newUnread > 0) {
      if (pillEl) pillEl.hidden = false;
      if (pillTextEl) pillTextEl.textContent = '新增 ' + newUnread + ' 位注册用户';
      if (sideBadge) {
        sideBadge.hidden = false;
        sideBadge.textContent = '+' + newUnread;
      }
    } else {
      if (pillEl) pillEl.hidden = true;
      if (sideBadge) sideBadge.hidden = true;
    }

    var countBadge = document.getElementById('tab-users-count');
    if (countBadge) countBadge.textContent = String(total);

    var kpiItems = [
      {
        id: 'reg',
        dotColor: 'var(--chart-violet)',
        label: '新增注册',
        badge: '今日新增',
        value: '+' + regToday,
        unit: '人',
        delta: regToday - yestPt.new_users,
        meta: '昨日 +' + yestPt.new_users + ' · 近 7 日 +' + reg7d,
        footLeft: '累计 ' + total + ' 位用户',
        footRight: '点击筛看今日新客',
        isActive: state.activeTab === 'users' && state.filters.activity === 'registered_today',
        onClick: function () {
          drillDownToUsers({ activity: 'registered_today' }, '已筛选：今日新增注册用户');
        },
      },
      {
        id: 'checkin',
        dotColor: 'var(--chart-emerald)',
        label: '完成打卡',
        badge: '今日已打卡',
        value: String(checkinToday),
        unit: '人',
        delta: checkinToday - yestPt.checkins,
        meta: '昨日 ' + yestPt.checkins + ' 人 · 累计打卡 ' + totalCheckinUsers + ' 人',
        footLeft: '累计打卡渗透 ' + pct(totalCheckinUsers, total) + '%',
        footRight: '点击筛看打卡用户',
        isActive: state.activeTab === 'users' && state.filters.activity === 'checked_in_today',
        onClick: function () {
          drillDownToUsers({ activity: 'checked_in_today' }, '已筛选：今日已完成打卡用户');
        },
      },
      {
        id: 'streak',
        dotColor: 'var(--chart-amber)',
        label: '连续在学习',
        badge: '连续 >=2 天',
        value: String(streak2Plus),
        unit: '人',
        delta: null,
        meta: '>=3 天 ' + streak3Plus + ' 人 · >=7 天 ' + streak7Plus + ' 人',
        footLeft: '当前最长连续 ' + maxStreak + ' 天',
        footRight: '点击筛看连续学习',
        isActive: state.activeTab === 'users' && state.filters.streakBucket === '2_plus',
        onClick: function () {
          drillDownToUsers({ streakBucket: '2_plus' }, '已筛选：连续学习 >=2 天用户');
        },
      },
      {
        id: 'active',
        dotColor: 'var(--chart-blue)',
        label: '活跃学习',
        badge: '今日活跃',
        value: String(activeToday),
        unit: '人',
        delta: activeToday - yestPt.active_users,
        meta: '昨日 ' + yestPt.active_users + ' 人 · 近 7 日 ' + active7d + ' 人',
        footLeft: '近 7 日活跃率 ' + pct(active7d, total) + '%',
        footRight: '点击筛看今日活跃',
        isActive: state.activeTab === 'users' && state.filters.activity === 'active_today',
        onClick: function () {
          drillDownToUsers({ activity: 'active_today' }, '已筛选：今日活跃学习用户');
        },
      },
    ];

    var strip = document.getElementById('kpi-strip');
    if (!strip) return;
    strip.innerHTML = kpiItems.map(function (k) {
      var deltaHtml = '';
      if (k.delta !== null) {
        var isUp = k.delta >= 0;
        var sign = k.delta > 0 ? '+' : '';
        deltaHtml = '<span class="kpi-card__delta ' + (isUp ? 'is-up' : 'is-flat') + '">较昨日 ' + sign + k.delta + '</span>';
      }
      return '<button type="button" class="kpi-card' + (k.isActive ? ' is-active' : '') + '" data-kpi="' + k.id + '">'
        + '<div class="kpi-card__head">'
        + '<span class="kpi-card__label"><span class="kpi-card__label-dot" style="background:' + k.dotColor + '"></span>' + k.label + '</span>'
        + '<span class="kpi-card__badge">' + k.badge + '</span>'
        + '</div>'
        + '<div class="kpi-card__value-row">'
        + '<span class="kpi-card__value">' + k.value + '</span>'
        + '<span class="kpi-card__unit">' + k.unit + '</span>'
        + deltaHtml
        + '</div>'
        + '<div class="kpi-card__meta">' + k.meta + '</div>'
        + '<div class="kpi-card__foot"><span>' + k.footLeft + '</span><span>' + k.footRight + '</span></div>'
        + '</button>';
    }).join('');

    strip.querySelectorAll('.kpi-card').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var id = btn.getAttribute('data-kpi');
        var item = kpiItems.find(function (x) { return x.id === id; });
        if (item) item.onClick();
      });
    });
  }

  /* ==================== Tab 1: Analytics View ==================== */
  function renderMultiLineChartSvg(opts) {
    var points = opts.points;
    var series = opts.series;
    var visibleMap = opts.visibleMap;
    var width = 900;
    var height = opts.height || 226;
    var pad = { top: 16, right: 20, bottom: 28, left: 38 };
    var cw = width - pad.left - pad.right;
    var ch = height - pad.top - pad.bottom;

    var activeSeries = series.filter(function (s) { return visibleMap[s.key]; });
    var maxVal = 4;
    points.forEach(function (pt) {
      activeSeries.forEach(function (s) {
        if ((pt[s.key] || 0) > maxVal) maxVal = pt[s.key];
      });
    });
    maxVal = Math.ceil(maxVal * 1.15);

    var gridSteps = 4;
    var gridHtml = '';
    for (var g = 0; g <= gridSteps; g++) {
      var val = Math.round((maxVal / gridSteps) * g);
      var y = pad.top + ch - (g / gridSteps) * ch;
      gridHtml += '<line class="chart-grid-line" x1="' + pad.left + '" y1="' + y.toFixed(1) + '" x2="' + (width - pad.right) + '" y2="' + y.toFixed(1) + '" />'
        + '<text class="chart-axis-label" x="' + (pad.left - 8) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end">' + val + '</text>';
    }

    var n = points.length;
    var xFor = function (idx) {
      if (n <= 1) return pad.left + cw / 2;
      return pad.left + (idx / (n - 1)) * cw;
    };
    var yFor = function (v) {
      return pad.top + ch - (v / maxVal) * ch;
    };

    var labelStep = n > 20 ? 4 : n > 10 ? 2 : 1;
    var xLabelsHtml = '';
    points.forEach(function (pt, idx) {
      if ((n - 1 - idx) % labelStep === 0) {
        xLabelsHtml += '<text class="chart-axis-label" x="' + xFor(idx).toFixed(1) + '" y="' + (height - 6) + '" text-anchor="middle">' + shortDate(pt.date) + '</text>';
      }
    });

    var defsHtml = '<defs>';
    var pathsHtml = '';
    var dotsHtml = '';

    activeSeries.forEach(function (s) {
      var gradId = opts.idPrefix + '-grad-' + s.key;
      defsHtml += '<linearGradient id="' + gradId + '" x1="0" y1="0" x2="0" y2="1">'
        + '<stop offset="0%" stop-color="' + s.color + '" stop-opacity="0.22" />'
        + '<stop offset="100%" stop-color="' + s.color + '" stop-opacity="0.01" />'
        + '</linearGradient>';

      var pts = points.map(function (pt, idx) {
        return { x: xFor(idx), y: yFor(pt[s.key] || 0), v: pt[s.key] || 0 };
      });

      var d = pts.map(function (p, i) {
        return (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ',' + p.y.toFixed(1);
      }).join(' ');

      if (s.area && pts.length > 1) {
        var areaD = d + ' L' + pts[pts.length - 1].x.toFixed(1) + ',' + (pad.top + ch)
          + ' L' + pts[0].x.toFixed(1) + ',' + (pad.top + ch) + ' Z';
        pathsHtml += '<path d="' + areaD + '" fill="url(#' + gradId + ')" />';
      }

      pathsHtml += '<path d="' + d + '" fill="none" stroke="' + s.color + '" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />';

      pts.forEach(function (p, idx) {
        if (n <= 15 || idx === n - 1 || idx % 2 === 0) {
          dotsHtml += '<circle cx="' + p.x.toFixed(1) + '" cy="' + p.y.toFixed(1) + '" r="' + (idx === n - 1 ? 4 : 2.8) + '" fill="var(--surface)" stroke="' + s.color + '" stroke-width="2" />';
        }
      });
    });
    defsHtml += '</defs>';

    var bandW = n > 1 ? cw / (n - 1) : cw;
    var hoverBands = points.map(function (pt, idx) {
      var cx = xFor(idx);
      var bx = Math.max(pad.left, cx - bandW / 2);
      var bw = Math.min(width - pad.right - bx, (idx === 0 || idx === n - 1) ? bandW / 2 : bandW);
      return '<rect class="chart-hover-band" data-idx="' + idx + '" x="' + bx.toFixed(1) + '" y="' + pad.top + '" width="' + Math.max(8, bw).toFixed(1) + '" height="' + ch + '" />';
    }).join('');

    return '<svg class="chart-svg" viewBox="0 0 ' + width + ' ' + height + '" role="img" aria-label="' + escapeHtml(opts.ariaLabel) + '">'
      + defsHtml
      + gridHtml
      + xLabelsHtml
      + '<line class="chart-crosshair" id="' + opts.idPrefix + '-crosshair" x1="0" y1="' + pad.top + '" x2="0" y2="' + (pad.top + ch) + '" style="display:none" />'
      + pathsHtml
      + dotsHtml
      + hoverBands
      + '</svg>';
  }

  function bindChartHover(container, idPrefix, points, series, visibleMap) {
    if (!container) return;
    var svg = container.querySelector('svg');
    var crosshair = container.querySelector('#' + idPrefix + '-crosshair');
    if (!svg || !crosshair) return;
    var n = points.length;
    var padLeft = 38;
    var cw = 900 - 38 - 20;

    svg.querySelectorAll('.chart-hover-band').forEach(function (rect) {
      rect.addEventListener('mouseenter', function (e) {
        var idx = Number(rect.getAttribute('data-idx'));
        var pt = points[idx];
        if (!pt) return;
        var cx = n <= 1 ? padLeft + cw / 2 : padLeft + (idx / (n - 1)) * cw;
        crosshair.setAttribute('x1', cx.toFixed(1));
        crosshair.setAttribute('x2', cx.toFixed(1));
        crosshair.style.display = 'block';

        var rows = series
          .filter(function (s) { return visibleMap[s.key]; })
          .map(function (s) {
            return '<div class="chart-tooltip__row">'
              + '<span><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:' + s.color + ';margin-right:6px"></span>' + s.label + '</span>'
              + '<strong>' + (pt[s.key] || 0) + '</strong>'
              + '</div>';
          }).join('');
        showTooltip('<div class="chart-tooltip__title">' + pt.date + '</div>' + rows, e.clientX, e.clientY);
      });

      rect.addEventListener('mousemove', function (e) {
        if (!tooltipEl.hidden) {
          var idx = Number(rect.getAttribute('data-idx'));
          var pt = points[idx];
          if (pt) {
            var rows = series
              .filter(function (s) { return visibleMap[s.key]; })
              .map(function (s) {
                return '<div class="chart-tooltip__row">'
                  + '<span><span style="display:inline-block;width:7px;height:7px;border-radius:50%;background:' + s.color + ';margin-right:6px"></span>' + s.label + '</span>'
                  + '<strong>' + (pt[s.key] || 0) + '</strong>'
                  + '</div>';
              }).join('');
            showTooltip('<div class="chart-tooltip__title">' + pt.date + '</div>' + rows, e.clientX, e.clientY);
          }
        }
      });
    });

    svg.addEventListener('mouseleave', function () {
      crosshair.style.display = 'none';
      hideTooltip();
    });
  }

  function cohortLevelClass(val) {
    if (val == null) return 'lvl-0';
    if (val >= 72) return 'lvl-5';
    if (val >= 60) return 'lvl-4';
    if (val >= 48) return 'lvl-3';
    if (val >= 34) return 'lvl-2';
    return 'lvl-1';
  }

  function renderAnalyticsTab() {
    var panel = document.getElementById('panel-analytics');
    if (!panel) return;
    var users = state.users;
    var total = users.length;
    var days = state.analyticsDays;
    var trendPoints = DATA.dailyTrend30.slice(-days);

    var trendSeries = [
      { key: 'new_users', label: '新增注册', color: 'var(--chart-violet)', area: false },
      { key: 'active_users', label: '活跃学习', color: 'var(--chart-blue)', area: true },
      { key: 'checkins', label: '完成打卡', color: 'var(--chart-emerald)', area: false },
    ];

    // Activity & streak breakdown
    var activeTodayCount = users.filter(function (u) { return u.active_today; }).length;
    var active7dOnlyCount = users.filter(function (u) { return u.active_7d && !u.active_today; }).length;
    var dormantCount = users.filter(function (u) { return !u.active_7d; }).length;

    var streak0 = users.filter(function (u) { return (u.active_streak_days || 0) === 0; }).length;
    var streak1 = users.filter(function (u) { return (u.active_streak_days || 0) === 1; }).length;
    var streak2_6 = users.filter(function (u) { var s = u.active_streak_days || 0; return s >= 2 && s <= 6; }).length;
    var streak7_plus = users.filter(function (u) { return (u.active_streak_days || 0) >= 7; }).length;

    // Platform & version stats
    var regPlatCounts = { ios: 0, android: 0, web: 0, unknown: 0 };
    var studyPlatCounts = { ios: 0, android: 0, web: 0 };
    var verLatest = 0;
    var verOutNative = 0;
    var verOutOta = 0;
    var verPending = 0;

    users.forEach(function (u) {
      var rp = u.register_platform || 'unknown';
      regPlatCounts[rp] = (regPlatCounts[rp] || 0) + 1;
      (u.study_platforms || []).forEach(function (sp) {
        if (studyPlatCounts[sp] !== undefined) studyPlatCounts[sp] += 1;
      });
      if (matchesVersion(u, 'outdated_native')) verOutNative += 1;
      else if (matchesVersion(u, 'outdated_ota')) verOutOta += 1;
      else if (matchesVersion(u, 'pending_report')) verPending += 1;
      else if (matchesVersion(u, 'latest')) verLatest += 1;
    });

    // AI voice & quota
    var totalConvSecs = users.reduce(function (acc, u) { return acc + (u.conversation_seconds || 0); }, 0);
    var voiceUsers = users.filter(function (u) { return (u.conversation_seconds || 0) > 0; }).length;
    var avgVoiceSecs = voiceUsers > 0 ? Math.round(totalConvSecs / voiceUsers) : 0;

    var quotaBuckets = [
      { key: 'uninitialized', label: '未激活赠送', color: 'var(--chart-slate)', count: users.filter(function (u) { return matchesQuotaBucket(u, 'uninitialized'); }).length },
      { key: 'zero', label: '余额耗尽 (0分)', color: 'var(--chart-rose)', count: users.filter(function (u) { return matchesQuotaBucket(u, 'zero'); }).length },
      { key: 'low', label: '低余额 (<5分)', color: 'var(--chart-amber)', count: users.filter(function (u) { return matchesQuotaBucket(u, 'low'); }).length },
      { key: 'mid', label: '常规 (5-30分)', color: 'var(--chart-blue)', count: users.filter(function (u) { return matchesQuotaBucket(u, 'mid'); }).length },
      { key: 'high', label: '充裕 (>=30分)', color: 'var(--chart-emerald)', count: users.filter(function (u) { return matchesQuotaBucket(u, 'high'); }).length },
    ];

    // Difficulty & scenarios
    var surveyCompleted = users.filter(function (u) { return u.survey_completed; }).length;
    var surveySkipped = users.filter(function (u) { return u.survey_skipped; }).length;
    var surveyPending = total - surveyCompleted - surveySkipped;

    var diffCounts = {
      beginner: users.filter(function (u) { return u.difficulty_preference === 'beginner'; }).length,
      intermediate: users.filter(function (u) { return u.difficulty_preference === 'intermediate'; }).length,
      advanced: users.filter(function (u) { return u.difficulty_preference === 'advanced'; }).length,
    };
    var diffSum = Math.max(1, diffCounts.beginner + diffCounts.intermediate + diffCounts.advanced);

    var scenarioCounts = DATA.LEARNING_SCENARIOS.map(function (s) {
      var cnt = users.filter(function (u) { return (u.learning_scenarios || []).indexOf(s.id) !== -1; }).length;
      return { id: s.id, title: s.title, count: cnt };
    }).sort(function (a, b) { return b.count - a.count; });

    // Retention cohort averages
    var d1Vals = DATA.retentionCohorts.map(function (c) { return c.d1; }).filter(function (v) { return v != null; });
    var d3Vals = DATA.retentionCohorts.map(function (c) { return c.d3; }).filter(function (v) { return v != null; });
    var d7Vals = DATA.retentionCohorts.map(function (c) { return c.d7; }).filter(function (v) { return v != null; });
    var avg = function (arr) { return arr.length ? Math.round(arr.reduce(function (a, b) { return a + b; }, 0) / arr.length) : null; };
    var avgD1 = avg(d1Vals);
    var avgD3 = avg(d3Vals);
    var avgD7 = avg(d7Vals);

    // Donut SVG geometry
    var donutItems = [
      { key: 'beginner', label: '初级 A1–A2', count: diffCounts.beginner, color: 'var(--chart-emerald)' },
      { key: 'intermediate', label: '中级 B1–B2', count: diffCounts.intermediate, color: 'var(--chart-violet)' },
      { key: 'advanced', label: '高级 C1–C2', count: diffCounts.advanced, color: 'var(--chart-amber)' },
    ];
    var r = 46;
    var circ = 2 * Math.PI * r;
    var offsetAcc = 0;
    var donutArcs = donutItems.map(function (item) {
      var frac = item.count / diffSum;
      var len = frac * circ;
      var arc = '<circle class="donut-seg" data-diff="' + item.key + '" cx="64" cy="64" r="' + r + '" fill="none" stroke="' + item.color + '" stroke-width="18" '
        + 'stroke-dasharray="' + len.toFixed(2) + ' ' + (circ - len).toFixed(2) + '" '
        + 'stroke-dashoffset="' + (-offsetAcc).toFixed(2) + '" transform="rotate(-90 64 64)" style="cursor:pointer" />';
      offsetAcc += len;
      return arc;
    }).join('');

    panel.innerHTML = ''
      + '<div class="section-toolbar">'
      + '  <div class="section-toolbar__left">'
      + '    <span class="section-toolbar__title">用户运营分析</span>'
      + '    <span class="section-toolbar__meta">口径：上海时间自然日 · 点击数据条或维度可直接下钻到用户列表</span>'
      + '  </div>'
      + '  <div class="seg-control" role="tablist" aria-label="统计天数">'
      + [7, 14, 30].map(function (d) {
          return '<button type="button" class="seg-btn' + (days === d ? ' is-active' : '') + '" data-analytics-days="' + d + '">' + d + ' 天</button>';
        }).join('')
      + '  </div>'
      + '</div>'

      + '<div class="analytics-grid">'
      // 1. Full-width multi-series trend
      + '  <article class="panel-card col-12">'
      + '    <div class="panel-head">'
      + '      <div>'
      + '        <h2 class="panel-title">近 ' + days + ' 天核心增长与学习趋势</h2>'
      + '        <p class="panel-sub">支持图例开关切换，悬停可对比每日新增注册、活跃学习与完成打卡人数</p>'
      + '      </div>'
      + '      <div class="series-legend">'
      + trendSeries.map(function (s) {
          var on = state.trendSeriesVisible[s.key];
          return '<button type="button" class="legend-toggle' + (on ? ' is-on' : '') + '" data-trend-series="' + s.key + '">'
            + '<span class="legend-dot" style="background:' + s.color + '"></span>'
            + s.label
            + '</button>';
        }).join('')
      + '      </div>'
      + '    </div>'
      + '    <div class="chart-wrap" id="analytics-trend-chart">'
      + renderMultiLineChartSvg({
          idPrefix: 'atrend',
          points: trendPoints,
          series: trendSeries,
          visibleMap: state.trendSeriesVisible,
          height: 224,
          ariaLabel: '近 ' + days + ' 天新增注册、活跃学习与打卡趋势图',
        })
      + '    </div>'
      + '  </article>'

      // 2. Cohort retention heatmap (col-7)
      + '  <article class="panel-card col-7">'
      + '    <div class="panel-head">'
      + '      <div>'
      + '        <h2 class="panel-title">新客留存队列 (D1 / D3 / D7)</h2>'
      + '        <p class="panel-sub">按注册日统计后续自然日产生学习或打卡行为的留存占比</p>'
      + '      </div>'
      + '      <span class="badge badge--violet">D1 均值 ' + (avgD1 != null ? avgD1 + '%' : '待统计') + '</span>'
      + '    </div>'
      + '    <table class="cohort-table" aria-label="新注册用户留存矩阵">'
      + '      <thead><tr><th>注册批次</th><th>注册数</th><th>D1 次日</th><th>D3 三日</th><th>D7 七日</th></tr></thead>'
      + '      <tbody>'
      + DATA.retentionCohorts.map(function (c) {
          var renderCell = function (val, label) {
            if (val == null) return '<td><div class="cohort-cell lvl-0">待统计</div></td>';
            var cnt = Math.round((c.size * val) / 100);
            return '<td><div class="cohort-cell ' + cohortLevelClass(val) + '" data-cohort-tip="' + c.date + ' ' + label + '留存 ' + val + '% (' + cnt + '/' + c.size + ' 人)">' + val + '%</div></td>';
          };
          return '<tr>'
            + '<td class="mono">' + shortDate(c.date) + '</td>'
            + '<td class="cohort-size-col">' + c.size + ' 人</td>'
            + renderCell(c.d1, '次日')
            + renderCell(c.d3, '3 日')
            + renderCell(c.d7, '7 日')
            + '</tr>';
        }).join('')
      + '      <tr class="cohort-avg-row">'
      + '        <td>批次均值</td>'
      + '        <td class="cohort-size-col">' + DATA.retentionCohorts.reduce(function (a, b) { return a + b.size; }, 0) + ' 人</td>'
      + '        <td><div class="cohort-cell ' + cohortLevelClass(avgD1) + '">' + (avgD1 != null ? avgD1 + '%' : '待统计') + '</div></td>'
      + '        <td><div class="cohort-cell ' + cohortLevelClass(avgD3) + '">' + (avgD3 != null ? avgD3 + '%' : '待统计') + '</div></td>'
      + '        <td><div class="cohort-cell ' + cohortLevelClass(avgD7) + '">' + (avgD7 != null ? avgD7 + '%' : '待统计') + '</div></td>'
      + '      </tr>'
      + '      </tbody>'
      + '    </table>'
      + '  </article>'

      // 3. Activity & Streak Breakdown (col-5)
      + '  <article class="panel-card col-5">'
      + '    <div class="panel-head">'
      + '      <div>'
      + '        <h2 class="panel-title">活跃分层与连续学习分布</h2>'
      + '        <p class="panel-sub">识别活跃主力与待唤醒沉睡人群，点击任意行筛选用户</p>'
      + '      </div>'
      + '    </div>'
      + '    <div class="segmented-bar" aria-label="用户活跃分布比例">'
      + '      <div class="segmented-bar__seg" style="width:' + pct(activeTodayCount, total) + '%;background:var(--chart-emerald)" data-drill-activity="active_today" title="今日活跃 ' + activeTodayCount + ' 人"></div>'
      + '      <div class="segmented-bar__seg" style="width:' + pct(active7dOnlyCount, total) + '%;background:var(--chart-blue)" data-drill-activity="active_7d" title="近7日活跃 ' + (activeTodayCount + active7dOnlyCount) + ' 人"></div>'
      + '      <div class="segmented-bar__seg" style="width:' + pct(dormantCount, total) + '%;background:var(--chart-slate)" data-drill-activity="dormant" title="沉睡超过7日 ' + dormantCount + ' 人"></div>'
      + '    </div>'
      + '    <div class="tier-list">'
      + [
          { label: '今日活跃', count: activeTodayCount, color: 'var(--chart-emerald)', action: 'activity:active_today' },
          { label: '近 7 日活跃', count: activeTodayCount + active7dOnlyCount, color: 'var(--chart-blue)', action: 'activity:active_7d' },
          { label: '沉睡 (>7日)', count: dormantCount, color: 'var(--chart-slate)', action: 'activity:dormant' },
        ].map(function (row) {
          return '<button type="button" class="tier-row" data-tier-action="' + row.action + '">'
            + '<span class="tier-row__label"><span class="legend-dot" style="background:' + row.color + '"></span>' + row.label + '</span>'
            + '<div class="tier-row__track"><div class="tier-row__fill" style="width:' + pct(row.count, total) + '%;background:' + row.color + '"></div></div>'
            + '<span class="tier-row__val">' + row.count + ' 人 (' + pct(row.count, total) + '%)</span>'
            + '</button>';
        }).join('')
      + '    </div>'
      + '    <div style="border-top:1px solid var(--border);padding-top:10px">'
      + '      <div class="panel-sub" style="margin:0 0 8px">连续学习天数分层</div>'
      + '      <div class="tier-list">'
      + [
          { label: '连续 >= 7 天', count: streak7_plus, color: 'var(--chart-violet)', action: 'streak:7_plus' },
          { label: '连续 2-6 天', count: streak2_6, color: 'var(--chart-amber)', action: 'streak:2_6' },
          { label: '连续 1 天', count: streak1, color: 'var(--chart-blue)', action: 'streak:1' },
          { label: '暂无连续 (0天)', count: streak0, color: 'var(--chart-slate)', action: 'streak:0' },
        ].map(function (row) {
          return '<button type="button" class="tier-row" data-tier-action="' + row.action + '">'
            + '<span class="tier-row__label"><span class="legend-dot" style="background:' + row.color + '"></span>' + row.label + '</span>'
            + '<div class="tier-row__track"><div class="tier-row__fill" style="width:' + pct(row.count, total) + '%;background:' + row.color + '"></div></div>'
            + '<span class="tier-row__val">' + row.count + ' 人 (' + pct(row.count, total) + '%)</span>'
            + '</button>';
        }).join('')
      + '      </div>'
      + '    </div>'
      + '  </article>'

      // 4. Platform & Version Health (col-6)
      + '  <article class="panel-card col-6">'
      + '    <div class="panel-head">'
      + '      <div>'
      + '        <h2 class="panel-title">端来源与版本升级健康度</h2>'
      + '        <p class="panel-sub">目标版本：底座 ' + DATA.latestIosNative + ' · OTA v' + DATA.latestOtaVersion + '</p>'
      + '      </div>'
      + '      <button type="button" class="text-action" data-drill-platform="unknown">历史未知 ' + regPlatCounts.unknown + ' 人</button>'
      + '    </div>'
      + '    <div class="platform-matrix">'
      + [
          { key: 'ios', name: 'iOS', reg: regPlatCounts.ios, study: studyPlatCounts.ios, tone: 'badge--violet' },
          { key: 'android', name: 'Android', reg: regPlatCounts.android, study: studyPlatCounts.android, tone: 'badge--success' },
          { key: 'web', name: 'Web', reg: regPlatCounts.web, study: studyPlatCounts.web, tone: 'badge--info' },
        ].map(function (p) {
          return '<button type="button" class="platform-tile" data-drill-platform="' + p.key + '">'
            + '<div class="platform-tile__head"><span>' + p.name + '</span><span class="badge ' + p.tone + '">' + pct(p.reg, total) + '%</span></div>'
            + '<div class="platform-tile__nums"><span>注册 <strong>' + p.reg + '</strong></span><span>学习 ' + p.study + '</span></div>'
            + '</button>';
        }).join('')
      + '    </div>'
      + '    <div class="version-pills-grid">'
      + [
          { key: 'latest', label: '底座与热更新最新', count: verLatest, dot: 'var(--chart-emerald)' },
          { key: 'outdated_ota', label: 'OTA 待更新', count: verOutOta, dot: 'var(--chart-amber)' },
          { key: 'outdated_native', label: '客户端底座待更新', count: verOutNative, dot: 'var(--chart-rose)' },
          { key: 'pending_report', label: '版本待上报', count: verPending, dot: 'var(--chart-slate)' },
        ].map(function (v) {
          return '<button type="button" class="version-stat-btn" data-drill-version="' + v.key + '">'
            + '<span class="version-stat-btn__left"><span class="legend-dot" style="background:' + v.dot + '"></span>' + v.label + '</span>'
            + '<span class="version-stat-btn__val">' + v.count + ' 人</span>'
            + '</button>';
        }).join('')
      + '    </div>'
      + '  </article>'

      // 5. AI Voice & Quota Distribution (col-6)
      + '  <article class="panel-card col-6">'
      + '    <div class="panel-head">'
      + '      <div>'
      + '        <h2 class="panel-title">AI 语音对话使用与额度分布</h2>'
      + '        <p class="panel-sub">监控用户对话消耗深度与低余额预警，点击分档一键定位需要调额的用户</p>'
      + '      </div>'
      + '    </div>'
      + '    <div class="voice-callouts">'
      + '      <div class="voice-callout"><span>累计 AI 对话</span><strong>' + durationText(totalConvSecs) + '</strong></div>'
      + '      <div class="voice-callout"><span>已使用人数</span><strong>' + voiceUsers + ' 人 (' + pct(voiceUsers, total) + '%)</strong></div>'
      + '      <div class="voice-callout"><span>人均消耗时长</span><strong>' + durationText(avgVoiceSecs) + '</strong></div>'
      + '    </div>'
      + '    <div class="tier-list">'
      + quotaBuckets.map(function (b) {
          return '<button type="button" class="tier-row" data-drill-quota="' + b.key + '">'
            + '<span class="tier-row__label"><span class="legend-dot" style="background:' + b.color + '"></span>' + b.label + '</span>'
            + '<div class="tier-row__track"><div class="tier-row__fill" style="width:' + pct(b.count, total) + '%;background:' + b.color + '"></div></div>'
            + '<span class="tier-row__val">' + b.count + ' 人 (' + pct(b.count, total) + '%)</span>'
            + '</button>';
        }).join('')
      + '    </div>'
      + '  </article>'

      // 6. Difficulty & Learning Scenarios (col-12)
      + '  <article class="panel-card col-12">'
      + '    <div class="panel-head">'
      + '      <div>'
      + '        <h2 class="panel-title">学习难度与高频场景画像</h2>'
      + '        <p class="panel-sub">基于开屏引导问卷回收数据（已回收 ' + surveyCompleted + ' / ' + total + ' 人，完成率 ' + pct(surveyCompleted, total) + '%）</p>'
      + '      </div>'
      + '    </div>'
      + '    <div class="profile-split">'
      + '      <div>'
      + '        <div class="donut-box">'
      + '          <svg width="128" height="128" viewBox="0 0 128 128" role="img" aria-label="难度档位环形分布">'
      + '            <circle cx="64" cy="64" r="' + r + '" fill="none" stroke="var(--surface-subtle)" stroke-width="18" />'
      + donutArcs
      + '            <text x="64" y="61" text-anchor="middle" font-size="18" font-weight="700" fill="var(--text)">' + surveyCompleted + '</text>'
      + '            <text x="64" y="77" text-anchor="middle" font-size="11" fill="var(--text-muted)">已选人数</text>'
      + '          </svg>'
      + '          <div class="donut-legend">'
      + donutItems.map(function (d) {
          return '<button type="button" class="donut-legend-btn" data-drill-diff="' + d.key + '">'
            + '<span class="donut-legend-btn__name"><span class="legend-dot" style="background:' + d.color + '"></span>' + d.label + '</span>'
            + '<span class="num">' + d.count + ' 人 (' + pct(d.count, diffSum) + '%)</span>'
            + '</button>';
        }).join('')
      + '          </div>'
      + '        </div>'
      + '        <div class="survey-status-row">'
      + '          <button type="button" class="survey-pill-btn" data-drill-survey="completed">已完成问卷 ' + surveyCompleted + ' 人</button>'
      + '          <button type="button" class="survey-pill-btn" data-drill-survey="skipped">已跳过 ' + surveySkipped + ' 人</button>'
      + '          <button type="button" class="survey-pill-btn" data-drill-survey="pending">待填写 ' + surveyPending + ' 人</button>'
      + '        </div>'
      + '      </div>'
      + '      <div class="tier-list">'
      + '        <div class="panel-sub" style="margin:0 0 4px">高频学习场景偏好（多选统计）</div>'
      + scenarioCounts.map(function (sc) {
          var share = surveyCompleted > 0 ? pct(sc.count, surveyCompleted) : 0;
          return '<div class="tier-row" style="grid-template-columns:190px minmax(0,1fr) auto;cursor:default">'
            + '<span class="tier-row__label">' + escapeHtml(sc.title) + '</span>'
            + '<div class="tier-row__track"><div class="tier-row__fill" style="width:' + share + '%;background:var(--chart-violet)"></div></div>'
            + '<span class="tier-row__val">' + sc.count + ' 人 (' + share + '%)</span>'
            + '</div>';
        }).join('')
      + '      </div>'
      + '    </div>'
      + '  </article>'
      + '</div>';

    // Bind events in Analytics panel
    panel.querySelectorAll('[data-analytics-days]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.analyticsDays = Number(btn.getAttribute('data-analytics-days'));
        renderAnalyticsTab();
      });
    });

    panel.querySelectorAll('[data-trend-series]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-trend-series');
        var enabledCount = Object.keys(state.trendSeriesVisible).filter(function (k) { return state.trendSeriesVisible[k]; }).length;
        if (state.trendSeriesVisible[key] && enabledCount <= 1) {
          showToast('至少保留一条趋势指标');
          return;
        }
        state.trendSeriesVisible[key] = !state.trendSeriesVisible[key];
        renderAnalyticsTab();
      });
    });

    bindChartHover(panel.querySelector('#analytics-trend-chart'), 'atrend', trendPoints, trendSeries, state.trendSeriesVisible);

    panel.querySelectorAll('[data-cohort-tip]').forEach(function (el) {
      el.addEventListener('mouseenter', function (e) {
        showTooltip(escapeHtml(el.getAttribute('data-cohort-tip')), e.clientX, e.clientY);
      });
      el.addEventListener('mouseleave', hideTooltip);
    });

    panel.querySelectorAll('[data-drill-activity]').forEach(function (el) {
      el.addEventListener('click', function () {
        var act = el.getAttribute('data-drill-activity');
        drillDownToUsers({ activity: act }, '已从活跃分布下钻筛选');
      });
    });

    panel.querySelectorAll('[data-tier-action]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var parts = btn.getAttribute('data-tier-action').split(':');
        if (parts[0] === 'activity') drillDownToUsers({ activity: parts[1] }, '已按活跃状态筛选用户');
        if (parts[0] === 'streak') drillDownToUsers({ streakBucket: parts[1] }, '已按连续学习天数筛选用户');
      });
    });

    panel.querySelectorAll('[data-drill-platform]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var plat = btn.getAttribute('data-drill-platform');
        drillDownToUsers({ platform: plat }, '已筛选平台：' + (plat === 'unknown' ? '历史未知' : platformLabel(plat)));
      });
    });

    panel.querySelectorAll('[data-drill-version]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var v = btn.getAttribute('data-drill-version');
        drillDownToUsers({ version: v }, '已按客户端版本健康状态筛选');
      });
    });

    panel.querySelectorAll('[data-drill-quota]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var q = btn.getAttribute('data-drill-quota');
        drillDownToUsers({ quotaBucket: q }, '已按 AI 语音额度分档筛选');
      });
    });

    panel.querySelectorAll('[data-diff], [data-drill-diff]').forEach(function (el) {
      el.addEventListener('click', function () {
        var d = el.getAttribute('data-diff') || el.getAttribute('data-drill-diff');
        drillDownToUsers({ difficulty: d }, '已筛选难度：' + diffMeta(d).badgeText);
      });
    });

    panel.querySelectorAll('[data-drill-survey]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var sv = btn.getAttribute('data-drill-survey');
        drillDownToUsers({ survey: sv }, '已按问卷完成状态筛选');
      });
    });
  }

  /* ==================== Tab 2: Learning Funnel View ==================== */
  function renderFunnelCardHtml(title, subtitle, steps) {
    var firstCount = steps[0] ? steps[0].count : 0;
    // Find worst step conversion rate (excluding step 0)
    var worstIdx = -1;
    var worstRate = 101;
    steps.forEach(function (step, idx) {
      if (idx === 0) return;
      var prev = steps[idx - 1].count;
      var stepRate = prev > 0 ? (step.count / prev) * 100 : 100;
      if (stepRate < worstRate) {
        worstRate = stepRate;
        worstIdx = idx;
      }
    });

    return '<article class="panel-card">'
      + '  <div class="panel-head">'
      + '    <div><h2 class="panel-title">' + title + '</h2><p class="panel-sub">' + subtitle + '</p></div>'
      + '    <span class="badge badge--violet">整体转化 ' + pct(steps[steps.length - 1].count, firstCount) + '%</span>'
      + '  </div>'
      + '  <div class="funnel-steps">'
      + steps.map(function (step, idx) {
          var prevCount = idx > 0 ? steps[idx - 1].count : step.count;
          var totalPct = pct(step.count, firstCount);
          var stepPct = idx === 0 ? 100 : pct(step.count, prevCount);
          var barWidth = firstCount > 0 ? Math.max(step.count > 0 ? 6 : 0, Math.round((step.count / firstCount) * 100)) : 0;
          var isBottleneck = idx === worstIdx && worstRate < 95;
          var countOnDark = barWidth >= 24;
          return '<div class="funnel-step-row' + (isBottleneck ? ' is-bottleneck' : '') + '">'
            + '<div class="funnel-step-name">' + step.label + '</div>'
            + '<div class="funnel-step-track">'
            + '  <div class="funnel-step-fill" style="width:' + barWidth + '%"></div>'
            + '  <span class="funnel-step-count' + (countOnDark ? ' is-on-dark' : '') + '">' + step.count + '</span>'
            + '</div>'
            + '<div class="funnel-step-rates">总 <strong>' + totalPct + '%</strong>'
            + (idx > 0 ? ' · 步 ' + stepPct + '%' : '')
            + (isBottleneck ? '<span class="funnel-bottleneck-tag">最大流失</span>' : '')
            + '</div>'
            + '</div>';
        }).join('')
      + '  </div>'
      + '</article>';
  }

  function renderFunnelTab() {
    var panel = document.getElementById('panel-funnel');
    if (!panel) return;
    var days = state.funnelDays;
    var funnel = DATA.funnelByDays[days] || DATA.funnelByDays[7];

    var filteredDropoffs = funnel.dropoffs.filter(function (d) {
      return state.dropoffTypeFilter === 'all' || d.learn_type === state.dropoffTypeFilter;
    });

    var phaseMeta = [
      { key: 'exposure', label: '曝光（听与看）', buckets: ['1-3', '4-6', '7-10'] },
      { key: 'quiz', label: '测验', buckets: ['1-5', '6-10', '11-15', '16-20', '重试'] },
      { key: 'recall', label: '回忆', buckets: ['1-3', '4-6', '7-10'] },
    ];

    var maxDropoffUsers = Math.max(1, filteredDropoffs.reduce(function (m, d) { return Math.max(m, d.users); }, 0));
    var totalDropoffUsers = filteredDropoffs.reduce(function (acc, d) { return acc + d.users; }, 0);

    var dailySeries = [
      { key: 'home_viewed', label: '进入首页', color: 'var(--chart-slate)', area: false },
      { key: 'lesson_started', label: '开始学习', color: 'var(--chart-blue)', area: false },
      { key: 'lesson_completed', label: '完成学习', color: 'var(--chart-violet)', area: true },
      { key: 'checkins', label: '获得打卡', color: 'var(--chart-emerald)', area: false },
    ];

    panel.innerHTML = ''
      + '<div class="section-toolbar">'
      + '  <div class="section-toolbar__left">'
      + '    <span class="section-toolbar__title">学习漏斗与转化诊断</span>'
      + '    <span class="section-toolbar__meta">埋点自 ' + funnel.tracking_since + ' 起连续采集，自动标注单步最大流失环节</span>'
      + '  </div>'
      + '  <div class="seg-control" role="tablist" aria-label="漏斗统计周期">'
      + [7, 14, 30].map(function (d) {
          return '<button type="button" class="seg-btn' + (days === d ? ' is-active' : '') + '" data-funnel-days="' + d + '">' + d + ' 天</button>';
        }).join('')
      + '  </div>'
      + '</div>'

      + '<div class="funnel-grid">'
      + renderFunnelCardHtml('新注册用户漏斗', '最近 ' + days + ' 天新注册用户从注册到次日回访的全链路转化', funnel.cohort_steps)
      + renderFunnelCardHtml('活跃用户转化', '最近 ' + days + ' 天所有活跃用户从进首页到完课打卡的转化', funnel.activity_steps)
      + '</div>'

      + '<div class="analytics-grid">'
      // Dropoffs visualization
      + '  <article class="panel-card col-12">'
      + '    <div class="panel-head">'
      + '      <div>'
      + '        <h2 class="panel-title">学习中途流失集中点</h2>'
      + '        <p class="panel-sub">开始学习但未完成时，用户最后停留在哪个阶段与题号区间（合计 ' + totalDropoffUsers + ' 人次）</p>'
      + '      </div>'
      + '      <div class="seg-control" role="tablist" aria-label="流失课程类型">'
      + [
          { key: 'all', label: '全部课程' },
          { key: 'phrase', label: '短语课' },
          { key: 'word', label: '单词课' },
        ].map(function (opt) {
          return '<button type="button" class="seg-btn' + (state.dropoffTypeFilter === opt.key ? ' is-active' : '') + '" data-dropoff-type="' + opt.key + '">' + opt.label + '</button>';
        }).join('')
      + '      </div>'
      + '    </div>'
      + '    <div class="dropoff-phase-grid">'
      + phaseMeta.map(function (ph) {
          var phaseRows = ph.buckets.map(function (bucket) {
            var count = filteredDropoffs
              .filter(function (d) { return d.phase === ph.key && d.position === bucket; })
              .reduce(function (a, b) { return a + b.users; }, 0);
            return { position: bucket, users: count };
          });
          var phaseTotal = phaseRows.reduce(function (a, b) { return a + b.users; }, 0);
          return '<div class="dropoff-phase-box">'
            + '  <div class="dropoff-phase-box__head"><span>' + ph.label + '</span><span class="num">' + phaseTotal + ' 人</span></div>'
            + phaseRows.map(function (r) {
                var w = r.users > 0 ? Math.max(8, Math.round((r.users / maxDropoffUsers) * 100)) : 0;
                return '<div class="dropoff-bucket-row">'
                  + '<span class="mono">' + r.position + '</span>'
                  + '<div class="dropoff-bucket-track"><div class="dropoff-bucket-fill" style="width:' + w + '%"></div></div>'
                  + '<span class="num" style="text-align:right">' + r.users + ' 人</span>'
                  + '</div>';
              }).join('')
            + '</div>';
        }).join('')
      + '    </div>'
      + '  </article>'

      // Daily Funnel Trend
      + '  <article class="panel-card col-12">'
      + '    <div class="panel-head">'
      + '      <div>'
      + '        <h2 class="panel-title">每日漏斗趋势</h2>'
      + '        <p class="panel-sub">每日进首页、开课、完课与打卡的去重人数变化</p>'
      + '      </div>'
      + '      <div class="panel-actions">'
      + (state.funnelDailyMode === 'chart'
          ? '<div class="series-legend">'
            + dailySeries.map(function (s) {
                var on = state.funnelSeriesVisible[s.key];
                return '<button type="button" class="legend-toggle' + (on ? ' is-on' : '') + '" data-funnel-series="' + s.key + '">'
                  + '<span class="legend-dot" style="background:' + s.color + '"></span>' + s.label + '</button>';
              }).join('')
            + '</div>'
          : '')
      + '        <div class="seg-control">'
      + '          <button type="button" class="seg-btn' + (state.funnelDailyMode === 'chart' ? ' is-active' : '') + '" data-funnel-mode="chart">趋势图</button>'
      + '          <button type="button" class="seg-btn' + (state.funnelDailyMode === 'table' ? ' is-active' : '') + '" data-funnel-mode="table">每日明细表</button>'
      + '        </div>'
      + '      </div>'
      + '    </div>'
      + (state.funnelDailyMode === 'chart'
          ? '<div class="chart-wrap" id="funnel-daily-chart">'
            + renderMultiLineChartSvg({
                idPrefix: 'fdaily',
                points: funnel.daily,
                series: dailySeries,
                visibleMap: state.funnelSeriesVisible,
                height: 224,
                ariaLabel: '每日漏斗趋势多折线图',
              })
            + '</div>'
          : '<div class="table-scroll">'
            + '  <table class="users-table">'
            + '    <thead><tr><th>日期</th><th>进入首页</th><th>开始学习</th><th>完成学习</th><th>获得打卡</th><th>开课完课率</th></tr></thead>'
            + '    <tbody>'
            + funnel.daily.slice().reverse().map(function (pt) {
                return '<tr>'
                  + '<td class="mono">' + pt.date + '</td>'
                  + '<td class="num">' + pt.home_viewed + '</td>'
                  + '<td class="num">' + pt.lesson_started + '</td>'
                  + '<td class="num">' + pt.lesson_completed + '</td>'
                  + '<td class="num"><strong>' + pt.checkins + '</strong></td>'
                  + '<td class="num">' + pct(pt.lesson_completed, pt.lesson_started) + '%</td>'
                  + '</tr>';
              }).join('')
            + '    </tbody>'
            + '  </table>'
            + '</div>')
      + '  </article>'
      + '</div>';

    panel.querySelectorAll('[data-funnel-days]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.funnelDays = Number(btn.getAttribute('data-funnel-days'));
        renderFunnelTab();
      });
    });

    panel.querySelectorAll('[data-dropoff-type]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.dropoffTypeFilter = btn.getAttribute('data-dropoff-type');
        renderFunnelTab();
      });
    });

    panel.querySelectorAll('[data-funnel-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.funnelDailyMode = btn.getAttribute('data-funnel-mode');
        renderFunnelTab();
      });
    });

    panel.querySelectorAll('[data-funnel-series]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-funnel-series');
        var enabledCount = Object.keys(state.funnelSeriesVisible).filter(function (k) { return state.funnelSeriesVisible[k]; }).length;
        if (state.funnelSeriesVisible[key] && enabledCount <= 1) {
          showToast('至少保留一条漏斗趋势线');
          return;
        }
        state.funnelSeriesVisible[key] = !state.funnelSeriesVisible[key];
        renderFunnelTab();
      });
    });

    if (state.funnelDailyMode === 'chart') {
      bindChartHover(panel.querySelector('#funnel-daily-chart'), 'fdaily', funnel.daily, dailySeries, state.funnelSeriesVisible);
    }
  }

  /* ==================== Tab 3: Users List, Customizer, Sorting, Pagination ==================== */
  function renderCellContent(colId, u) {
    var cv = u.client_version || {};
    var dm = diffMeta(u.difficulty_preference);
    var studyList = u.study_platforms && u.study_platforms.length > 0
      ? u.study_platforms
      : (u.last_study_platform ? [u.last_study_platform] : []);

    switch (colId) {
      case 'user':
        return '<div class="cell-primary">'
          + '<span>' + escapeHtml(userIdentity(u)) + '</span>'
          + (u.is_new ? '<span class="badge badge--violet">新注册</span>' : '')
          + '</div>'
          + '<div class="cell-sub">'
          + escapeHtml(accountTypeLabel(u.account_type))
          + (u.nickname && userIdentity(u) !== u.nickname ? ' · ' + escapeHtml(u.nickname) : '')
          + '</div>';

      case 'streak_checkin':
        return '<div class="cell-primary">'
          + '<span>连续 ' + (u.active_streak_days || 0) + ' 天</span>'
          + (u.checked_in_today ? '<span class="badge badge--success">今日已打卡</span>' : '')
          + '</div>'
          + '<div class="cell-sub">累计学习 ' + u.total_study_days + ' 天 · 打卡 ' + u.checkin_days + ' 天</div>';

      case 'study_progress':
        return '<div class="cell-primary num">已学 ' + u.learned_items + ' 项 · ' + u.learn_sessions + ' 课</div>'
          + '<div class="cell-sub">测验 ' + u.quiz_answers + ' 题 · 成就 ' + u.achievements + '</div>';

      case 'ai_quota_voice':
        return '<div class="cell-primary mono">'
          + (u.quota_initialized === false ? '未激活赠送' : durationText(u.balance_seconds))
          + '</div>'
          + '<div class="cell-sub">已用 ' + durationText(u.conversation_seconds) + (u.conversation_sessions > 0 ? ' (' + u.conversation_sessions + ' 次)' : '') + '</div>';

      case 'platform_version': {
        var verBadge = '<span class="badge badge--neutral">待上报</span>';
        if (cv.native_latest === false) verBadge = '<span class="badge badge--danger">底座待更新</span>';
        else if (cv.ota_latest === false) verBadge = '<span class="badge badge--warning">OTA 待更新</span>';
        else if (cv.native_version) verBadge = '<span class="badge badge--success">OTA v' + escapeHtml(cv.ota_version || DATA.latestOtaVersion) + '</span>';
        else if (cv.web_version) verBadge = '<span class="badge ' + (cv.web_version === DATA.latestOtaVersion ? 'badge--success' : 'badge--warning') + '">Web v' + escapeHtml(cv.web_version) + '</span>';

        return '<div class="cell-primary">'
          + '<span class="badge badge--neutral">' + platformLabel(u.register_platform) + '</span>'
          + verBadge
          + '</div>'
          + '<div class="cell-sub">' + (cv.native_version ? '底座 ' + escapeHtml(cv.native_version) + ' (' + cv.native_build + ')' : (studyList.length ? '学习端：' + studyList.map(platformLabel).join('/') : '暂无端版本记录')) + '</div>';
      }

      case 'last_active':
        return '<div class="cell-primary mono">' + (u.last_study_date || '暂无') + '</div>'
          + '<div class="cell-sub">' + (u.last_learn_at ? fmtDateTime(u.last_learn_at) : '未开始学习') + '</div>';

      case 'created_at':
        return '<div class="cell-primary mono">' + fmtDateTime(u.created_at) + '</div>'
          + '<div class="cell-sub">' + (u.registered_today ? '今日注册' : '历史注册') + '</div>';

      case 'difficulty':
        return '<div class="cell-primary"><span class="badge badge--violet">' + dm.badgeText + '</span></div>';

      case 'survey_scenarios':
        return '<div class="cell-primary">' + (u.survey_completed ? '已完成问卷' : u.survey_skipped ? '已跳过问卷' : '待填写') + '</div>'
          + '<div class="cell-sub">' + (u.learning_scenarios && u.learning_scenarios.length ? u.learning_scenarios.map(scenarioTitle).slice(0, 2).join('、') : '未选场景') + '</div>';

      case 'register_platform':
        return '<span class="badge badge--neutral">' + platformLabel(u.register_platform) + '</span>';

      case 'study_platforms':
        return studyList.length > 0
          ? studyList.map(function (p) { return '<span class="badge badge--info" style="margin-right:4px">' + platformLabel(p) + '</span>'; }).join('')
          : '<span class="cell-sub">暂无记录</span>';

      case 'client_version_detail':
        return '<div class="cell-primary mono">' + (cv.native_version ? '底座 ' + cv.native_version + ' (' + cv.native_build + ')' : (cv.web_version ? 'Web v' + cv.web_version : '待上报')) + '</div>'
          + '<div class="cell-sub mono">' + (cv.ota_version ? 'OTA v' + cv.ota_version + (cv.ota_latest ? ' (最新)' : ' (旧版)') : '无 OTA 记录') + '</div>';

      case 'balance_only':
        return '<div class="cell-primary mono">' + (u.quota_initialized === false ? '未激活' : durationText(u.balance_seconds)) + '</div>';

      case 'conversation_detail':
        return '<div class="cell-primary mono">' + durationText(u.conversation_seconds) + '</div>'
          + '<div class="cell-sub">' + u.conversation_sessions + ' 次会话</div>';

      case 'reminder_status':
        if (!u.reminder_settings.reminder_enabled) {
          return '<span class="badge badge--neutral">已关闭通知</span>';
        }
        if (u.reminder_settings.permission_state === 'denied') {
          return '<span class="badge badge--danger">系统权限未开</span>';
        }
        return '<div class="cell-primary"><span class="badge badge--success">已开启</span></div>'
          + '<div class="cell-sub">最近推送 ' + (u.recent_notifications ? u.recent_notifications.length : 0) + ' 条</div>';

      case 'mastery_review':
        return '<div class="cell-primary num">平均掌握 ' + (u.avg_mastery == null ? '暂无' : u.avg_mastery) + '</div>'
          + '<div class="cell-sub">复习 ' + u.review_count + ' 次 · 成就 ' + u.achievements + '</div>';

      case 'actions':
        return '<div style="display:inline-flex;align-items:center;gap:4px">'
          + '<button type="button" class="text-action" data-row-quota="' + escapeHtml(u.user_id) + '">' + ico('sliders', 'ico--sm') + '调额</button>'
          + '<button type="button" class="text-action" data-row-detail="' + escapeHtml(u.user_id) + '">' + ico('eye', 'ico--sm') + '详情</button>'
          + '<button type="button" class="text-action is-danger" data-row-delete="' + escapeHtml(u.user_id) + '">' + ico('trash', 'ico--sm') + '删除</button>'
          + '</div>';

      default:
        return '-';
    }
  }

  function getActiveColumnDefs() {
    var map = {};
    DATA.COLUMN_DEFS.forEach(function (c) { map[c.id] = c; });
    var cols = [map.user];
    state.columnOrder.forEach(function (id) {
      if (state.visibleColumns.indexOf(id) !== -1 && map[id]) {
        cols.push(map[id]);
      }
    });
    cols.push(map.actions);
    return cols;
  }

  function buildPageNumbers(current, totalPages) {
    if (totalPages <= 7) {
      var arr = [];
      for (var i = 1; i <= totalPages; i++) arr.push(i);
      return arr;
    }
    var pages = [1];
    if (current > 3) pages.push('...');
    for (var p = Math.max(2, current - 1); p <= Math.min(totalPages - 1, current + 1); p++) {
      pages.push(p);
    }
    if (current < totalPages - 2) pages.push('...');
    pages.push(totalPages);
    return pages;
  }

  function renderUsersTab() {
    var panel = document.getElementById('panel-users');
    if (!panel) return;
    var f = state.filters;
    var sorted = getSortedUsers();
    var totalMatched = sorted.length;
    var totalPages = Math.max(1, Math.ceil(totalMatched / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;
    var startIdx = (state.page - 1) * state.pageSize;
    var pageItems = sorted.slice(startIdx, startIdx + state.pageSize);
    var activeCols = getActiveColumnDefs();
    var activeTags = buildActiveFilterTags();

    var moreFilterCount = [
      f.hasConversation !== 'all',
      f.quotaBucket !== 'all',
      f.reminder !== 'all',
      f.survey !== 'all',
      f.streakBucket !== 'all',
      f.onlyNew,
    ].filter(Boolean).length;

    var colMap = {};
    DATA.COLUMN_DEFS.forEach(function (c) { colMap[c.id] = c; });

    // Preserve search input focus if currently typing
    var hadSearchFocus = document.activeElement && document.activeElement.id === 'users-search-input';
    var caretPos = hadSearchFocus ? document.activeElement.selectionStart : null;

    panel.innerHTML = ''
      + '<div class="users-panel">'
      + '  <div class="users-toolbar">'
      + '    <div class="users-toolbar__filters">'
      + '      <div class="search-box">'
      + '        <span class="ico-search">' + ico('search', 'ico--sm') + '</span>'
      + '        <input id="users-search-input" type="text" value="' + escapeHtml(f.q) + '" placeholder="搜索手机号、邮箱、昵称、版本号" aria-label="搜索用户" />'
      + (f.q ? '<button type="button" class="search-clear-btn" id="users-search-clear" aria-label="清空搜索">' + ico('x', 'ico--xs') + '</button>' : '')
      + '      </div>'

      + '      <select class="filter-select' + (f.activity !== 'all' ? ' is-filtered' : '') + '" id="filter-activity" aria-label="活跃状态筛选">'
      + '        <option value="all"' + (f.activity === 'all' ? ' selected' : '') + '>活跃状态：全部</option>'
      + '        <option value="registered_today"' + (f.activity === 'registered_today' ? ' selected' : '') + '>今日注册</option>'
      + '        <option value="checked_in_today"' + (f.activity === 'checked_in_today' ? ' selected' : '') + '>今日已打卡</option>'
      + '        <option value="active_today"' + (f.activity === 'active_today' ? ' selected' : '') + '>今日活跃</option>'
      + '        <option value="active_7d"' + (f.activity === 'active_7d' ? ' selected' : '') + '>近 7 日活跃</option>'
      + '        <option value="dormant"' + (f.activity === 'dormant' ? ' selected' : '') + '>沉睡 (>7日)</option>'
      + '      </select>'

      + '      <select class="filter-select' + (f.platform !== 'all' ? ' is-filtered' : '') + '" id="filter-platform" aria-label="端来源筛选">'
      + '        <option value="all"' + (f.platform === 'all' ? ' selected' : '') + '>端来源：全部</option>'
      + '        <option value="ios"' + (f.platform === 'ios' ? ' selected' : '') + '>iOS</option>'
      + '        <option value="android"' + (f.platform === 'android' ? ' selected' : '') + '>Android</option>'
      + '        <option value="web"' + (f.platform === 'web' ? ' selected' : '') + '>Web</option>'
      + '        <option value="unknown"' + (f.platform === 'unknown' ? ' selected' : '') + '>历史未知</option>'
      + '      </select>'

      + '      <select class="filter-select' + (f.difficulty !== 'all' ? ' is-filtered' : '') + '" id="filter-difficulty" aria-label="难度档位筛选">'
      + '        <option value="all"' + (f.difficulty === 'all' ? ' selected' : '') + '>难度：全部</option>'
      + '        <option value="beginner"' + (f.difficulty === 'beginner' ? ' selected' : '') + '>初级 A1–A2</option>'
      + '        <option value="intermediate"' + (f.difficulty === 'intermediate' ? ' selected' : '') + '>中级 B1–B2</option>'
      + '        <option value="advanced"' + (f.difficulty === 'advanced' ? ' selected' : '') + '>高级 C1–C2</option>'
      + '        <option value="unset"' + (f.difficulty === 'unset' ? ' selected' : '') + '>未设置</option>'
      + '      </select>'

      + '      <select class="filter-select' + (f.version !== 'all' ? ' is-filtered' : '') + '" id="filter-version" aria-label="版本状态筛选">'
      + '        <option value="all"' + (f.version === 'all' ? ' selected' : '') + '>版本：全部</option>'
      + '        <option value="latest"' + (f.version === 'latest' ? ' selected' : '') + '>已是最新</option>'
      + '        <option value="outdated_ota"' + (f.version === 'outdated_ota' ? ' selected' : '') + '>OTA 待更新</option>'
      + '        <option value="outdated_native"' + (f.version === 'outdated_native' ? ' selected' : '') + '>底座待更新</option>'
      + '        <option value="pending_report"' + (f.version === 'pending_report' ? ' selected' : '') + '>待上报</option>'
      + '      </select>'

      + '      <div class="popover-anchor">'
      + '        <button type="button" class="filter-trigger-btn' + (moreFilterCount > 0 || state.openPopover === 'more-filters' ? ' is-active' : '') + '" id="more-filters-btn">'
      + ico('sliders', 'ico--sm')
      + '          <span>更多筛选</span>'
      + (moreFilterCount > 0 ? '<span class="trigger-count-badge">' + moreFilterCount + '</span>' : '')
      + '        </button>'
      + (state.openPopover === 'more-filters' ? renderMoreFiltersPopover(f) : '')
      + '      </div>'
      + '    </div>'

      + '    <div class="popover-anchor">'
      + '      <button type="button" class="filter-trigger-btn' + (state.openPopover === 'col-customizer' ? ' is-active' : '') + '" id="col-customizer-btn">'
      + ico('columns', 'ico--sm')
      + '        <span>自定义列 (' + (state.visibleColumns.length + 1) + '/' + (DATA.COLUMN_DEFS.length - 1) + ')</span>'
      + '      </button>'
      + (state.openPopover === 'col-customizer' ? renderColCustomizerPopover(colMap) : '')
      + '    </div>'
      + '  </div>'

      + (activeTags.length > 0
          ? '<div class="active-filters-bar">'
            + '  <div class="active-filter-chips">'
            + activeTags.map(function (tag) {
                return '<span class="active-filter-chip">'
                  + '<span>' + tag.label + '：</span><strong>' + escapeHtml(tag.value) + '</strong>'
                  + '<button type="button" data-clear-filter="' + tag.key + '" aria-label="移除 ' + tag.label + ' 筛选">' + ico('x', 'ico--xs') + '</button>'
                  + '</span>';
              }).join('')
            + '    <button type="button" class="text-action" id="clear-all-filters-btn">' + ico('rotate', 'ico--xs') + '清空全部筛选</button>'
            + '  </div>'
            + '  <span class="pagination-info">匹配 ' + totalMatched + ' / ' + state.users.length + ' 位</span>'
            + '</div>'
          : '')

      + (pageItems.length === 0
          ? '<div class="table-empty">'
            + '  <p>没有符合当前组合条件的用户</p>'
            + '  <button type="button" class="btn btn-outline btn-sm" id="empty-reset-btn">清空全部筛选</button>'
            + '</div>'
          : '<div class="table-scroll">'
            + '  <table class="users-table" aria-label="用户明细列表">'
            + '    <thead><tr>'
            + activeCols.map(function (col) {
                var cls = col.pinned === 'left' ? 'is-sticky-left' : col.pinned === 'right' ? 'is-sticky-right' : '';
                if (!col.sortable) {
                  return '<th class="' + cls + '">' + col.label + '</th>';
                }
                var isSorted = state.sort.key === col.sortKey && state.sort.dir;
                var sortIco = isSorted ? (state.sort.dir === 'asc' ? 'sort-asc' : 'sort-desc') : 'sort';
                return '<th class="' + cls + '">'
                  + '<button type="button" class="sort-th-btn' + (isSorted ? ' is-sorted' : '') + '" data-sort-key="' + col.sortKey + '">'
                  + '<span>' + col.label + '</span>'
                  + ico(sortIco, 'ico--sm')
                  + '</button>'
                  + '</th>';
              }).join('')
            + '    </tr></thead>'
            + '    <tbody>'
            + pageItems.map(function (u) {
                return '<tr data-user-row="' + escapeHtml(u.user_id) + '" class="' + (u.is_new ? 'is-new-row' : '') + '">'
                  + activeCols.map(function (col) {
                      var cls = col.pinned === 'left' ? 'is-sticky-left' : col.pinned === 'right' ? 'is-sticky-right' : '';
                      return '<td class="' + cls + '">' + renderCellContent(col.id, u) + '</td>';
                    }).join('')
                  + '</tr>';
              }).join('')
            + '    </tbody>'
            + '  </table>'
            + '</div>')

      + '<div class="table-footer">'
      + '  <span class="pagination-info">'
      + (totalMatched > 0
          ? '第 ' + (startIdx + 1) + '-' + Math.min(startIdx + state.pageSize, totalMatched) + ' 条，共 ' + totalMatched + ' 位用户'
          : '共 0 条记录')
      + '  </span>'
      + '  <div class="pagination-controls">'
      + '    <select class="page-size-select" id="page-size-select" aria-label="每页显示条数">'
      + [20, 50, 100].map(function (sz) {
          return '<option value="' + sz + '"' + (state.pageSize === sz ? ' selected' : '') + '>' + sz + ' 条/页</option>';
        }).join('')
      + '    </select>'
      + '    <div class="page-btns">'
      + '      <button type="button" class="page-btn" id="page-prev-btn"' + (state.page <= 1 ? ' disabled' : '') + ' aria-label="上一页">' + ico('chevron-left', 'ico--sm') + '</button>'
      + buildPageNumbers(state.page, totalPages).map(function (p) {
          if (p === '...') return '<span class="pagination-info" style="padding:0 4px">...</span>';
          return '<button type="button" class="page-btn' + (p === state.page ? ' is-active' : '') + '" data-page="' + p + '">' + p + '</button>';
        }).join('')
      + '      <button type="button" class="page-btn" id="page-next-btn"' + (state.page >= totalPages ? ' disabled' : '') + ' aria-label="下一页">' + ico('chevron-right', 'ico--sm') + '</button>'
      + '    </div>'
      + '  </div>'
      + '</div>'
      + '</div>';

    bindUsersTabEvents(panel);

    if (hadSearchFocus) {
      var input = panel.querySelector('#users-search-input');
      if (input) {
        input.focus();
        if (caretPos != null) input.setSelectionRange(caretPos, caretPos);
      }
    }
  }

  function renderMoreFiltersPopover(f) {
    return '<div class="popover-card popover-card--left" id="more-filters-popover">'
      + '  <div class="popover-head"><strong>高级组合筛选</strong><button type="button" class="icon-btn icon-btn--sm" data-close-popover>' + ico('x', 'ico--xs') + '</button></div>'
      + '  <div class="popover-field"><label>AI 语音对话</label>'
      + '    <select class="filter-select" id="mf-conv">'
      + '      <option value="all"' + (f.hasConversation === 'all' ? ' selected' : '') + '>全部</option>'
      + '      <option value="yes"' + (f.hasConversation === 'yes' ? ' selected' : '') + '>已使用 AI 对话</option>'
      + '      <option value="no"' + (f.hasConversation === 'no' ? ' selected' : '') + '>未使用 AI 对话</option>'
      + '    </select></div>'
      + '  <div class="popover-field"><label>AI 额度档位</label>'
      + '    <select class="filter-select" id="mf-quota">'
      + '      <option value="all"' + (f.quotaBucket === 'all' ? ' selected' : '') + '>全部</option>'
      + '      <option value="uninitialized"' + (f.quotaBucket === 'uninitialized' ? ' selected' : '') + '>未激活新手赠送</option>'
      + '      <option value="zero"' + (f.quotaBucket === 'zero' ? ' selected' : '') + '>余额耗尽 (0 分钟)</option>'
      + '      <option value="low"' + (f.quotaBucket === 'low' ? ' selected' : '') + '>低余额 (&lt; 5 分钟)</option>'
      + '      <option value="mid"' + (f.quotaBucket === 'mid' ? ' selected' : '') + '>常规 (5-30 分钟)</option>'
      + '      <option value="high"' + (f.quotaBucket === 'high' ? ' selected' : '') + '>充裕 (&gt;= 30 分钟)</option>'
      + '    </select></div>'
      + '  <div class="popover-field"><label>连续学习天数</label>'
      + '    <select class="filter-select" id="mf-streak">'
      + '      <option value="all"' + (f.streakBucket === 'all' ? ' selected' : '') + '>全部</option>'
      + '      <option value="2_plus"' + (f.streakBucket === '2_plus' ? ' selected' : '') + '>连续 &gt;= 2 天</option>'
      + '      <option value="7_plus"' + (f.streakBucket === '7_plus' ? ' selected' : '') + '>连续 &gt;= 7 天</option>'
      + '      <option value="2_6"' + (f.streakBucket === '2_6' ? ' selected' : '') + '>连续 2-6 天</option>'
      + '      <option value="1"' + (f.streakBucket === '1' ? ' selected' : '') + '>连续 1 天</option>'
      + '      <option value="0"' + (f.streakBucket === '0' ? ' selected' : '') + '>0 天</option>'
      + '    </select></div>'
      + '  <div class="popover-field"><label>学习通知状态</label>'
      + '    <select class="filter-select" id="mf-reminder">'
      + '      <option value="all"' + (f.reminder === 'all' ? ' selected' : '') + '>全部</option>'
      + '      <option value="on"' + (f.reminder === 'on' ? ' selected' : '') + '>已开启通知</option>'
      + '      <option value="off"' + (f.reminder === 'off' ? ' selected' : '') + '>已关闭通知</option>'
      + '      <option value="denied"' + (f.reminder === 'denied' ? ' selected' : '') + '>系统权限未开</option>'
      + '    </select></div>'
      + '  <div class="popover-field"><label>开屏问卷状态</label>'
      + '    <select class="filter-select" id="mf-survey">'
      + '      <option value="all"' + (f.survey === 'all' ? ' selected' : '') + '>全部</option>'
      + '      <option value="completed"' + (f.survey === 'completed' ? ' selected' : '') + '>已完成问卷</option>'
      + '      <option value="skipped"' + (f.survey === 'skipped' ? ' selected' : '') + '>已跳过问卷</option>'
      + '      <option value="pending"' + (f.survey === 'pending' ? ' selected' : '') + '>待填写问卷</option>'
      + '    </select></div>'
      + '</div>';
  }

  function renderColCustomizerPopover(colMap) {
    return '<div class="popover-card popover-card--cols" id="col-customizer-popover">'
      + '  <div class="popover-head">'
      + '    <strong>自定义展示列（支持拖拽调序）</strong>'
      + '    <button type="button" class="text-action" id="col-reset-btn">' + ico('rotate', 'ico--xs') + '恢复默认</button>'
      + '  </div>'
      + '  <div>'
      + '    <div class="panel-sub" style="margin:0 0 6px">快捷视图预设</div>'
      + '    <div class="preset-chips">'
      + DATA.COLUMN_PRESETS.map(function (p) {
          return '<button type="button" class="preset-chip' + (state.activePreset === p.id ? ' is-active' : '') + '" data-col-preset="' + p.id + '">' + p.label + '</button>';
        }).join('')
      + '    </div>'
      + '  </div>'
      + '  <div class="col-list" id="col-customizer-list">'
      + '    <div class="col-item is-pinned">'
      + '      <label class="col-item__check"><input type="checkbox" checked disabled /><span>用户</span></label>'
      + '      <span class="col-item__group">固定左列</span>'
      + '    </div>'
      + state.columnOrder.map(function (id, idx) {
          var col = colMap[id];
          if (!col) return '';
          var checked = state.visibleColumns.indexOf(id) !== -1;
          return '<div class="col-item" draggable="true" data-col-row="' + id + '">'
            + '<span class="col-drag-handle" title="拖拽调序">' + ico('grip', 'ico--sm') + '</span>'
            + '<label class="col-item__check"><input type="checkbox" data-col-toggle="' + id + '"' + (checked ? ' checked' : '') + ' /><span>' + col.label + '</span><span class="col-item__group">' + col.group + '</span></label>'
            + '<div class="col-move-btns">'
            + '  <button type="button" class="col-move-btn" data-col-move="up:' + id + '"' + (idx === 0 ? ' disabled' : '') + ' aria-label="上移">' + ico('chevron-up', 'ico--xs') + '</button>'
            + '  <button type="button" class="col-move-btn" data-col-move="down:' + id + '"' + (idx === state.columnOrder.length - 1 ? ' disabled' : '') + ' aria-label="下移">' + ico('chevron-down', 'ico--xs') + '</button>'
            + '</div>'
            + '</div>';
        }).join('')
      + '    <div class="col-item is-pinned">'
      + '      <label class="col-item__check"><input type="checkbox" checked disabled /><span>操作</span></label>'
      + '      <span class="col-item__group">固定右列</span>'
      + '    </div>'
      + '  </div>'
      + '</div>';
  }

  function bindUsersTabEvents(panel) {
    var searchInput = panel.querySelector('#users-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', function () {
        state.filters.q = searchInput.value;
        state.page = 1;
        renderUsersTab();
      });
    }

    var clearSearchBtn = panel.querySelector('#users-search-clear');
    if (clearSearchBtn) {
      clearSearchBtn.addEventListener('click', function () {
        state.filters.q = '';
        state.page = 1;
        renderUsersTab();
      });
    }

    var bindSelect = function (selId, filterKey) {
      var el = panel.querySelector(selId);
      if (!el) return;
      el.addEventListener('change', function () {
        state.filters[filterKey] = el.value;
        state.page = 1;
        renderAll();
      });
    };
    bindSelect('#filter-activity', 'activity');
    bindSelect('#filter-platform', 'platform');
    bindSelect('#filter-difficulty', 'difficulty');
    bindSelect('#filter-version', 'version');
    bindSelect('#mf-conv', 'hasConversation');
    bindSelect('#mf-quota', 'quotaBucket');
    bindSelect('#mf-streak', 'streakBucket');
    bindSelect('#mf-reminder', 'reminder');
    bindSelect('#mf-survey', 'survey');

    var moreBtn = panel.querySelector('#more-filters-btn');
    if (moreBtn) {
      moreBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        state.openPopover = state.openPopover === 'more-filters' ? null : 'more-filters';
        renderUsersTab();
      });
    }

    var colBtn = panel.querySelector('#col-customizer-btn');
    if (colBtn) {
      colBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        state.openPopover = state.openPopover === 'col-customizer' ? null : 'col-customizer';
        renderUsersTab();
      });
    }

    panel.querySelectorAll('.popover-card').forEach(function (card) {
      card.addEventListener('click', function (e) { e.stopPropagation(); });
    });

    panel.querySelectorAll('[data-close-popover]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.openPopover = null;
        renderUsersTab();
      });
    });

    // Clear individual filter chips
    panel.querySelectorAll('[data-clear-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-clear-filter');
        if (key === 'q') state.filters.q = '';
        else if (key === 'onlyNew') state.filters.onlyNew = false;
        else state.filters[key] = 'all';
        state.page = 1;
        renderAll();
      });
    });

    var clearAllBtn = panel.querySelector('#clear-all-filters-btn') || panel.querySelector('#empty-reset-btn');
    if (clearAllBtn) {
      clearAllBtn.addEventListener('click', function () {
        resetAllFilters();
        renderAll();
      });
    }

    // Column presets, toggles, moves, drag-and-drop
    panel.querySelectorAll('[data-col-preset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var pid = btn.getAttribute('data-col-preset');
        var preset = DATA.COLUMN_PRESETS.find(function (p) { return p.id === pid; });
        if (!preset) return;
        state.visibleColumns = preset.columns.slice();
        var rest = DEFAULT_MIDDLE_ORDER.filter(function (id) { return preset.columns.indexOf(id) === -1; });
        state.columnOrder = preset.columns.concat(rest);
        state.activePreset = pid;
        saveColPrefs();
        renderUsersTab();
        showToast('已切换列预设：' + preset.label);
      });
    });

    var resetColsBtn = panel.querySelector('#col-reset-btn');
    if (resetColsBtn) {
      resetColsBtn.addEventListener('click', function () {
        state.columnOrder = DEFAULT_MIDDLE_ORDER.slice();
        state.visibleColumns = DEFAULT_VISIBLE_MIDDLE.slice();
        state.activePreset = 'default';
        saveColPrefs();
        renderUsersTab();
        showToast('已恢复默认列配置');
      });
    }

    panel.querySelectorAll('[data-col-toggle]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var id = cb.getAttribute('data-col-toggle');
        if (cb.checked) {
          if (state.visibleColumns.indexOf(id) === -1) state.visibleColumns.push(id);
        } else {
          if (state.visibleColumns.length <= 1) {
            cb.checked = true;
            showToast('除用户列外，至少保留 1 个数据列');
            return;
          }
          state.visibleColumns = state.visibleColumns.filter(function (x) { return x !== id; });
        }
        state.activePreset = 'custom';
        saveColPrefs();
        renderUsersTab();
      });
    });

    panel.querySelectorAll('[data-col-move]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var parts = btn.getAttribute('data-col-move').split(':');
        var dir = parts[0];
        var id = parts[1];
        var idx = state.columnOrder.indexOf(id);
        if (idx === -1) return;
        var swapIdx = dir === 'up' ? idx - 1 : idx + 1;
        if (swapIdx < 0 || swapIdx >= state.columnOrder.length) return;
        var tmp = state.columnOrder[swapIdx];
        state.columnOrder[swapIdx] = state.columnOrder[idx];
        state.columnOrder[idx] = tmp;
        state.activePreset = 'custom';
        saveColPrefs();
        renderUsersTab();
      });
    });

    panel.querySelectorAll('[data-col-row]').forEach(function (rowEl) {
      rowEl.addEventListener('dragstart', function (e) {
        state.dragColId = rowEl.getAttribute('data-col-row');
        rowEl.classList.add('is-dragging');
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
      });
      rowEl.addEventListener('dragend', function () {
        state.dragColId = null;
        rowEl.classList.remove('is-dragging');
        panel.querySelectorAll('.is-drag-over').forEach(function (x) { x.classList.remove('is-drag-over'); });
      });
      rowEl.addEventListener('dragover', function (e) {
        e.preventDefault();
        if (state.dragColId && state.dragColId !== rowEl.getAttribute('data-col-row')) {
          rowEl.classList.add('is-drag-over');
        }
      });
      rowEl.addEventListener('dragleave', function () {
        rowEl.classList.remove('is-drag-over');
      });
      rowEl.addEventListener('drop', function (e) {
        e.preventDefault();
        rowEl.classList.remove('is-drag-over');
        var targetId = rowEl.getAttribute('data-col-row');
        if (!state.dragColId || state.dragColId === targetId) return;
        var order = state.columnOrder.filter(function (id) { return id !== state.dragColId; });
        var targetIdx = order.indexOf(targetId);
        if (targetIdx === -1) return;
        order.splice(targetIdx, 0, state.dragColId);
        state.columnOrder = order;
        state.activePreset = 'custom';
        saveColPrefs();
        renderUsersTab();
      });
    });

    // Sorting
    panel.querySelectorAll('[data-sort-key]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-sort-key');
        if (state.sort.key !== key) {
          state.sort = { key: key, dir: 'desc' };
        } else if (state.sort.dir === 'desc') {
          state.sort = { key: key, dir: 'asc' };
        } else {
          state.sort = { key: null, dir: null };
        }
        state.page = 1;
        renderUsersTab();
      });
    });

    // Row actions & drawer trigger
    panel.querySelectorAll('[data-user-row]').forEach(function (tr) {
      tr.addEventListener('click', function (e) {
        if (e.target.closest('button')) return;
        openUserDrawer(tr.getAttribute('data-user-row'));
      });
    });

    panel.querySelectorAll('[data-row-detail]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        openUserDrawer(btn.getAttribute('data-row-detail'));
      });
    });

    panel.querySelectorAll('[data-row-quota]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        openQuotaModal(btn.getAttribute('data-row-quota'));
      });
    });

    panel.querySelectorAll('[data-row-delete]').forEach(function (btn) {
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        openDeleteModal(btn.getAttribute('data-row-delete'));
      });
    });

    // Pagination
    var sizeSel = panel.querySelector('#page-size-select');
    if (sizeSel) {
      sizeSel.addEventListener('change', function () {
        state.pageSize = Number(sizeSel.value);
        state.page = 1;
        renderUsersTab();
      });
    }
    var prevBtn = panel.querySelector('#page-prev-btn');
    if (prevBtn) prevBtn.addEventListener('click', function () { if (state.page > 1) { state.page -= 1; renderUsersTab(); } });
    var nextBtn = panel.querySelector('#page-next-btn');
    if (nextBtn) nextBtn.addEventListener('click', function () { state.page += 1; renderUsersTab(); });
    panel.querySelectorAll('[data-page]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.page = Number(btn.getAttribute('data-page'));
        renderUsersTab();
      });
    });
  }

  /* ==================== Slide-Over User Drawer ==================== */
  function openUserDrawer(userId) {
    state.drawerUserId = userId;
    state.drawerTab = 'overview';
    renderDrawer();
  }

  function closeUserDrawer() {
    state.drawerUserId = null;
    renderDrawer();
  }

  function formatJourneyStopText(stop) {
    if (!stop) return '';
    var lt = stop.learn_type === 'phrase' ? '短语课' : stop.learn_type === 'word' ? '单词课' : '课程';
    var ph = stop.phase === 'exposure' ? '曝光（听与看）' : stop.phase === 'quiz' ? '测验' : stop.phase === 'recall' ? '回忆' : '阶段';
    var pos = stop.item_index != null && stop.item_total ? ' ' + (stop.item_index + 1) + '/' + stop.item_total : '';
    return '最近未完成停在：' + shortDate(stop.business_date) + ' ' + lt + ' · ' + ph + pos;
  }

  function formatTimelineItem(item) {
    var f = item.fields || {};
    var eventNames = {
      onboarding_viewed: '进入引导',
      onboarding_completed: '完成引导',
      home_viewed: '进入首页',
      lesson_started: '开始学习',
      phase_entered: '进入阶段',
      lesson_backgrounded: '切到后台',
      lesson_exited: '退出学习',
      lesson_completed: '完成学习',
      learn_session: '完成短语课并入库',
      check_in: '获得每日打卡',
    };
    if (item.kind === 'exception') {
      return {
        title: '异常：' + (f.reason || item.event),
        detail: item.event + (f.stage ? ' · ' + f.stage : ''),
      };
    }
    if (item.kind === 'checkin') {
      return {
        title: '完成每日打卡',
        detail: '本周第 ' + (f.streak_day || 1) + ' 天 · 奖励 +' + Math.round((f.reward_seconds || 180) / 60) + ' 分钟',
      };
    }
    if (item.kind === 'session') {
      return {
        title: '正式完课入库',
        detail: (f.total_items || 10) + ' 项 · 用时 ' + durationText(f.duration_seconds || 0),
      };
    }
    var parts = [];
    if (f.learn_type) parts.push(f.learn_type === 'phrase' ? '短语课' : '单词课');
    if (f.phase) parts.push(f.phase === 'exposure' ? '曝光' : f.phase === 'quiz' ? '测验' : '回忆');
    if (f.item_index != null && f.item_total) parts.push((f.item_index + 1) + '/' + f.item_total);
    if (f.duration_sec) parts.push(f.duration_sec + 's');
    return {
      title: eventNames[item.event] || item.event,
      detail: parts.join(' · '),
    };
  }

  function renderDrawer() {
    var backdrop = document.getElementById('drawer-backdrop');
    var drawer = document.getElementById('user-drawer');
    if (!backdrop || !drawer) return;

    if (!state.drawerUserId) {
      backdrop.hidden = true;
      drawer.hidden = true;
      return;
    }

    var sortedList = getSortedUsers();
    var idx = sortedList.findIndex(function (x) { return x.user_id === state.drawerUserId; });
    var user = idx !== -1 ? sortedList[idx] : state.users.find(function (x) { return x.user_id === state.drawerUserId; });
    if (!user) {
      backdrop.hidden = true;
      drawer.hidden = true;
      return;
    }

    backdrop.hidden = false;
    drawer.hidden = false;

    var prevUser = idx > 0 ? sortedList[idx - 1] : null;
    var nextUser = idx !== -1 && idx < sortedList.length - 1 ? sortedList[idx + 1] : null;
    var dm = diffMeta(user.difficulty_preference);
    var cv = user.client_version || {};
    var journey = user.learning_journey || { timeline: [], problems: [], last_stop: null };

    var bodyHtml = '';
    if (state.drawerTab === 'overview') {
      bodyHtml = ''
        + '<div class="drawer-section">'
        + '  <h3 class="drawer-section__title">账户与客户端版本</h3>'
        + '  <div class="drawer-kv-grid">'
        + '    <div class="drawer-kv"><span>注册来源端</span><strong>' + platformLabel(user.register_platform) + '</strong></div>'
        + '    <div class="drawer-kv"><span>学习使用端</span><strong>' + ((user.study_platforms || []).length ? user.study_platforms.map(platformLabel).join(' / ') : '暂无记录') + '</strong></div>'
        + '    <div class="drawer-kv"><span>客户端底座</span><strong class="mono">' + (cv.native_version ? cv.native_version + ' (' + cv.native_build + ')' : '待上报') + '</strong></div>'
        + '    <div class="drawer-kv"><span>OTA 热更新</span><strong class="mono">' + (cv.ota_version ? 'v' + cv.ota_version + (cv.ota_latest ? ' (最新)' : ' (待更新)') : (cv.web_version ? 'Web v' + cv.web_version : '待上报')) + '</strong></div>'
        + '  </div>'
        + '</div>'
        + '<div class="drawer-section">'
        + '  <h3 class="drawer-section__title">学习进度与记忆指标</h3>'
        + '  <div class="drawer-kv-grid">'
        + '    <div class="drawer-kv"><span>当前连续 / 打卡</span><strong>' + (user.active_streak_days || 0) + ' 天 · 打卡 ' + user.checkin_days + ' 天</strong></div>'
        + '    <div class="drawer-kv"><span>累计学习天数</span><strong>' + user.total_study_days + ' 天</strong></div>'
        + '    <div class="drawer-kv"><span>已学条目 / 掌握度</span><strong>' + user.learned_items + ' 项 · 均分 ' + (user.avg_mastery == null ? '暂无' : user.avg_mastery) + '</strong></div>'
        + '    <div class="drawer-kv"><span>学习时长 / 复习</span><strong>' + durationText(user.learn_seconds) + ' · 复习 ' + user.review_count + ' 次</strong></div>'
        + '    <div class="drawer-kv"><span>测验答题 / 成就</span><strong>' + user.quiz_answers + ' 题 · ' + user.achievements + ' 枚成就</strong></div>'
        + '    <div class="drawer-kv"><span>最近活跃</span><strong class="mono">' + fmtDateTime(user.last_learn_at) + '</strong></div>'
        + '  </div>'
        + '</div>'
        + '<div class="drawer-section">'
        + '  <h3 class="drawer-section__title">AI 语音额度与问卷画像</h3>'
        + '  <div class="drawer-kv-grid">'
        + '    <div class="drawer-kv"><span>AI 语音余额</span><strong>' + (user.quota_initialized === false ? '未激活新手 15 分钟赠送' : durationText(user.balance_seconds)) + '</strong></div>'
        + '    <div class="drawer-kv"><span>AI 对话消耗</span><strong>' + durationText(user.conversation_seconds) + ' (' + user.conversation_sessions + ' 次)</strong></div>'
        + '    <div class="drawer-kv"><span>难度偏好</span><strong>' + dm.badgeText + '</strong></div>'
        + '    <div class="drawer-kv"><span>学习场景</span><strong>' + (user.learning_scenarios && user.learning_scenarios.length ? user.learning_scenarios.map(scenarioTitle).join('、') : '未填写') + '</strong></div>'
        + '  </div>'
        + '</div>';
    } else if (state.drawerTab === 'journey') {
      bodyHtml = ''
        + (journey.last_stop ? '<div class="journey-stop-banner">' + escapeHtml(formatJourneyStopText(journey.last_stop)) + '</div>' : '')
        + (journey.problems && journey.problems.length > 0
            ? '<div class="drawer-section"><h3 class="drawer-section__title">近 30 日异常记录</h3>'
              + journey.problems.map(function (prob) {
                  return '<div class="journey-problem-card"><span>' + escapeHtml(prob.reason) + '</span><span class="mono">' + prob.count + ' 次 · ' + fmtDateTime(prob.last_at) + '</span></div>';
                }).join('')
              + '</div>'
            : '')
        + '<div class="drawer-section">'
        + '  <h3 class="drawer-section__title">漏斗与学习事件时间线</h3>'
        + (journey.timeline && journey.timeline.length > 0
            ? '<div class="timeline-list">'
              + journey.timeline.map(function (item) {
                  var summary = formatTimelineItem(item);
                  return '<div class="timeline-item is-' + item.kind + '">'
                    + '  <div>'
                    + '    <div class="timeline-item__title">' + escapeHtml(summary.title) + '</div>'
                    + (summary.detail ? '<div class="timeline-item__detail">' + escapeHtml(summary.detail) + '</div>' : '')
                    + '  </div>'
                    + '  <time class="mono">' + fmtDateTime(item.at) + '</time>'
                    + '</div>';
                }).join('')
              + '</div>'
            : '<div class="panel-sub">暂无漏斗与学习事件记录</div>')
        + '</div>';
    } else {
      var rem = user.reminder_settings;
      bodyHtml = ''
        + '<div class="drawer-section">'
        + '  <h3 class="drawer-section__title">通知偏好开关</h3>'
        + '  <div class="drawer-kv-grid">'
        + '    <div class="drawer-kv"><span>总通知开关</span><strong>' + (rem.reminder_enabled ? '已开启' : '已关闭') + '</strong></div>'
        + '    <div class="drawer-kv"><span>系统权限状态</span><strong>' + (rem.permission_state === 'denied' ? '系统权限未开' : rem.permission_state === 'granted' ? '已授权' : '未弹窗询问') + '</strong></div>'
        + '    <div class="drawer-kv"><span>09:00 每日主题推送</span><strong>' + (rem.morning_reminder_enabled ? '开启' : '关闭') + '</strong></div>'
        + '    <div class="drawer-kv"><span>晚间打卡与 AI 实战</span><strong>' + (rem.evening_nudge_enabled ? rem.evening_nudge_time + ' 提醒' : '关闭') + ' · ' + (rem.ai_practice_reminder_enabled ? 'AI实战开' : '关') + '</strong></div>'
        + '  </div>'
        + '</div>'
        + '<div class="drawer-section">'
        + '  <h3 class="drawer-section__title">最近两条推送记录</h3>'
        + (user.recent_notifications && user.recent_notifications.length > 0
            ? user.recent_notifications.map(function (n, idx) {
                return '<div class="notif-card">'
                  + '  <div class="notif-card__meta"><span>' + (idx === 0 ? '最新一条' : '上一条') + ' · ' + escapeHtml(n.kind) + '</span><span class="mono">' + fmtDateTime(n.sent_at) + '</span></div>'
                  + '  <div class="notif-card__title">' + escapeHtml(n.title) + '</div>'
                  + '  <div class="notif-card__body">' + escapeHtml(n.body) + '</div>'
                  + '</div>';
              }).join('')
            : '<div class="panel-sub">' + (rem.permission_state === 'denied' ? '系统推送权限未授权，暂无发送记录。' : '暂无近期推送记录。') + '</div>')
        + '</div>';
    }

    drawer.innerHTML = ''
      + '<div class="drawer-head">'
      + '  <div class="drawer-head__top">'
      + '    <div>'
      + '      <div class="drawer-head__title-row">'
      + '        <h2 id="drawer-user-title">' + escapeHtml(userIdentity(user)) + '</h2>'
      + '        <span class="badge badge--violet">' + dm.badgeText + '</span>'
      + (user.is_new ? '<span class="badge badge--success">新注册</span>' : '')
      + '      </div>'
      + '      <p class="drawer-head__sub">' + accountTypeLabel(user.account_type) + ' · ' + escapeHtml(user.openid) + (user.nickname ? ' · ' + escapeHtml(user.nickname) : '') + ' · 注册于 ' + fmtDateTime(user.created_at) + '</p>'
      + '    </div>'
      + '    <button type="button" class="icon-btn" id="drawer-close-btn" aria-label="关闭用户详情">' + ico('x') + '</button>'
      + '  </div>'
      + '  <div class="drawer-head__actions">'
      + '    <div style="display:flex;gap:6px">'
      + '      <button type="button" class="btn btn-outline btn-sm" id="drawer-prev-btn"' + (!prevUser ? ' disabled' : '') + '>' + ico('chevron-left', 'ico--xs') + '上一位</button>'
      + '      <button type="button" class="btn btn-outline btn-sm" id="drawer-next-btn"' + (!nextUser ? ' disabled' : '') + '>下一位' + ico('chevron-right', 'ico--xs') + '</button>'
      + '    </div>'
      + '    <div style="display:flex;gap:6px">'
      + '      <button type="button" class="btn btn-outline btn-sm" id="drawer-quota-btn">' + ico('sliders', 'ico--xs') + '调整额度</button>'
      + '      <button type="button" class="btn btn-danger-outline btn-sm" id="drawer-delete-btn">' + ico('trash', 'ico--xs') + '删除</button>'
      + '    </div>'
      + '  </div>'
      + '</div>'
      + '<div class="drawer-tabs" role="tablist">'
      + [
          { key: 'overview', label: '概览资料' },
          { key: 'journey', label: '学习轨迹' },
          { key: 'notifications', label: '通知推送' },
        ].map(function (t) {
          return '<button type="button" role="tab" class="drawer-tab' + (state.drawerTab === t.key ? ' is-active' : '') + '" data-drawer-tab="' + t.key + '" aria-selected="' + (state.drawerTab === t.key) + '">' + t.label + '</button>';
        }).join('')
      + '</div>'
      + '<div class="drawer-body">' + bodyHtml + '</div>';

    drawer.querySelector('#drawer-close-btn').addEventListener('click', closeUserDrawer);
    drawer.querySelector('#drawer-prev-btn').addEventListener('click', function () {
      if (prevUser) { state.drawerUserId = prevUser.user_id; renderDrawer(); }
    });
    drawer.querySelector('#drawer-next-btn').addEventListener('click', function () {
      if (nextUser) { state.drawerUserId = nextUser.user_id; renderDrawer(); }
    });
    drawer.querySelector('#drawer-quota-btn').addEventListener('click', function () {
      openQuotaModal(user.user_id);
    });
    drawer.querySelector('#drawer-delete-btn').addEventListener('click', function () {
      openDeleteModal(user.user_id);
    });
    drawer.querySelectorAll('[data-drawer-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.drawerTab = btn.getAttribute('data-drawer-tab');
        renderDrawer();
      });
    });
  }

  /* ==================== Quota & Delete Modals ==================== */
  function openQuotaModal(userId) {
    state.quotaModalUserId = userId;
    state.quotaMode = 'delta';
    state.quotaMinutes = 15;
    state.quotaNote = '';
    renderQuotaModal();
  }

  function closeQuotaModal() {
    state.quotaModalUserId = null;
    renderQuotaModal();
  }

  function renderQuotaModal() {
    var backdrop = document.getElementById('quota-modal-backdrop');
    var card = document.getElementById('quota-modal');
    if (!backdrop || !card) return;
    if (!state.quotaModalUserId) {
      backdrop.hidden = true;
      return;
    }
    var user = state.users.find(function (u) { return u.user_id === state.quotaModalUserId; });
    if (!user) {
      backdrop.hidden = true;
      return;
    }
    backdrop.hidden = false;
    var currentSecs = user.balance_seconds || 0;
    var nextSecs = state.quotaMode === 'delta'
      ? Math.max(0, currentSecs + Math.round((Number(state.quotaMinutes) || 0) * 60))
      : Math.max(0, Math.round((Number(state.quotaMinutes) || 0) * 60));

    card.innerHTML = ''
      + '<div class="modal-head">'
      + '  <div><h3 id="quota-modal-title">调整 AI 语音额度</h3><p class="panel-sub">' + escapeHtml(userIdentity(user)) + ' · 当前余额 ' + durationText(currentSecs) + '</p></div>'
      + '  <button type="button" class="icon-btn icon-btn--sm" id="qm-close">' + ico('x', 'ico--xs') + '</button>'
      + '</div>'
      + '<div class="seg-control" style="align-self:flex-start">'
      + '  <button type="button" class="seg-btn' + (state.quotaMode === 'delta' ? ' is-active' : '') + '" data-qm-mode="delta">增减分钟数</button>'
      + '  <button type="button" class="seg-btn' + (state.quotaMode === 'set' ? ' is-active' : '') + '" data-qm-mode="set">直接设为</button>'
      + '</div>'
      + '<div class="preset-btn-row">'
      + (state.quotaMode === 'delta' ? [5, 15, 30, 60, -5, -15] : [0, 15, 30, 60, 120]).map(function (m) {
          var label = state.quotaMode === 'delta' && m > 0 ? '+' + m + ' 分' : m + ' 分';
          return '<button type="button" class="preset-chip' + (Number(state.quotaMinutes) === m ? ' is-active' : '') + '" data-qm-preset="' + m + '">' + label + '</button>';
        }).join('')
      + '</div>'
      + '<div class="form-field">'
      + '  <label for="qm-minutes">' + (state.quotaMode === 'delta' ? '增减分钟（支持负数扣减）' : '目标额度（分钟）') + '</label>'
      + '  <input id="qm-minutes" class="form-input mono" type="number" value="' + state.quotaMinutes + '" />'
      + '</div>'
      + '<div class="form-field">'
      + '  <label for="qm-note">操作备注（可选）</label>'
      + '  <input id="qm-note" class="form-input" type="text" value="' + escapeHtml(state.quotaNote) + '" placeholder="例如：活动补偿 / 客服调额" />'
      + '</div>'
      + '<div class="panel-sub">调整后预计余额：<strong id="qm-preview" style="color:var(--text)">' + durationText(nextSecs) + '</strong></div>'
      + '<div class="modal-foot">'
      + '  <button type="button" class="btn btn-outline" id="qm-cancel">取消</button>'
      + '  <button type="button" class="btn btn-primary" id="qm-save">确认调整</button>'
      + '</div>';

    card.querySelector('#qm-close').addEventListener('click', closeQuotaModal);
    card.querySelector('#qm-cancel').addEventListener('click', closeQuotaModal);
    card.querySelectorAll('[data-qm-mode]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.quotaMode = btn.getAttribute('data-qm-mode');
        state.quotaMinutes = state.quotaMode === 'delta' ? 15 : Math.round(currentSecs / 60);
        renderQuotaModal();
      });
    });
    card.querySelectorAll('[data-qm-preset]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.quotaMinutes = Number(btn.getAttribute('data-qm-preset'));
        renderQuotaModal();
      });
    });
    card.querySelector('#qm-minutes').addEventListener('input', function (e) {
      state.quotaMinutes = e.target.value;
      var val = Number(e.target.value) || 0;
      var preview = state.quotaMode === 'delta'
        ? Math.max(0, currentSecs + Math.round(val * 60))
        : Math.max(0, Math.round(val * 60));
      card.querySelector('#qm-preview').textContent = durationText(preview);
    });
    card.querySelector('#qm-note').addEventListener('input', function (e) {
      state.quotaNote = e.target.value;
    });
    card.querySelector('#qm-save').addEventListener('click', function () {
      var val = Number(state.quotaMinutes) || 0;
      var updatedSecs = state.quotaMode === 'delta'
        ? Math.max(0, currentSecs + Math.round(val * 60))
        : Math.max(0, Math.round(val * 60));
      user.balance_seconds = updatedSecs;
      user.quota_initialized = true;
      closeQuotaModal();
      renderAll();
      if (state.drawerUserId === user.user_id) renderDrawer();
      showToast('已更新 ' + userIdentity(user) + ' 额度为 ' + durationText(updatedSecs));
    });
  }

  function openDeleteModal(userId) {
    state.deleteModalUserId = userId;
    renderDeleteModal();
  }

  function closeDeleteModal() {
    state.deleteModalUserId = null;
    renderDeleteModal();
  }

  function renderDeleteModal() {
    var backdrop = document.getElementById('delete-modal-backdrop');
    var card = document.getElementById('delete-modal');
    if (!backdrop || !card) return;
    if (!state.deleteModalUserId) {
      backdrop.hidden = true;
      return;
    }
    var user = state.users.find(function (u) { return u.user_id === state.deleteModalUserId; });
    if (!user) {
      backdrop.hidden = true;
      return;
    }
    backdrop.hidden = false;
    card.innerHTML = ''
      + '<div class="modal-head">'
      + '  <h3 id="delete-modal-title">确认删除用户？</h3>'
      + '  <button type="button" class="icon-btn icon-btn--sm" id="dm-close">' + ico('x', 'ico--xs') + '</button>'
      + '</div>'
      + '<p class="panel-sub" style="margin:0;line-height:1.6">将永久移除 <strong>' + escapeHtml(userIdentity(user)) + '</strong> 的学习记录、AI 额度与对话历史（Demo 本地模拟，刷新页面可恢复）。</p>'
      + '<div class="modal-foot">'
      + '  <button type="button" class="btn btn-outline" id="dm-cancel">取消</button>'
      + '  <button type="button" class="btn btn-danger" id="dm-confirm">确认删除</button>'
      + '</div>';

    card.querySelector('#dm-close').addEventListener('click', closeDeleteModal);
    card.querySelector('#dm-cancel').addEventListener('click', closeDeleteModal);
    card.querySelector('#dm-confirm').addEventListener('click', function () {
      state.users = state.users.filter(function (x) { return x.user_id !== user.user_id; });
      if (state.drawerUserId === user.user_id) state.drawerUserId = null;
      closeDeleteModal();
      renderAll();
      renderDrawer();
      showToast('已移除用户 ' + userIdentity(user));
    });
  }

  /* ==================== Master Render & Global Listeners ==================== */
  function renderTabsShell() {
    ['analytics', 'funnel', 'users'].forEach(function (tab) {
      var btn = document.getElementById('tab-btn-' + tab);
      var panel = document.getElementById('panel-' + tab);
      var active = state.activeTab === tab;
      if (btn) {
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      }
      if (panel) panel.hidden = !active;
    });
  }

  function renderAll() {
    renderHeaderAndKpis();
    renderTabsShell();
    if (state.activeTab === 'analytics') renderAnalyticsTab();
    if (state.activeTab === 'funnel') renderFunnelTab();
    if (state.activeTab === 'users') renderUsersTab();
  }

  function initGlobalEvents() {
    document.querySelectorAll('.subnav-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.activeTab = btn.getAttribute('data-tab');
        state.openPopover = null;
        renderAll();
      });
    });

    var newPill = document.getElementById('new-users-pill');
    if (newPill) {
      newPill.addEventListener('click', function () {
        drillDownToUsers({ onlyNew: true }, '已筛选：最新未读注册用户');
      });
    }

    var themeBtn = document.getElementById('theme-toggle-btn');
    if (themeBtn) themeBtn.addEventListener('click', toggleTheme);

    var refreshBtn = document.getElementById('refresh-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', function () {
        renderAll();
        showToast('运营数据已刷新');
      });
    }

    document.querySelectorAll('[data-demo-nav]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var name = btn.getAttribute('data-demo-nav');
        showToast('「' + name + '」为控制台其他模块，当前聚焦演示用户管理改版');
      });
    });

    // Mobile sidebar drawer
    var mobileNavBtn = document.getElementById('mobile-nav-btn');
    var sidebar = document.getElementById('admin-sidebar');
    var sidebarBackdrop = document.getElementById('sidebar-backdrop');
    var closeMobileNav = function () {
      if (sidebar) sidebar.classList.remove('is-open');
      if (sidebarBackdrop) sidebarBackdrop.classList.remove('is-open');
    };
    if (mobileNavBtn) {
      mobileNavBtn.addEventListener('click', function () {
        if (sidebar) sidebar.classList.add('is-open');
        if (sidebarBackdrop) sidebarBackdrop.classList.add('is-open');
      });
    }
    if (sidebarBackdrop) sidebarBackdrop.addEventListener('click', closeMobileNav);

    // Drawer backdrop
    var drawerBackdrop = document.getElementById('drawer-backdrop');
    if (drawerBackdrop) drawerBackdrop.addEventListener('click', closeUserDrawer);

    // Modal backdrops
    var qBackdrop = document.getElementById('quota-modal-backdrop');
    if (qBackdrop) qBackdrop.addEventListener('click', function (e) { if (e.target === qBackdrop) closeQuotaModal(); });
    var dBackdrop = document.getElementById('delete-modal-backdrop');
    if (dBackdrop) dBackdrop.addEventListener('click', function (e) { if (e.target === dBackdrop) closeDeleteModal(); });

    // Outside click closes open popovers
    document.addEventListener('click', function () {
      if (state.openPopover) {
        state.openPopover = null;
        if (state.activeTab === 'users') renderUsersTab();
      }
    });

    // Escape key handling
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (state.deleteModalUserId) { closeDeleteModal(); return; }
      if (state.quotaModalUserId) { closeQuotaModal(); return; }
      if (state.drawerUserId) { closeUserDrawer(); return; }
      if (state.openPopover) {
        state.openPopover = null;
        if (state.activeTab === 'users') renderUsersTab();
      }
    });
  }

  applyTheme();
  initGlobalEvents();
  renderAll();
})();
