# DD记（ddji）

> 零费用、极简轻量、多端原生、本地优先（Local-First）的滴答清单替代应用。

完整产品与架构蓝图见 [BLUEPRINT.md](./BLUEPRINT.md)。

## 目录结构（npm workspaces）

```text
ddji/
├── packages/core        # @ddji/core：领域模型、中文 NLP + 口语规整、重复规则、中国农历/法定节假日(2025-2027)、滴答 CSV 导入、JSON/CSV/MD 导出与备份恢复、ICS 解析、LWW 同步合并 + 单元测试
├── apps/api             # @ddji/api：Cloudflare Workers (Hono) + D1 (SQLite) + Cron Triggers + Workers AI（多用户认证、邀请码、游标增量同步、SSRF 安全 ICS 代理、多渠道 Webhook 提醒、语音转写）
├── apps/web             # @ddji/web：React 19 + Vite + Tailwind v4 + Dexie（IndexedDB 本地优先）+ PWA，涵盖列表/日历/四象限/看板/番茄专注五大视图、语音速记、离线提醒调度与全键盘流
├── apps/desktop         # @ddji/desktop：Tauri v2 Windows 桌面端壳（系统托盘、Alt+Space / Ctrl+Shift+A 全局速记悬浮框、Windows 原生通知、单实例）
├── apps/android         # @ddji/android：Capacitor 7 + Kotlin Android 原生壳（AlarmManager 离线闹钟提醒、番茄专注前台服务、今日任务桌面小组件）
└── .github/workflows/   # GitHub Actions 免费云打包与 CI（CI、Windows .msi/.exe、Android .apk、Cloudflare 部署）
```

## 快速启动

```bash
# 1. 安装依赖
npm install

# 2. 运行全部自动化测试（@ddji/core + @ddji/api + @ddji/web）
npm test

# 3. 全仓类型检查与构建
npm run typecheck
npm run build

# 4. 启动前端 Web 开发服务器（仅本地 IndexedDB 即可完整使用）
npm run dev:web

# 5. 可选：启动本地 Cloudflare Workers + D1 同步 API
npm run db:migrate:local --workspace=@ddji/api
npm run dev:api
```

## 语音速记配置

在「设置 → 语音速记引擎」中选择以下任意方案（均不依赖 Google 语音服务）：
- **硅基流动 SenseVoice（推荐 · 免费）**：前往 `cloud.siliconflow.cn/account/ak` 获取免费 API Key 粘贴到设置中（仅存本机浏览器 `localStorage`，不上传云端），点击「录音测试」即可体验国内直连中文口语速记。
- **Cloudflare Workers AI（免费 Whisper）**：在 `apps/api/wrangler.toml` 开启 `[ai] binding = "AI"` 并登录云同步账号，客户端免填 Key（每日 10,000 Neurons 免费额度）。
- **自定义 OpenAI 兼容接口**：支持 Groq 免费 Whisper 或自建 Faster-Whisper / FunASR。

## 零费用云打包与部署（GitHub Actions + Cloudflare Free Tier）

1. **推送代码至 GitHub 后自动构建桌面端与 Android APK**：
   - 手动在 GitHub Actions 触发 `Build Windows Desktop (Tauri v2)` 或 `Build Android APK (Capacitor + Kotlin)`，或推送 `v*` 标签（如 `git tag v0.1.0 && git push --tags`）自动产出 Windows `.msi`/`.exe` 和 Android `.apk` 并附加到 GitHub Release。
   - Android 打包默认零费用自签/Debug 兜底；如需正式签名，可在仓库 Secrets 配置 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`。
2. **Cloudflare Workers + D1 + Pages 部署**：
   ```bash
   wrangler d1 create ddji-db
   # 将返回的 database_id 填入 apps/api/wrangler.toml
   npm run db:migrate:remote --workspace=@ddji/api
   cd apps/api
   wrangler secret put JWT_SECRET    # 至少 16 位随机字符串
   wrangler secret put INVITE_CODE   # 可选；设置后注册须填写邀请码
   npm run deploy --workspace=@ddji/api
   ```
   或直接触发 `.github/workflows/deploy-cloudflare.yml`（需配置 `CLOUDFLARE_API_TOKEN` 与 `CLOUDFLARE_ACCOUNT_ID`）。

## 快捷键

- `N`：聚焦智能速记输入框
- `Ctrl+K` / `Cmd+K`：聚焦全局搜索
- `J` / `K`（或 `↓` / `↑`）：切换选中任务
- `X` / `Space`：切换选中任务完成状态
- `Delete`：删除选中任务（支持 Toast 撤销）
- `1–7`：收集箱 / 今天 / 未来 7 天 / 日历 / 四象限 / 看板 / 番茄专注
- `?`：查看完整快捷键指南
- `Esc`：关闭任务详情、弹窗或抽屉
- `Alt+Space`（备选 `Ctrl+Shift+A`）：Windows 桌面端全局呼出速记悬浮框
