export interface ExceptionImpactMeta {
  impact: string
  hint?: string
}

const STAGE_LABELS: Record<string, string> = {
  ios_sfx_decode: 'iOS 音效拉取或解码',
  ios_sfx_start: 'iOS 音效启动',
  ios_tts_fetch: 'iOS 语音拉取',
  ios_tts_decode: 'iOS 语音解码',
  ios_tts_start: 'iOS 语音启动',
  ios_tts_fallback_el: 'iOS 兜底音频元素',
  ios_tts_fallback_play: 'iOS 兜底音频播放',
  media_element: 'TTS 音频元素播放',
  tts_play: 'TTS 发音启动',
  sfx: '交互音效播放',
  answer_sfx: '答题音效播放',
  prefetch: '发音预取',
  init: '学习会话加载',
  save_session: '学习结果提交',
  draft_sync: '学习草稿同步',
}

export function describeExceptionImpact(errorCode: string, stage?: string | null): ExceptionImpactMeta {
  if (errorCode === 'browser.audio.playback_failed' && stage === 'ios_sfx_decode') {
    return {
      impact: 'iOS 用户听不到答对/答错音效（音效加载或解码失败）',
      hint: '检查本地音频资源状态码与网络/WebView 解码上下文',
    }
  }
  if (errorCode === 'browser.audio.playback_failed' && (stage === 'media_element' || stage === 'ios_tts_fallback_el' || stage === 'ios_tts_fallback_play')) {
    return {
      impact: '发音播放失败（TTS 音频元素出错）',
      hint: '查看媒体错误码、网络状况与设备静音状态',
    }
  }
  if (errorCode === 'browser.audio.playback_failed') {
    return {
      impact: stage ? `音频播放失败（${STAGE_LABELS[stage] ?? stage}）` : '浏览器音频播放失败',
    }
  }
  if (errorCode === 'browser.audio.playback_blocked') {
    return {
      impact: '浏览器拦截自动播放，需要用户点击后再发声',
    }
  }
  if (errorCode === 'browser.audio.device_muted') {
    return {
      impact: '用户在静音模式下学习，听不到发音',
      hint: '引导用户关闭静音开关或调高媒体音量',
    }
  }
  if (errorCode === 'browser.audio.prefetch_failed') {
    return {
      impact: '发音预加载失败，后续点播可能卡顿或失败',
    }
  }
  if (errorCode === 'browser.learn.session_load_failed') {
    return {
      impact: '用户打不开今日或指定学习课程',
    }
  }
  if (errorCode === 'browser.learn.report_save_failed') {
    return {
      impact: '学习结果保存失败，用户可能无法完成打卡',
    }
  }
  if (errorCode === 'browser.learn.draft_sync_failed') {
    return {
      impact: '学习草稿同步失败，切端续学或退出可能丢失进度',
    }
  }
  if (errorCode.startsWith('browser.microphone.')) {
    return { impact: '麦克风权限或设备不可用，无法开口对话' }
  }
  if (errorCode.includes('websocket') || errorCode.includes('relay') || errorCode.includes('sdk_error')) {
    return { impact: 'AI 实时语音对话连接异常或中断' }
  }
  if (errorCode.startsWith('browser.page.')) {
    return { impact: '页面运行发生前端未捕获异常，可能影响交互' }
  }
  return { impact: '' }
}

export function formatExceptionMetadataTags(metadata: Record<string, unknown> | undefined | null): Array<{ label: string; value: string; tone?: 'warn' | 'info' }> {
  if (!metadata || typeof metadata !== 'object') return []
  const tags: Array<{ label: string; value: string; tone?: 'warn' | 'info' }> = []

  if (typeof metadata.online === 'boolean') {
    tags.push({
      label: '网络',
      value: metadata.online
        ? (typeof metadata.connection_type === 'string' && metadata.connection_type !== 'unknown'
            ? `在线 (${metadata.connection_type})`
            : '在线')
        : '离线',
      tone: metadata.online ? 'info' : 'warn',
    })
  } else if (typeof metadata.connection_type === 'string' && metadata.connection_type !== 'unknown') {
    tags.push({ label: '网络类型', value: metadata.connection_type, tone: 'info' })
  }

  if (typeof metadata.device_muted === 'boolean') {
    tags.push({
      label: '静音开关',
      value: metadata.device_muted ? '已静音' : '未静音',
      tone: metadata.device_muted ? 'warn' : 'info',
    })
  }

  if (typeof metadata.native_platform === 'string' && metadata.native_platform) {
    const platMap: Record<string, string> = { ios: 'iOS App', android: 'Android App', web: 'Web' }
    tags.push({ label: '端', value: platMap[metadata.native_platform] ?? metadata.native_platform })
  }

  if (typeof metadata.client_version === 'string' && metadata.client_version) {
    tags.push({ label: '客户端版本', value: `v${metadata.client_version}` })
  }

  if (typeof metadata.stage === 'string' && metadata.stage) {
    tags.push({ label: '阶段', value: STAGE_LABELS[metadata.stage] ?? metadata.stage })
  }

  if (typeof metadata.audio_ctx_state === 'string' && metadata.audio_ctx_state !== 'none') {
    tags.push({ label: 'AudioContext', value: metadata.audio_ctx_state })
  }

  if (typeof metadata.sfx_name === 'string' && metadata.sfx_name) {
    tags.push({ label: '音效', value: metadata.sfx_name })
  }

  if (typeof metadata.api_status === 'number') {
    tags.push({ label: 'HTTP 状态', value: String(metadata.api_status), tone: metadata.api_status >= 400 ? 'warn' : undefined })
  }

  if (typeof metadata.media_error_code === 'number' && metadata.media_error_code > 0) {
    const mediaErr: Record<number, string> = {
      1: '1 (中断)',
      2: '2 (网络错误)',
      3: '3 (解码错误)',
      4: '4 (格式/源不可用)',
    }
    tags.push({
      label: '媒体错误',
      value: mediaErr[metadata.media_error_code] ?? String(metadata.media_error_code),
      tone: 'warn',
    })
  }

  if (typeof metadata.media_network_state === 'number' || typeof metadata.media_ready_state === 'number') {
    tags.push({
      label: '媒体状态',
      value: `net=${metadata.media_network_state ?? '-'} / ready=${metadata.media_ready_state ?? '-'}`,
    })
  }

  if (typeof metadata.elapsed_ms === 'number') {
    tags.push({ label: '耗时', value: `${metadata.elapsed_ms}ms` })
  }

  if (typeof metadata.learn_type === 'string' && metadata.learn_type) {
    tags.push({
      label: '学习内容',
      value: `${metadata.learn_type === 'phrase' ? '短语' : metadata.learn_type === 'word' ? '单词' : metadata.learn_type}${typeof metadata.content_id === 'number' ? ` #${metadata.content_id}` : ''}`,
    })
  }

  if (typeof metadata.visibility === 'string' && metadata.visibility !== 'visible') {
    tags.push({ label: '页面状态', value: metadata.visibility })
  }

  if (typeof metadata.error_hint === 'string' && metadata.error_hint) {
    tags.push({ label: '错误提示', value: metadata.error_hint, tone: 'warn' })
  }

  return tags
}
