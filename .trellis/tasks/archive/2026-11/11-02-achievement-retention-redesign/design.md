# 成就系统与打卡反馈技术设计

## 1. 设计边界

本次只改 Web React PWA 的 Profile 体验和本地 demo 反馈，不改变后端成就规则，不新增数据库字段，不改变小程序实现。

目标组件边界：

- `AchievementOverview`：展示成就总览、当前连续学习和下一里程碑。
- `AchievementSpotlight`：从接口返回的成就中计算一个推荐目标，展示进度与行动提示。
- `AchievementItem`：收藏册中的单条成就，支持锁定/解锁/进度三种状态。
- `AchievementUnlockPreview`：本地触发的解锁反馈层，独立于真实 API 写入。

成就组件独立为 `web/src/components/Achievements.tsx`，供 Profile 与无需登录的独立 demo 复用。demo 使用本地示例数据，不导入认证或 API 客户端，不请求成就接口。

## 2. 数据流

现有数据保持不变：

```text
GET /review/progress/summary
  -> active_streak_days / today_activity / total_study_days

GET /user/achievements
  -> achievements[]
  -> progress / target / suffix / unlocked / category / desc
```

前端派生：

- `unlockedCount`：已解锁成就数。
- `nextAchievement`：优先选择未解锁且完成率最高的成就；同分时保持 API 顺序。不对不同单位的 target 直接比较大小。
- `nextMilestone`：从连续类成就中选择第一个未解锁目标，否则选择任意未解锁目标。
- `todayStatus`：根据 `today_activity` 判断今天已打卡、可开始或继续学习。
- `progressPercent`：保持 `target > 0` 判断，进度限制为 0-100。

不得通过 `active_streak_days || study_streak` 覆盖后端显式返回的 0。

## 3. 页面结构

Profile 成就区改为：

1. **成就总览条**
   - 左侧主数字：`已解锁 / 总数`。
   - 中间短句：根据今日是否活跃显示“今天已经留下一个小胜利”或“今天先完成一次学习”。
   - 右侧：连续学习天数和下一里程碑。
2. **当前目标**
   - 仅展示一个推荐成就。
   - 使用进度条、数字、行动文案。
   - 如果今天未打卡，行动按钮跳首页；如果今天已打卡，按钮可打开全部成就。
3. **成就收藏**
   - 默认显示前 3 条：已解锁优先，再按完成度排序。
   - 展开后显示全部。
   - 已解锁采用亮色图标和完成徽标；未解锁使用低对比但仍可读的图标和进度。
4. **预览入口**
   - 放在收藏区标题右侧，使用文字按钮“预览解锁反馈”。
   - 只更新本地 React state，不能调用 API。

## 4. 解锁反馈

采用右下/底部可适配的 modal-like panel，而不是全屏弹窗：

- 半透明遮罩仅覆盖页面内容，不阻断 Escape 和关闭按钮。
- 图标从 72px 轻微缩放到 88px，再回到 80px。
- 标题：`成就解锁`。
- 成就名：例如 `持续一周`。
- 情绪文案：`你已经把“每天一点点”变成了真实记录。`
- 下一步：`下一个里程碑：连续 14 天`。
- 使用现有 `Confetti`，但只在非 reduced-motion 时出现。
- 彩带在 2.6 秒结束，反馈面板保留至主动关闭，避免用户来不及阅读。
- 使用原生 `dialog.showModal()` 提供焦点约束、Escape 关闭和关闭后焦点恢复。

## 5. 视觉与动效

- 保持当前白底、石墨、松绿体系。
- 只引入 `--achievement-coral` / `--achievement-coral-soft` 两个局部变量，避免全局改色。
- 图标沿用 `lucide-react` 映射，图标尺寸与 stroke 统一。
- 动效只使用 `opacity`、`transform`、进度条宽度动画；不对父级使用 transform，避免影响 fixed action bar。
- `prefers-reduced-motion` 下移除缩放、彩带和自动动态，仍展示完整内容。

## 6. 兼容与回滚

- 无 API 结构改动，回滚只需恢复 Profile JSX/CSS 和测试 fixture。
- 预览按钮是本地演示功能，不会产生用户成就记录。
- API loading/error/empty 状态继续由现有 `useApi` 与 `States` 组件处理。
- 现有日历、统计、收藏和设置区域保持原结构与路由。

## 7. 现有后端风险，留待正式规则接入

- `_achievement_metrics` 使用旧的 `user.study_streak`，不是 Profile 的 `active_streak_days`。本次前端不得通过自己伪造解锁状态掩盖不一致。
- 成就 GET 接口本身会持久化新解锁；预览组件和独立 demo 不得发起额外的成就请求。
- 接口当前返回即时条件判断作为 `unlocked`，即便有历史 `unlocked_at`，条件不再满足时仍可能返回未解锁。正式版应改成永久收藏，不能把断签后的成就重新上锁。
- `quiz_accuracy` 同时要求至少 20 题；进度满条仍未解锁时要展示原有规则和待确认状态，不能直接宣称满足条件。

