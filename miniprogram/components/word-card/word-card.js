Component({
  properties: {
    word: { type: String, value: '' },
    phonetic: { type: String, value: '' },
    partOfSpeech: { type: String, value: '' },
    meaning: { type: String, value: '' },
    example: { type: String, value: '' },
    usageNote: { type: String, value: '' },
    contextMeanings: { type: Array, value: [] }
  },

  data: {
    expanded: false,
    displayContextMeanings: [],
    isPlaying: false,
    accent: 'us',     // current accent: 'us' | 'uk'
    accentLabel: '美'  // short label shown next to the speaker
  },

  lifetimes: {
    attached() {
      this._audioCtx = wx.createInnerAudioContext()
      this._audioCtx.onEnded(() => {
        this.setData({ isPlaying: false })
      })
      this._audioCtx.onError(() => {
        this.setData({ isPlaying: false })
        wx.showToast({ title: '发音加载失败', icon: 'none', duration: 1500 })
      })
    },
    detached() {
      if (this._audioCtx) {
        this._audioCtx.destroy()
        this._audioCtx = null
      }
    }
  },

  observers: {
    contextMeanings(value) {
      this.setData({ displayContextMeanings: this.normalizeContextMeanings(value) })
    }
  },

  methods: {
    onTapCard() {
      const next = !this.data.expanded
      this.setData({ expanded: next })
      // Stop audio when collapsing
      if (!next && this._audioCtx) {
        this._audioCtx.stop()
        this.setData({ isPlaying: false })
      }
      this.triggerEvent('toggle', { expanded: next })
    },

    onPlayUS(e) {
      // Collapsed-row quick play: uses the current accent, defaults to US.
      this._playAudio(this.data.accent)
      if (e) e.stopPropagation && e.stopPropagation()
    },

    // Single control on the expanded phonetic row.
    // Tap: play current accent. Tap again while the SAME accent is playing:
    // switch to the other accent and play it. One control, no duplicate buttons.
    onToggleAccent(e) {
      const accent = this.data.accent
      if (this.data.isPlaying && this.data.accent === accent) {
        const next = accent === 'us' ? 'uk' : 'us'
        this.setData({ accent: next, accentLabel: next === 'us' ? '美' : '英' })
        this._playAudio(next)
      } else {
        this._playAudio(accent)
      }
      if (e) e.stopPropagation && e.stopPropagation()
    },

    _playAudio(type) {
      const word = (this.properties.word || '').trim()
      if (!word) return

      const t = type === 'uk' ? 1 : 2
      const url = `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=${t}`

      if (this._audioCtx) {
        this._audioCtx.src = url
        this._audioCtx.play()
        this.setData({ isPlaying: true })
        // Haptic feedback
        wx.vibrateShort && wx.vibrateShort({ type: 'light' })
      }
    },

    normalizeContextMeanings(contextMeanings) {
      if (!Array.isArray(contextMeanings)) {
        return []
      }

      return contextMeanings
        .map((item) => {
          const context = String(item.context || '').trim()
          const meaning = String(item.meaning || '').trim()
          const example = String(item.example || '').trim()
          if (!meaning) {
            return null
          }
          return {
            context: this.localizeContext(context),
            meaning,
            example
          }
        })
        .filter(Boolean)
    },

    localizeContext(context) {
      const labels = {
        hotel: '酒店场景',
        phone: '电话沟通',
        email: '邮件表达',
        medical: '医疗预约',
        business: '商务场景',
        schedule: '日程安排',
        position: '职位任命',
        meeting: '会议安排',
        travel: '旅行场景',
        restaurant: '餐厅场景',
        daily: '日常表达',
        work: '职场表达',
        idea: '抽象表达',
        drink: '饮品场景'
      }
      const key = context.toLowerCase()
      return labels[key] || context || '常见语境'
    }
  }
})
