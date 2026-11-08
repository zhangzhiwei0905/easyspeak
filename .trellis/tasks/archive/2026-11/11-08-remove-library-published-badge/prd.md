# 去掉内容库卡片的已发布角标

## Goal

内容库（Library 页）每张内容卡片的 meta 行当前会带一个「已发布」角标（`c.date <= today` 时显示），用户认为多余。去掉该角标，卡片只保留「N 个短语 · N 个单词」。

## Requirements

- 移除 `web/src/pages/Library.tsx` 中 `lib-card__done` 角标（约 128-130 行）及不再使用的 `todayStr()` 引用（若该文件内无其他使用处）。
- 清理 `Library.css` 中 `.lib-card__done` 样式（若无其他引用）。
- **不动**管理端状态文案：`web/src/lib/publicationState.ts` 的 `published: '已发布'` 供 Admin/ContentReviewQueue 使用，保留。

## Acceptance Criteria

- [ ] 内容库卡片不再显示「已发布」，meta 行只剩短语/单词数，布局无空洞。
- [ ] 管理端审批/发布状态展示不受影响。
- [ ] `cd web && npm run lint && npm run build && npm test` 全绿；现有 Library 相关测试若断言了角标需同步更新。

## Notes

- 轻量任务，PRD-only。