## 8. 图标与独立 demo

- 生成一张六枚收藏章的概念图，再分为六张 WebP 资源：启程、坚持、单词、表达、测验、归来。
- CLI 模式，模型 `gpt-image-2.5-sunburst`。UI 工具按钮继续使用 Lucide，生成图片只用于有情绪价值的成就收藏。
- `web/achievement-demo.html` 与 `web/src/demo/achievements.tsx` 提供首次学习、第 6 天、满一周、久别归来四种示例状态。所有模拟更新仅存在 React 内存中。

## 9. 二轮视觉对比

- 新增 `AchievementVisualMode = 'classic' | 'ranks' | 'growth'`；共用组件默认 classic，demo 初始 ranks，可切换 growth。
- `lib/achievementTiers.ts` 根据固定家族门槛建立等级映射：streak 3/7/14/30，learning 1/10/30，word 10/50/100，phrase 10/30/50，quiz 20/100/500。正确率与归来为单级，不混入累计答题阶梯。
- `components/AchievementTierVisuals.tsx` 管理素材、材质框、等级标识、固定图标槽和成长缩放。
- 火焰段位使用四张新生成的图标；其余家族组合现有图标与段位边框。growth 始终复用家族原图，不因材质切换偷换方案语义。
- demo 增加 14 天和 30 天预设，补齐真实已存在的累计目标，提供系列选择与逐级预览。所有切换仅为 React 本地状态。
- 当前火焰按 current streak 选阶，历史收藏按 API unlocked 选阶；未知 streak 不伪造已达段位。
- 验证两种方案在六档宽度、所有五个系列、切换不改变记录、断签保留收藏、14/30 阶段和每级弹窗展示。

## 10. 三轮清新收藏，覆盖二轮方向

- `AchievementVisualMode` 收敛为 `classic | collection`，demo 只用 collection，移除模式选择器和旧装饰代码。
- `AchievementTier` 用 `stageName` 代替段位名与罗马数字。名称按家族定义，不暗示用户之间的排名。
- 新资源位于 `/achievements/fresh/`：六张类型基础图，加 streak 4、learning 3、word 3、phrase 3、quiz 3 张目标专属图。命名以 category-target 为准，不包含材质稀有度。
- 每个等级都用独立新插画，在基础主题上增加细节，不把高级别等同于更大、更闪或更多金属。
- 原生 dialog、状态隔离、当前连续与历史收藏的边界保持不变。所有级别固定图标槽，图片不裁切。
- Profile 的基础图也映射到新类型图，但不自动接入新发奖规则。正确率单项使用新练习类型图，不混入累计答题阶梯。

## 11. 真实成就与图标接入

- 复用 `user_achievements` 表，不引入 schema migration。按用户锁串行化发奖写入，已有成就 ID 永久有效。
- 提取活动日期聚合为共享工具，个人页保持响应契约，成就基于相同北京时间日期与历史最长连续。
- 保留 GET 成就接口兼容性；支持历史补齐，但生产学习写入时主动计算并持久化成就，不再只依赖 GET。
- 写入前计算并补齐旧记录可证明的成就（不回传庆祝），写入后再计算本轮新增；忽略已存在的 ID。
- 学习分两步保存：progress 响应可能带掌握类新解锁，report 响应可能带学习/连续类新解锁。客户端把两者合并保存在 pending learning result，两个请求均成功后才展示；重试只保存尚未成功的请求。
- 统一可选响应字段 `achievement_feedback`：
  `{"newly_unlocked": Achievement[], "daily_completed": bool, "active_streak_days": int}`。
  新字段默认空/false/0，旧客户端可忽略，旧服务端无新字段时前端静默兼容。
- Review 每个项目写入可能产生成就，客户端在本轮复习结束后合并反馈；Quiz 使用结果响应；不在答题中间自动弹窗。
- 完成反馈使用新图与具体成就条件，个人页去掉显眼的设计预览入口，仍允许点收藏图查看细节。独立 demo 保留预览说明，不把演示数据变成真实记录。
- 图标源为1024正方形，实体中心留安全区，纯浅色底，输出无 alpha 的 iOS1024、PWA180/192/512/maskable与Android现有 launcher规格；生成过程不动签名与包名。
- 验证后端事务/永久收藏/时区/历史迁移/重复保存与前端部分成功重试/实际反馈/无新解锁不乱庆祝，并检查图标尺寸和平台资源。
