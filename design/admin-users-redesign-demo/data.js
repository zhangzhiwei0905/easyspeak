(function () {
  'use strict';

  var LEARNING_SCENARIOS = [
    { id: 'daily', title: '日常出行与生活沟通' },
    { id: 'work', title: '职场汇报与会议讨论' },
    { id: 'drama', title: '追剧看电影积累地道表达' },
    { id: 'study', title: '校园 / 海外留学生活' },
    { id: 'habit', title: '每天 5 分钟保持语感' },
  ];

  var DIFFICULTY_META = {
    beginner: { tier: 'beginner', label: '初级', cefr: 'A1–A2', badgeText: 'A1–A2 · 初级' },
    intermediate: { tier: 'intermediate', label: '中级', cefr: 'B1–B2', badgeText: 'B1–B2 · 中级' },
    advanced: { tier: 'advanced', label: '高级', cefr: 'C1–C2', badgeText: 'C1–C2 · 高级' },
  };

  var COLUMN_DEFS = [
    { id: 'user', label: '用户', group: '基础身份', sortable: false, sortKey: null, pinned: 'left', defaultVisible: true },
    { id: 'streak_checkin', label: '连续与打卡', group: '学习留存', sortable: true, sortKey: 'active_streak_days', pinned: null, defaultVisible: true },
    { id: 'study_progress', label: '学习进度', group: '学习留存', sortable: true, sortKey: 'learned_items', pinned: null, defaultVisible: true },
    { id: 'ai_quota_voice', label: 'AI 额度与对话', group: 'AI 语音', sortable: true, sortKey: 'balance_seconds', pinned: null, defaultVisible: true },
    { id: 'platform_version', label: '端与版本', group: '端与版本', sortable: false, sortKey: null, pinned: null, defaultVisible: true },
    { id: 'last_active', label: '最近活跃', group: '活跃时间', sortable: true, sortKey: 'last_active_ts', pinned: null, defaultVisible: true },
    { id: 'created_at', label: '注册时间', group: '活跃时间', sortable: true, sortKey: 'created_at_ts', pinned: null, defaultVisible: true },

    { id: 'difficulty', label: '难度档位', group: '问卷画像', sortable: true, sortKey: 'difficulty_rank', pinned: null, defaultVisible: false },
    { id: 'survey_scenarios', label: '问卷与场景', group: '问卷画像', sortable: false, sortKey: null, pinned: null, defaultVisible: false },
    { id: 'register_platform', label: '注册端', group: '端与版本', sortable: false, sortKey: null, pinned: null, defaultVisible: false },
    { id: 'study_platforms', label: '学习使用端', group: '端与版本', sortable: false, sortKey: null, pinned: null, defaultVisible: false },
    { id: 'client_version_detail', label: '底座与 OTA 详情', group: '端与版本', sortable: false, sortKey: null, pinned: null, defaultVisible: false },
    { id: 'balance_only', label: 'AI 语音余额', group: 'AI 语音', sortable: true, sortKey: 'balance_seconds', pinned: null, defaultVisible: false },
    { id: 'conversation_detail', label: 'AI 对话统计', group: 'AI 语音', sortable: true, sortKey: 'conversation_seconds', pinned: null, defaultVisible: false },
    { id: 'reminder_status', label: '通知偏好', group: '通知触达', sortable: false, sortKey: null, pinned: null, defaultVisible: false },
    { id: 'mastery_review', label: '记忆与复习', group: '学习留存', sortable: true, sortKey: 'avg_mastery', pinned: null, defaultVisible: false },
    { id: 'actions', label: '操作', group: '操作列', sortable: false, sortKey: null, pinned: 'right', defaultVisible: true },
  ];

  var COLUMN_PRESETS = [
    {
      id: 'default',
      label: '精简运营（默认）',
      columns: ['streak_checkin', 'study_progress', 'ai_quota_voice', 'platform_version', 'last_active', 'created_at'],
    },
    {
      id: 'retention',
      label: '学习留存',
      columns: ['streak_checkin', 'study_progress', 'mastery_review', 'difficulty', 'survey_scenarios', 'last_active'],
    },
    {
      id: 'version',
      label: '端与版本排查',
      columns: ['register_platform', 'study_platforms', 'client_version_detail', 'last_active', 'created_at'],
    },
    {
      id: 'voice',
      label: 'AI 语音额度',
      columns: ['ai_quota_voice', 'balance_only', 'conversation_detail', 'streak_checkin', 'last_active'],
    },
    {
      id: 'notify',
      label: '通知触达',
      columns: ['reminder_status', 'streak_checkin', 'last_active', 'platform_version', 'created_at'],
    },
  ];

  function pad2(n) {
    return n < 10 ? '0' + n : '' + n;
  }

  function addDaysIso(baseIso, deltaDays) {
    var parts = baseIso.split('-').map(Number);
    var dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays));
    return dt.getUTCFullYear() + '-' + pad2(dt.getUTCMonth() + 1) + '-' + pad2(dt.getUTCDate());
  }

  function createRng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  var rng = createRng(20261209);
  function pick(arr) { return arr[Math.floor(rng() * arr.length)]; }
  function randInt(min, max) { return min + Math.floor(rng() * (max - min + 1)); }

  var AS_OF_DATE = '2026-12-09';
  var LATEST_OTA = '0.28.11';
  var LATEST_NATIVE_VER = '1.4.2';
  var LATEST_NATIVE_BUILD = 42;

  var FIRST_NAMES = [
    '林溪', '陈默', '周念', '苏晴', '陆羽', '沈知意', '顾言', '许诺', '唐果', '温然',
    '江帆', '叶舟', '宋微', '韩叙', '夏至', '程安', '白露', '季风', '乔木', '方舟',
    'Vivian', 'Marcus', 'Chloe', 'Ethan', 'Nora', 'Liam', 'Iris', 'Lucas', 'Maya', 'Leo',
  ];

  var EMAIL_DOMAINS = ['qq.com', '163.com', 'gmail.com', 'outlook.com', 'foxmail.com'];
  var PHONE_PREFIXES = ['138', '139', '136', '158', '186', '181', '177', '199'];

  var NOTIF_TEMPLATES = [
    {
      kind: 'morning_theme',
      title: '今日主题：Airport Upgrade 升舱沟通',
      body: '3 个地道短语已就绪，花 5 分钟完成今日第一轮跟读吧。',
    },
    {
      kind: 'evening_nudge',
      title: '今天还没打卡，2 分钟就能续上连续记录',
      body: '当前连续学习节奏很好，睡前完成测验即可点亮今日打卡。',
    },
    {
      kind: 'ai_practice',
      title: '刚打完卡，去 AI 场景实战聊 3 句',
      body: '今天学过的表达可以直接在「机场值机」对话里用起来。',
    },
  ];

  var PROBLEM_TEMPLATES = [
    { error_code: 'tts_audio_timeout', stage: 'exposure', reason: '短语朗读音频请求超时（弱网环境）' },
    { error_code: 'speech_mic_denied', stage: 'recall', reason: '麦克风权限未开启导致跟读跳过' },
    { error_code: 'ota_check_timeout', stage: 'boot', reason: '启动检测热更新版本超时' },
  ];

  function buildJourney(user) {
    var timeline = [];
    var problems = [];
    var lastStop = null;

    if (user.learned_items > 0 || user.active_today || user.active_7d) {
      var refDate = user.last_study_date || AS_OF_DATE;
      var refDt = user.last_learn_at || (refDate + 'T20:18:00');
      var baseDate = refDate;
      if (user.checked_in_today) {
        timeline.push({
          at: baseDate + 'T20:26:12',
          kind: 'checkin',
          event: 'check_in',
          fields: { local_date: baseDate, streak_day: Math.max(1, user.active_streak_days), reward_seconds: 180 },
        });
      }
      if (user.learn_sessions > 0) {
        timeline.push({
          at: refDt,
          kind: 'session',
          event: 'learn_session',
          fields: { learn_type: 'phrase', total_items: 10, duration_seconds: Math.max(180, Math.min(620, user.learn_seconds || 320)) },
        });
        timeline.push({
          at: baseDate + 'T20:14:40',
          kind: 'funnel',
          event: 'lesson_completed',
          fields: { learn_type: 'phrase', duration_sec: 310 },
        });
        timeline.push({
          at: baseDate + 'T20:11:15',
          kind: 'funnel',
          event: 'phase_entered',
          fields: { learn_type: 'phrase', phase: 'recall', item_index: 2, item_total: 10 },
        });
        timeline.push({
          at: baseDate + 'T20:08:05',
          kind: 'funnel',
          event: 'phase_entered',
          fields: { learn_type: 'phrase', phase: 'quiz', item_index: 4, item_total: 10 },
        });
        timeline.push({
          at: baseDate + 'T20:05:12',
          kind: 'funnel',
          event: 'lesson_started',
          fields: { learn_type: 'phrase', mode: 'today', item_total: 10 },
        });
      } else {
        var stopPhase = rng() > 0.4 ? 'quiz' : 'exposure';
        var stopIdx = stopPhase === 'quiz' ? randInt(3, 8) : randInt(1, 5);
        lastStop = {
          business_date: baseDate,
          learn_type: 'phrase',
          phase: stopPhase,
          item_index: stopIdx,
          item_total: 10,
          at: baseDate + 'T19:42:10',
        };
        timeline.push({
          at: baseDate + 'T19:42:10',
          kind: 'funnel',
          event: 'lesson_exited',
          fields: { learn_type: 'phrase', phase: stopPhase, item_index: stopIdx, item_total: 10 },
        });
        timeline.push({
          at: baseDate + 'T19:38:02',
          kind: 'funnel',
          event: 'lesson_started',
          fields: { learn_type: 'phrase', mode: 'today', item_total: 10 },
        });
      }
      timeline.push({
        at: baseDate + 'T19:36:20',
        kind: 'funnel',
        event: 'home_viewed',
        fields: {},
      });
    } else {
      timeline.push({
        at: user.created_at,
        kind: 'funnel',
        event: user.survey_completed ? 'onboarding_completed' : 'onboarding_viewed',
        fields: user.difficulty_preference ? { difficulty: user.difficulty_preference } : {},
      });
    }

    if (user._hasProblem) {
      var prob = pick(PROBLEM_TEMPLATES);
      problems.push({
        error_code: prob.error_code,
        stage: prob.stage,
        reason: prob.reason,
        count: randInt(1, 3),
        last_at: (user.last_study_date || AS_OF_DATE) + 'T19:40:00',
      });
      timeline.push({
        at: (user.last_study_date || AS_OF_DATE) + 'T19:40:00',
        kind: 'exception',
        event: prob.error_code,
        fields: { stage: prob.stage, reason: prob.reason },
      });
    }

    timeline.sort(function (a, b) {
      return a.at < b.at ? 1 : a.at > b.at ? -1 : 0;
    });

    return {
      user_id: user.user_id,
      registered_at: user.created_at,
      onboarding_completed_at: user.survey_completed ? user.created_at : null,
      difficulty: user.difficulty_preference,
      first_lesson_at: user.learn_sessions > 0 ? user.created_at : null,
      lessons_completed: user.learn_sessions,
      checkins: user.checkin_days,
      last_active_at: user.last_learn_at || user.created_at,
      last_stop: lastStop,
      timeline: timeline,
      problems: problems,
    };
  }

  function generateUsers() {
    var list = [];
    var total = 68;

    for (var i = 0; i < total; i++) {
      var isNew = i < 4;
      var daysAgo = isNew ? 0 : i < 7 ? 1 : i < 22 ? randInt(2, 6) : i < 52 ? randInt(7, 29) : randInt(30, 58);
      var regDate = addDaysIso(AS_OF_DATE, -daysAgo);
      var hour = isNew ? 16 - i : randInt(8, 22);
      var minute = randInt(10, 58);
      var createdAt = regDate + 'T' + pad2(hour) + ':' + pad2(minute) + ':00';

      var acctRoll = rng();
      var acctType = acctRoll < 0.62 ? 'sms' : acctRoll < 0.86 ? 'email' : 'web';
      var phone = null;
      var email = null;
      var userId = '';
      var openid = '';
      var accountLabel = '';
      var nickname = FIRST_NAMES[i % FIRST_NAMES.length] + (i >= FIRST_NAMES.length ? '·' + (Math.floor(i / FIRST_NAMES.length) + 1) : '');

      if (acctType === 'sms') {
        var pPrefix = PHONE_PREFIXES[i % PHONE_PREFIXES.length];
        var pMid = String(1000 + ((i * 7919) % 8999));
        var pTail = String(1000 + ((i * 3571) % 8999));
        phone = pPrefix + pMid + pTail;
        userId = 'sms:' + phone;
        openid = 'sms:' + pPrefix + '****' + pTail;
        accountLabel = openid;
      } else if (acctType === 'email') {
        var slug = 'learner' + (101 + i);
        var dom = EMAIL_DOMAINS[i % EMAIL_DOMAINS.length];
        email = slug + '@' + dom;
        userId = 'email:' + email;
        openid = 'email:' + slug.slice(0, 3) + '***@' + dom;
        accountLabel = openid;
      } else {
        openid = i === 18 ? 'web_owner' : 'web_u_' + (2100 + i);
        userId = openid;
        accountLabel = openid;
        if (i % 3 === 0) nickname = '';
      }

      // Platforms & versions
      var regPlat = i === 18 ? 'web' : (i % 15 === 14 ? null : (rng() < 0.52 ? 'ios' : rng() < 0.78 ? 'android' : 'web'));
      var studyPlats = [];
      if (regPlat === 'ios' || regPlat === 'android') {
        studyPlats.push(regPlat);
        if (rng() < 0.14) studyPlats.push('web');
      } else if (regPlat === 'web') {
        studyPlats.push('web');
      } else if (rng() < 0.5) {
        studyPlats.push('ios');
      }

      var clientVersion = {
        last_platform: studyPlats[0] || regPlat || null,
        native_platform: null,
        native_version: null,
        native_build: null,
        native_latest: null,
        target_native_version: null,
        target_native_build: null,
        ota_version: null,
        ota_latest: null,
        target_ota_version: LATEST_OTA,
        web_version: null,
        updated_at: null,
      };

      if (regPlat === 'ios' || regPlat === 'android') {
        clientVersion.native_platform = regPlat;
        clientVersion.target_native_version = LATEST_NATIVE_VER;
        clientVersion.target_native_build = LATEST_NATIVE_BUILD;
        var verRoll = rng();
        if (verRoll < 0.62) {
          clientVersion.native_version = LATEST_NATIVE_VER;
          clientVersion.native_build = LATEST_NATIVE_BUILD;
          clientVersion.native_latest = true;
          clientVersion.ota_version = LATEST_OTA;
          clientVersion.ota_latest = true;
        } else if (verRoll < 0.80) {
          clientVersion.native_version = LATEST_NATIVE_VER;
          clientVersion.native_build = LATEST_NATIVE_BUILD;
          clientVersion.native_latest = true;
          clientVersion.ota_version = '0.28.9';
          clientVersion.ota_latest = false;
        } else if (verRoll < 0.93) {
          clientVersion.native_version = '1.3.8';
          clientVersion.native_build = 36;
          clientVersion.native_latest = false;
          clientVersion.ota_version = '0.28.7';
          clientVersion.ota_latest = false;
        }
        if (clientVersion.native_version) {
          clientVersion.updated_at = addDaysIso(AS_OF_DATE, -randInt(0, 3)) + 'T11:20:00';
        }
      } else if (regPlat === 'web') {
        clientVersion.web_version = rng() < 0.78 ? LATEST_OTA : '0.28.10';
        clientVersion.updated_at = addDaysIso(AS_OF_DATE, -randInt(0, 4)) + 'T14:15:00';
      }

      // Activity & learning metrics
      var activeToday = i < 2 ? true : (daysAgo === 0 ? rng() < 0.7 : i < 32 ? rng() < 0.68 : rng() < 0.14);
      var active7d = activeToday || (i < 44 && rng() < 0.72);
      var checkedInToday = activeToday && (i < 2 || rng() < 0.82);

      var activeStreak = 0;
      if (activeToday || active7d) {
        if (i === 5) activeStreak = 28;
        else if (i === 8) activeStreak = 16;
        else if (i < 16 && rng() < 0.55) activeStreak = randInt(7, 14);
        else if (rng() < 0.52) activeStreak = randInt(2, 6);
        else activeStreak = activeToday ? 1 : 0;
      }
      var totalStudyDays = activeStreak > 0 ? Math.max(activeStreak, randInt(activeStreak, activeStreak + 12)) : (active7d ? randInt(1, 5) : (daysAgo > 14 && rng() < 0.55 ? randInt(1, 4) : 0));
      var checkinDays = totalStudyDays > 0 ? Math.max(checkedInToday ? 1 : 0, Math.round(totalStudyDays * 0.78)) : 0;

      var lastStudyDaysAgo = activeToday ? 0 : active7d ? randInt(1, 6) : (totalStudyDays > 0 ? randInt(8, Math.max(9, daysAgo)) : null);
      var lastStudyDate = lastStudyDaysAgo !== null ? addDaysIso(AS_OF_DATE, -lastStudyDaysAgo) : null;
      var lastLearnAt = lastStudyDate ? (lastStudyDate + 'T' + pad2(randInt(9, 22)) + ':' + pad2(randInt(10, 55)) + ':00') : null;

      var learnSessions = totalStudyDays > 0 ? totalStudyDays + randInt(0, 4) : 0;
      var learnedItems = learnSessions > 0 ? learnSessions * randInt(8, 12) : 0;
      var learnSeconds = learnSessions > 0 ? learnSessions * randInt(240, 460) : 0;
      var quizAnswers = learnSessions > 0 ? learnSessions * randInt(12, 18) : 0;
      var reviewCount = learnSessions > 2 ? randInt(2, learnSessions * 2) : 0;
      var achievements = totalStudyDays >= 7 ? randInt(4, 9) : totalStudyDays >= 2 ? randInt(1, 3) : 0;
      var avgMastery = learnedItems > 0 ? Number((2.6 + rng() * 2.2).toFixed(1)) : null;

      // Survey & difficulty
      var surveyRoll = rng();
      var surveyCompleted = isNew ? i < 3 : surveyRoll < 0.76;
      var surveySkipped = !surveyCompleted && (isNew ? false : surveyRoll < 0.90);
      var diffTier = surveyCompleted
        ? (rng() < 0.34 ? 'beginner' : rng() < 0.80 ? 'intermediate' : 'advanced')
        : null;
      var scenarios = [];
      if (surveyCompleted) {
        var countSc = randInt(1, 3);
        var pool = LEARNING_SCENARIOS.map(function (s) { return s.id; });
        while (scenarios.length < countSc && pool.length > 0) {
          var idx = Math.floor(rng() * pool.length);
          scenarios.push(pool.splice(idx, 1)[0]);
        }
      }

      // AI voice & quota
      var quotaInitialized = !(i === 3 || (daysAgo > 12 && totalStudyDays === 0 && rng() < 0.55));
      var convSeconds = 0;
      var convSessions = 0;
      if (quotaInitialized && totalStudyDays > 0 && rng() < 0.44) {
        convSessions = randInt(1, 14);
        convSeconds = convSessions * randInt(75, 290);
      }
      var balanceSeconds = 0;
      if (!quotaInitialized) {
        balanceSeconds = 0;
      } else {
        var bRoll = rng();
        if (bRoll < 0.14) balanceSeconds = 0;
        else if (bRoll < 0.36) balanceSeconds = randInt(60, 270);
        else if (bRoll < 0.76) balanceSeconds = randInt(360, 1740);
        else balanceSeconds = randInt(1920, 5400);
      }

      // Reminder & notifications
      var remEnabled = regPlat === 'web' ? rng() < 0.25 : rng() < 0.62;
      var permDenied = remEnabled && rng() < 0.16;
      var recentNotifs = [];
      if (remEnabled && !permDenied && !isNew) {
        var n1 = pick(NOTIF_TEMPLATES);
        var n2 = pick(NOTIF_TEMPLATES);
        recentNotifs.push({
          kind: n1.kind,
          title: n1.title,
          body: n1.body,
          sent_at: AS_OF_DATE + 'T09:00:00',
          platform: regPlat || 'ios',
        });
        recentNotifs.push({
          kind: n2.kind,
          title: n2.title,
          body: n2.body,
          sent_at: addDaysIso(AS_OF_DATE, -1) + 'T20:30:00',
          platform: regPlat || 'ios',
        });
      }

      var user = {
        user_id: userId,
        openid: openid,
        phone: phone,
        email: email,
        account_type: acctType,
        account_label: accountLabel,
        nickname: nickname,
        difficulty_preference: diffTier,
        balance_seconds: balanceSeconds,
        conversation_seconds: convSeconds,
        conversation_sessions: convSessions,
        quota_initialized: quotaInitialized,
        register_platform: regPlat,
        last_study_platform: studyPlats[0] || null,
        study_platforms: studyPlats,
        created_at: createdAt,
        study_streak: activeStreak,
        active_streak_days: activeStreak,
        total_study_days: totalStudyDays,
        last_study_date: lastStudyDate,
        learned_items: learnedItems,
        avg_mastery: avgMastery,
        learn_sessions: learnSessions,
        learn_seconds: learnSeconds,
        last_learn_at: lastLearnAt,
        quiz_answers: quizAnswers,
        last_quiz_at: lastLearnAt,
        review_count: reviewCount,
        achievements: achievements,
        is_new: isNew,
        registered_today: daysAgo === 0,
        checked_in_today: checkedInToday,
        checkin_days: checkinDays,
        active_today: activeToday,
        active_7d: active7d,
        learning_scenarios: scenarios,
        survey_completed: surveyCompleted,
        survey_skipped: surveySkipped,
        reminder_settings: {
          reminder_enabled: remEnabled,
          morning_reminder_enabled: remEnabled,
          evening_nudge_enabled: remEnabled && rng() < 0.85,
          evening_nudge_time: '20:30',
          ai_practice_reminder_enabled: remEnabled && rng() < 0.72,
          permission_state: permDenied ? 'denied' : remEnabled ? 'granted' : 'prompt',
        },
        recent_notifications: recentNotifs,
        client_version: clientVersion,
        _hasProblem: !isNew && rng() < 0.18,
      };

      user.learning_journey = buildJourney(user);
      list.push(user);
    }

    return list;
  }

  var users = generateUsers();

  // Compute exact today aggregates from generated users so KPI strip matches filtered rows
  var todayNew = users.filter(function (u) { return u.registered_today; }).length;
  var todayActive = users.filter(function (u) { return u.active_today; }).length;
  var todayCheckin = users.filter(function (u) { return u.checked_in_today; }).length;

  function buildDailyTrend30() {
    var points = [];
    for (var offset = 29; offset >= 0; offset--) {
      var dt = addDaysIso(AS_OF_DATE, -offset);
      var wave = Math.sin((29 - offset) * 0.48);
      var weekendBoost = (offset % 7 === 1 || offset % 7 === 2) ? 3 : 0;
      var newU = offset === 0 ? todayNew : Math.max(1, Math.round(2.4 + wave * 1.3 + (offset % 5 === 0 ? 1 : 0)));
      var activeU = offset === 0 ? todayActive : Math.max(10, Math.round(16 + (29 - offset) * 0.34 + wave * 3.5 + weekendBoost));
      var checkins = offset === 0 ? todayCheckin : Math.max(7, Math.round(activeU * (0.72 + (offset % 3) * 0.04)));
      var completions = Math.max(checkins, Math.round(activeU * 0.86));
      points.push({
        date: dt,
        new_users: newU,
        active_users: activeU,
        checkins: checkins,
        lesson_completions: completions,
      });
    }
    return points;
  }

  var retentionCohorts = [
    { date: '2026-12-02', size: 6, d1: 67, d3: 50, d7: 33 },
    { date: '2026-12-03', size: 5, d1: 60, d3: 40, d7: null },
    { date: '2026-12-04', size: 7, d1: 71, d3: 57, d7: null },
    { date: '2026-12-05', size: 8, d1: 75, d3: 50, d7: null },
    { date: '2026-12-06', size: 6, d1: 67, d3: 50, d7: null },
    { date: '2026-12-07', size: 5, d1: 80, d3: null, d7: null },
    { date: '2026-12-08', size: 4, d1: 75, d3: null, d7: null },
  ];

  var dailyTrend30 = buildDailyTrend30();

  function buildFunnelSummary(days) {
    var scale = days === 7 ? 1 : days === 14 ? 1.85 : 3.2;
    var cohortBase = days === 7 ? 21 : days === 14 ? 38 : 56;
    var cohortSteps = [
      { key: 'registered', label: '注册', count: cohortBase },
      { key: 'onboarded', label: '完成引导', count: Math.round(cohortBase * 0.86) },
      { key: 'home_viewed', label: '进入首页', count: Math.round(cohortBase * 0.81) },
      { key: 'lesson_started', label: '开始短语课', count: Math.round(cohortBase * 0.71) },
      { key: 'entered_quiz', label: '进入测验', count: Math.round(cohortBase * 0.57) },
      { key: 'entered_recall', label: '进入回忆', count: Math.round(cohortBase * 0.48) },
      { key: 'lesson_completed', label: '完成短语课', count: Math.round(cohortBase * 0.43) },
      { key: 'checked_in', label: '获得打卡', count: Math.round(cohortBase * 0.43) },
      { key: 'd1_retained', label: '次日回访', count: Math.round(cohortBase * 0.33) },
    ];

    var actBase = Math.round(42 * scale);
    var activitySteps = [
      { key: 'home_viewed', label: '进入首页', count: actBase },
      { key: 'lesson_started', label: '开始短语课', count: Math.round(actBase * 0.83) },
      { key: 'entered_quiz', label: '进入测验', count: Math.round(actBase * 0.69) },
      { key: 'entered_recall', label: '进入回忆', count: Math.round(actBase * 0.60) },
      { key: 'lesson_completed', label: '完成短语课', count: Math.round(actBase * 0.55) },
      { key: 'checked_in', label: '获得打卡', count: Math.round(actBase * 0.52) },
      { key: 'd1_retained', label: '次日回访', count: Math.round(actBase * 0.40) },
    ];

    var dropoffs = [
      { learn_type: 'phrase', phase: 'exposure', position: '1-3', users: Math.round(3 * scale) },
      { learn_type: 'phrase', phase: 'exposure', position: '4-6', users: Math.round(5 * scale) },
      { learn_type: 'phrase', phase: 'exposure', position: '7-10', users: Math.round(2 * scale) },
      { learn_type: 'phrase', phase: 'quiz', position: '1-5', users: Math.round(4 * scale) },
      { learn_type: 'phrase', phase: 'quiz', position: '6-10', users: Math.round(7 * scale) },
      { learn_type: 'phrase', phase: 'quiz', position: '11-15', users: Math.round(3 * scale) },
      { learn_type: 'phrase', phase: 'quiz', position: '重试', users: Math.round(6 * scale) },
      { learn_type: 'phrase', phase: 'recall', position: '1-3', users: Math.round(4 * scale) },
      { learn_type: 'phrase', phase: 'recall', position: '4-6', users: Math.round(2 * scale) },
      { learn_type: 'word', phase: 'exposure', position: '1-3', users: Math.round(2 * scale) },
      { learn_type: 'word', phase: 'quiz', position: '1-5', users: Math.round(4 * scale) },
      { learn_type: 'word', phase: 'quiz', position: '6-10', users: Math.round(3 * scale) },
      { learn_type: 'word', phase: 'recall', position: '1-3', users: Math.round(2 * scale) },
    ];

    var slice = dailyTrend30.slice(-days);
    var daily = slice.map(function (pt) {
      var hv = Math.round(pt.active_users * 1.18);
      var ls = Math.round(pt.active_users * 1.02);
      return {
        date: pt.date,
        home_viewed: hv,
        lesson_started: ls,
        lesson_completed: pt.lesson_completions,
        checkins: pt.checkins,
      };
    });

    return {
      days: days,
      tracking_since: '2026-11-10',
      cohort_steps: cohortSteps,
      activity_steps: activitySteps,
      dropoffs: dropoffs,
      daily: daily,
    };
  }

  window.EASYSPEAK_DEMO_DATA = {
    asOfDate: AS_OF_DATE,
    checkinDate: AS_OF_DATE,
    latestOtaVersion: LATEST_OTA,
    latestIosNative: LATEST_NATIVE_VER + ' (' + LATEST_NATIVE_BUILD + ')',
    latestAndroidNative: LATEST_NATIVE_VER + ' (' + LATEST_NATIVE_BUILD + ')',
    LEARNING_SCENARIOS: LEARNING_SCENARIOS,
    DIFFICULTY_META: DIFFICULTY_META,
    COLUMN_DEFS: COLUMN_DEFS,
    COLUMN_PRESETS: COLUMN_PRESETS,
    users: users,
    dailyTrend30: dailyTrend30,
    retentionCohorts: retentionCohorts,
    funnelByDays: {
      7: buildFunnelSummary(7),
      14: buildFunnelSummary(14),
      30: buildFunnelSummary(30),
    },
  };
})();
