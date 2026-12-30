# DD记（ddji）产品与技术架构共识文档

> 由 `/grill-me` 需求与架构访谈确认（2026-12-29），项目目录：`E:\work\projects\ddji`。

## 1. 产品定位与核心目标
- **产品名称**：DD记（slug: `ddji`，包名建议 `com.ddji.app`）
- **定位**：一款**全程零费用、极简轻量、多端原生、本地优先（Local-First）**的滴答清单替代软件。
- **目标平台**：
  - **Windows 桌面端**（Tauri v2）
  - **Android App**（Capacitor + 原生 Kotlin 扩展，直接自签/云打包 APK，零商店费用）
  - **Web 端**（Cloudflare Pages 静态托管 + PWA）

## 2. 功能边界（保留 vs 砍掉）
### 保留的核心模块
1. **基础待办核心**：收集箱、自定义清单、子任务/检查项、优先级（P0–P3）、标签、截止时间、重复规则（每日/工作日/每周/每月/每年）、Markdown 备注。
2. **中文自然语言日期解析（NLP）**：输入如「明天下午3点 开会 #工作 !高」「每周一 9:30 交周报」自动提取日期、时间块、重复规则、优先级、标签与清单，并实时高亮预览。
3. **日历视图与时间块排期**：月 / 周 / 日视图 + 任务拖拽到时间轴排期；内置轻量中国农历与法定节假日/调休标记；支持可选只读 ICS 日历订阅链接（不做双向 Google/CalDAV 同步）。
4. **四象限视图（艾森豪威尔矩阵）**：按重要/紧急四宫格查看，支持拖拽快速调整优先级。
5. **看板视图（Kanban）**：清单内按分组列拖拽推进任务阶段。
6. **番茄专注计时**：番茄钟 + 正计时双模式，绑定任务记录专注时长与历史统计。
7. **数据迁移与开放性**：一键导入**滴答清单官方 CSV 备份**；随时全量导出 **JSON / CSV / Markdown**。

### 主动砍掉的重功能
- 习惯打卡、长文笔记清单、多人协作/共享清单、社区/成就积分、广告/小红点/会员弹窗。

### 视觉与“轻量感”原则
- 极简清爽风（Things 3 / Linear 的留白克制 + 滴答经典三栏效率布局）。
- **模块化一键开关**：日历、四象限、看板、番茄专注均可在设置里按需隐藏，不用的功能零干扰。
- 支持浅色 / 深色 / 跟随系统主题，支持全键盘流快捷键。

## 3. 原生能力与提醒机制
- **本地定时通知**：Windows 原生系统通知 + Android `AlarmManager` 闹钟级定时通知（离线生效，不依赖谷歌 FCM）。
- **Windows 桌面增强**：系统托盘常驻 + 全局快捷键速记悬浮框（默认 `Alt+Space` / `Ctrl+Shift+A`）。
- **Android 原生增强**：
  - 手机桌面小组件（AppWidget：展示今日任务、勾选完成、快捷新建）。
  - 番茄专注前台服务（Foreground Service：后台/锁屏持续计时，到点震动/响铃提醒）。
- **Web 与服务端推送**：Web 浏览器通知 + Cloudflare Cron Triggers 定时扫描到期提醒，支持推送到**企业微信 / 飞书 / Telegram / Bark / 邮件**。

## 4. 技术架构与零费用方案
- **Monorepo 结构**（npm workspaces，位于 `E:\work\projects\ddji`）：
  - `packages/core`：纯 TypeScript 平台无关核心（数据模型、中文 NLP、重复规则计算、中国农历/节假日、滴答 CSV 解析器、JSON/CSV/Markdown 导出器、ICS 解析器 + 单元测试）。
  - `apps/api`：**Cloudflare Workers（Hono）+ D1（SQLite）+ Cron Triggers**：
    - **完整多用户体系**：多账号注册/登录、PBKDF2 密码哈希、JWT + Refresh Token、`user_id` 严格数据隔离、支持环境变量配置**可选邀请码**控制注册（便于家人朋友共用）。
    - 基于游标（`cursor / updated_at`）的增量双向同步接口 + 软删除 `deleted_at` + LWW 冲突解决。
    - 只读 ICS 代理接口（避免浏览器 CORS）与 Cron 定时 Webhook 提醒调度。
  - `apps/web`：**React + TypeScript + Vite + Tailwind CSS + Dexie（IndexedDB）** 本地优先前端（三端共享 ~95% UI 与同步引擎）。
  - `apps/desktop`：**Tauri v2** Windows 桌面端壳（系统托盘、全局快捷键速记窗、原生通知）。
  - `apps/android`：**Capacitor** Android 原生壳（对接标准 Gradle/Kotlin 项目实现闹钟通知、后台番茄钟与桌面小组件）。
- **打包交付方式**：由于本机目前仅安装 Node.js 与 Git（未装 Rust / Android SDK），采用 **GitHub Actions 免费云打包**自动产出 Windows `.msi`/`.exe` 和 Android `.apk`。

## 5. 分阶段交付路线
1. **Phase 1（优先立刻落地）**：Monorepo 骨架 + `packages/core`（含完整单元测试）+ `apps/api`（Cloudflare Workers + D1 多用户认证/邀请码/增量同步/ICS代理/Cron Webhook）+ `apps/web`（本地优先 Dexie 存储 + 全部 5 大视图 + 滴答 CSV 导入导出 + 模块开关与主题）并实测跑通。
2. **Phase 2**：接入 `apps/desktop`（Tauri v2 Windows 托盘 + 全局快捷键速记 + 系统通知）与 GitHub Actions Windows 自动打包流水线。
3. **Phase 3**：接入 `apps/android`（Capacitor + Kotlin 闹钟提醒、后台番茄前台服务、Android 桌面小组件）与 GitHub Actions Android APK 自动打包流水线。
