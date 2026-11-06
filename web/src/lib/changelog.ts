/** 应用更新日志：新版本发版时在列表头部插入新条目。
 * 设置页用它展示「更新日志」，配合页脚的前端构建号 + 后端版本（/health），
 * 用于确认线上部署是否包含最新改动。版本号需与后端 APP_VERSION 保持一致。 */

export interface ChangelogEntry {
  version: string
  date: string
  summary: string
}

export const APP_CHANGELOG: ChangelogEntry[] = [
  {
    version: '0.2.0',
    date: '2026-11-05',
    summary: '测验覆盖全部 9 种题型（含听音选义）、错题回顾卡片化、登录成功动画、电脑端回车继续、切题自动停止发音。修复中文输入法搜索重复；展开短语后支持单击查词与收藏，学习流程不再触发查词；完善口语转写展示与跨端权限提示。',
  },
]

export const LATEST_CHANGELOG: ChangelogEntry = APP_CHANGELOG[0]
