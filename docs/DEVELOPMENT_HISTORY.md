# iKey 開發歷程紀錄

> 本檔記錄已確認的程式變更、設計決策、部署與待驗證事項。新增紀錄採追加方式，不以推測取代測試結果。

## 2026-10-26｜超級管理員頁面（第一階段）

### 需求與決策
- 使用者選擇方案 A：先新增側邊欄入口與獨立頁面，管理功能後續討論。
- 保留 iKey 3.1 深藍科技風格與既有首頁、我的專案、帳號管理及登出流程。
- 不新增資料庫表格、不新增管理 API，也不變更登入或權限模型。
- 安全限制：目前頁面僅為佔位介面，尚未實作超級管理員專屬的伺服器端授權，不能視為受保護的管理功能。

### 程式變更
- GitHub 儲存庫：`ikeysever/ikey`
- 開發分支：`feature/super-admin-page-staging`
- PR：https://github.com/ikeysever/ikey/pull/77
- 合併至 `main` 的 Commit：`757c79ce0c54e2549eb1c338271cc374db0eb502`
- 修改：`public/home.html`、`public/projects.html`、`public/account.html`（加入超級管理員側邊欄連結）。
- 新增：`public/super-admin.html`（管理控制台準備中佔位頁面）。

### 問題定位與部署
- 使用者截圖顯示正式網站側邊欄未出現「超級管理員」。
- Render 服務：`ikey`，服務 ID `srv-db1jeuk9v7es73fs5n2g`，工作區 `My Workspace`。
- 查明 Render `autoDeploy=no`，`autoDeployTrigger=off`；當時正式部署版本為 `0cdc805e6cff600623eec062ee2aa511b9ed25a7`，落後於 GitHub `main`。
- 使用者確認工作區後，於 2026-10-26 觸發一次手動部署，部署 ID：`dep-dbfeimlg1s2s73fgs1q0`，目標 Commit：`757c79ce0c54e2549eb1c338271cc374db0eb502`。
- 最近一次查詢結果：`update_in_progress`。**尚未確認 Live**，不得記成部署成功。
- 保留原本手動部署設定，未修改環境變數與資料庫。

### 待驗證與後續
1. 確認 Render 部署狀態轉為 `live`，且 Commit 符合目標。
2. 檢查正式網站 `/home.html`、`/projects.html`、`/account.html` 側邊欄入口。
3. 檢查 `/super-admin.html` 及手機／桌面導覽、登出功能。
4. 注意既有 Service Worker 可能快取舊頁面；若 Render 已更新但畫面未變，需驗證快取版本。
5. 後續另行討論超級管理員可見性與後端權限驗證，完成前不提供敏感管理操作。

### 記錄原則
後續每次重大修改都補上日期、需求、設計決策、檔案路徑、PR／Commit、測試與部署狀態、已知限制、待辦與交接資訊；以可核對的事實為準。

## 2026-11-06｜iBOX 專案裝置管理：第一階段唯讀串接（staging）

### 範圍與決策
- 新版實體設備為 iBOX（電池、ESP32、電子鎖），透過 Wi-Fi/HTTPS 主動連接既有 Render；GAS/Google Sheets 仍是資料後端。大型鑰匙櫃、RFID、指紋不再是必要功能。
- 本次只建立專案裝置清單的安全唯讀路徑；不提供綁定、指令建立、實際開鎖，也不部署正式環境。
- 跨主線：M1 網站、M2 Render、M4 GAS/Sheets、M6 安全與測試。此階段僅有 staging 實作證據，正式驗收進度尚不加分。

### 實作與追蹤
- 分支：`feature/ibox-project-device-read-staging`，PR #100（Draft）。
- `server.js`：新增 `GET /api/projects/:projectId/devices`，需要登入並核對專案建立者；從 Devices 讀取 project_id 對應記錄，僅回傳安全欄位，連線狀態固定標為 unverified、control_ready=false。當 GAS schema 未就緒、結果截斷或存取失敗時拒絕回傳假清單。
- `public/project-devices.js`：使用專案裝置 API 顯示經後端讀取的卡片；錯誤時明確顯示不可驗證。
- `test/ibox-project-inventory.test.js`：新增靜態安全與接線測試。
- 首次 CI 的 npm test 失敗，原因為既有 `test/project-subpages-api.test.js` 禁止專案裝置 API 的舊假設；已調整為驗證新 API 並重新觸發 CI。

### 待驗證與下一步
1. 確認最新 PR CI 成功；失敗則查 log 修正。
2. 核實正式 GAS Devices schema 是否包含 project_id、device_name、status，以及 db.select 的過濾語義。未核實前不得宣稱可讀取正式裝置。
3. 完成安全的出廠憑證驗證、專案綁定及裝置心跳，再逐步串接既有指令生命週期。
4. 未修改 main、未部署 Render/GAS、未啟用實體電子鎖。


## 2026-11-09｜LINE 方案 B — 持久化契約與 Mock 測試（PR #117）

### 問題與需求
- LINE Developers 的簽名空 events Verify 已通過，但真實文字事件仍維持 503；沒有可安全使用的 GAS 原子綁定交易。
- 使用者既有 Gen3 Session 必須維持原樣；LINE userId 不得代替 iKey user_id 或給予額外權限。
- 驗證碼使用既有 8 位格式 IK-XXXX-XXXX、HMAC 摘要及五分鐘效期。

### 盤點與設計演進
- 讀取 PR #117、Render LINE ingress、Gen3 session、GAS 20261109 十檔來源快照及 Google Docs。GAS 快照為 V14 diagnostic candidate，**尚未與正式 GAS editor 確認相符**，因此先禁止部署。
- 原先狀態：`lib/line-code-binding.js` 只有純函式與 fail-closed `ready`；沒有 durable store。
- 新方案：不更動現有 Webhook / 登入路由；先定義獨立 GAS action allowlist、獨立挑戰與事件去重表 schema、序列化 Mock 模型。採分離模組，避免與其他 PR 並行修改 `server.js`。
- 風險：Google Sheets 的 LockService 可序列化腳本執行，但多筆 Sheet 寫入**不是 ACID 交易**。正式上線前需 fault injection、idempotent reconciliation 與共用 rate limiting。不得只靠 HMAC 防線上猜碼。
- `iKey_DeviceAuth_Verify.gs` 與 `iKey_DeviceAuth_Lookup.gs` 仍缺失，不推測內容。

### 本次新增檔案
- `docs/line-binding-staging-storage-contract-20261109.md`: Schema、action、競爭處理與啟用門檻。
- `lib/line-binding-mock-store.js`: **測試專用**（不具正式持久化能力）的序列化 Mock。
- `lib/line-binding-transport.js`: 嚴格 allowlist 的未啟用 GAS action transport。
- `test/line-binding-storage-mock.test.js`: 五分鐘到期、重新發碼、去重、競爭、身分唯一性與 fail-closed 測試。

### 測試與除錯
- CI 在較早提交 `fd0a48f5138a6b47fa3e0ecbec103099813ed115` 的 `npm test`：**74 項、64 通過、10 失敗**；包含 UI/專案測試，以及 `line-ingress.test.js` 的預期 503/實際 200 差異。此結果不能視為本次 LINE 更動已通過整體回歸。
- 新增的 Mock 測試在 CI 輸出中至少可確認首項通過；完整單檔測試及最新提交的完整回歸仍待確認。
- 測試或部署若無證據，維持「待確認」，不宣稱已成功。
- 無正式資料庫修改、無正式服務部署、無 PR 合併。

### 下一步
1. 確認 PR #117 最新 CI 結果，取得失敗工作日誌，區分既有跨分支衝突與本次新增測試失敗。
2. 比對正式 GAS editor 及缺失的兩檔，建立隔離 staging Apps Script 與 staging 試算表。
3. 實作 GAS lock/唯一性/去重/限速及跨列故障復原，再以 Mock + staging fault-injection 完整驗證。
4. 維持原有 API 503，完成真實 signed webhook + Session 端到端測試後再提出啟用建議。

## 2026-11-09 — LINE v2 implementation, offline verification and release authorization

- Requirements: user Architecture Handoff V1.0; explicit Q06 amendment: five failures per LINE in rolling 15 minutes, blocked 15 minutes from fifth failure; reissue cannot clear block.
- User authorized development branch writes/commits first, then explicitly authorized main merge and deployments without further approval. User subsequently prohibited further GAS editor use. GitHub snapshot is the authorized source baseline, not proof of deployed GAS equivalence.
- Implemented: six-digit keyed challenges, appended existing-table schema, shared GAS/Node domain, lock + intent + verified row writes, ambiguous-state fences, durable rates and uniqueness; signed scoped GAS transport; Session-bound status/create/unbind, fresh password/hash recheck and CSRF; one-attempt notifications; read-only masked admin API; countdown/reissue/polling/unbind frontend.
- Changed source groups: server.js; gen3-auth/sheets-store.js; lib/line-*; public/account.html and account-line.js; gas/line-binding-{domain,v2}.gs; candidate snapshot doPost. Exact files are in the associated commit. Original snapshot retained in ancestor 1db89cc70558a4c7dc71516c744359c6b8da7024.
- No new challenge/event tables, no OAuth, no auto-retry queue. Original login, Session semantics, admin mutations and ESP32 functionality unchanged.
- Baseline tested independently from clean original worktree: 74 / 64 pass / 10 fail. LINE test corrected for signed empty probe 200. Nine stale existing test assertions updated to current main behavior (strict authenticated guard, callback semicolon, removed cards/forms/routes, asset version, cache.put and inventory names/order). No production UI/control features changed to make those old assertions pass.
- Final offline full suite: 92 / 92 pass; LINE subset 32 / 32 pass. Runtime Node v24.22.1. Actual GAS adapter executed in VM using fake Sheets; concurrency and write-fault tests use exclusive test queue, not actual GAS service. Browser-state tests use simulated DOM/timers, not rendered-layout acceptance.
- Debugging: fixed collision retry being counted as cooldown, pending duplicate being treated as completed, partial reissue/consume fencing, unknown-state UI mutation enabling, notification receipt scope, CSRF non-ASCII length handling and late polling response invalidation.
- Security: no credentials or raw codes in Git/logs; keyed digests and source pseudonyms, exact signed payload with 60-second freshness; separate secrets required at activation. Test-only literal secrets are synthetic.
- Release remains feature-gated OFF pending actual GAS/schema deployment, complete source/backup/restore validation and real LINE acceptance. Read-only Actions capability check may inspect existing clasp access; it never pushes GAS, executes business functions or logs source.
- At this entry's creation: no live Sheets/GAS/LINE settings modified; no formal backup/restore/live acceptance performed. Deployment result and exact commit/deploy IDs must be recorded after verification, never inferred from test results.


### 2026-11-09 16:00（Asia/Taipei）— 合併與關閉功能部署結果
- Implementation commit: 5e292c9eab0da6075f47db82185a98b0a3630a95; PR #117 merged; main merge commit: e8d218a6a382a44765506a86c5dfed6c8fe60ef7.
- GitHub CI on implementation commit: all executable checks passed; PR-context GAS capability job skipped by design. Push-context capability job completed and reported GAS_ACCESS_UNAVAILABLE because IKEY_CLASPRC_JSON is not configured. No clasp push or GAS code execution occurred. Main commit checks also passed.
- Render deployment: dep-dbonqotg1s2s73fq293g; exact deployed commit e8d218a6a382a44765506a86c5dfed6c8fe60ef7; live at 2026-11-09 16:00:04 Asia/Taipei. Updating only IKEY_LINE_BINDING_ENABLED=false merged with existing variables and automatically triggered this deployment; no duplicate trigger was sent. Auto-deploy remains off.
- Post-deploy HTTP read checks: /ping 200; /api/health 200; /api/auth/status 200 with ready/enabled/registration true; unauthenticated /api/line/status 401; /account.html 200 containing the new LINE form. These are readiness/smoke checks, not actual login, device execution or live LINE acceptance.
- Formal state: Node code deployed with LINE binding explicitly OFF. Live GAS, Sheets, LINE console and existing bindings were not modified. No full formal database/GAS backup or restoration was performed because this release did not mutate those systems. Prior Render commit retained for rollback: 9b33d6ce72426e05a65f13add1a28a011e35b31b.
- Blocker: no configured non-editor GAS credential. Real schema/secret/GAS deployment and designated-account LINE end-to-end tests remain outstanding. Do not describe this deployment as a working LINE binding launch. User requested no GAS editor use and no further per-step approval; continue only through an authenticated non-editor channel when available.
- This follow-up is documentation only; it does not require another Render deployment.

## 2026-11-16 LINE 排程申請完整流程

延續 PR #133 與既有 LINE Webhook。新增常用專案設定、單台 iBOX 選擇、彈性時間輸入、時間確認、原因、總確認、修改、取消與本人申請查詢。每步重新讀取啟用專案與資格。既有 line_bindings 增加 JSON 對話狀態、版本及常用清單欄位，避免服務重啟遺失草稿。選單有效 30 分鐘，舊版本按鈕拒絕操作。申請以固定 UUID 與版本條件更新防重複送出，可恢復不確定的寫入結果。

永久申請沿用既有起訖時間資料結構，結束值使用 9999-12-31T23:59:59Z，網站與 LINE 顯示為永久，沿用既有 pending/approved 審核。未新增服務或重建專案資料。完整本機測試 113 項通過。

## 2026-11-16 LINE 選項區分與指定裝置開鎖入口

專案、常用專案與裝置選取改用深藍實心中尺寸按鈕；追蹤、返回、翻頁、修改與取消等操作使用灰色文字小尺寸按鈕，頁尾採淺灰底，讓選取目標與操作在顏色及外形上有別。

輸入「打開 裝置編號」會直接檢查指定裝置，支援小寫及全形英數，先顯示處理中文字。沿用 LINE 綁定、啟用帳號、啟用專案、專案成員與有效核准時段；排除已刪除裝置及綁定。此命令不消耗排程草稿，也不受開鎖選單前八台的顯示上限影響。讀取結果不完整時停止驗證。

限制：既有 LINE 與網站實體開鎖後端仍未啟用；這次只接入指定裝置的資格檢查與結果提示，不建立實體控制指令、不宣稱開鎖成功。新增外觀契約及直接開鎖入口測試，涵蓋未綁定、已刪除、未授權、有效與過期時段及草稿保留。部署與手機端實測狀態需另外確認。

## 2026-12-14｜P02-A2 回歸驗收更新

- 六個 PR #144 Actions 工作流程的測試日誌顯示，五套全量工作命中同三項失敗，序列測試工作只命中接線斷言。
- LINE 歷史測試自 9c5a805 沿用資格確認文案。e419250 將文字與選單接到同一後端，40022bc 共用序列指令派送，513ea74 明確區分測試指令入列與實體開鎖。驗收改為核對實際待處理指令、權限拒絕與過期選單不入列，並保留排程草稿。
- 序列指令開關移至共用派送模組後，改驗證路由守衛接線、兩個開關的行為及來源拒絕。測試僅用合成資料和 Mock。
- Webhook 仍同步等待整批事件。相同事件若沒有 LINE 重送標記，選單服務尚缺持久化事件去重。實際上線前仍需確定整批時限與事件去重、通知及故障復原契約。

## 2026-12-14｜P02-A3 LINE 開啟事件持久化候選

- 保留既有 LINE webhook、專案開啟權限服務、LINE 稽核表及序列測試指令表。新增稽核事件欄位與三個服務端 RPC。直接「打開」和開啟選單送出，在候選開關啟用時先持久化收件。
- 使用 webhookEventId 唯一索引、資料庫租約及可重建的指令 ID。收件只保存必要欄位。工作程序重新查權限與 45 秒時效，已入列結果及待通知訊息可在程序重啟後辨識。結果通知使用穩定的 LINE 重試鍵。
- 本機隔離與 SQL 驗證使用合成資料。尚未驗證正式 Supabase 欄位、索引部署與多實例壓力。其他 LINE 事件及混合批次仍走同步流程，整批兩秒上限仍待解決。
- 遷移與回滾限制見 docs/line-unlock-webhook-release.md。

## 2026-12-14｜P02-A4 整合與發布驗收

- 以 GitHub／Render 4d1c7ca 為整合基準，依序套用 #145、#144、#147 增量。#146 僅用於辨識增量。合併轉接器 allowlist 時保留 main 的序列取消 RPC。以管理頁行為驗收取代依賴舊 DOM handler 拼法的斷言。
- 正式 Supabase 僅讀取系統目錄，確認既有 text 稽核欄位、RLS 與服務角色權限。新增受限時的交易式建索引與保留稽核資料的回滾候選。
- 簽名混合測試涵蓋開啟送出、綁定、排程、追蹤、查詢和變更後的通知行為。同步讀取有 190 ms 延遲時，混合批次約 3.24 秒。兩秒全域發布門檻未通過，相關待辦保留於發布清單。
- PostgreSQL 17.12 本機真實多連線完成 64 次重複收件、12 Worker 競爭與 12 次同指令入列檢查，保留一筆收件及一筆指令。20,000 筆合成歷史稽核的 Migration 約 8 ms，競爭鎖約 3.13 秒安全中止。角色拒絕、租約接管及排空後的保留式回滾均通過。
- 驗收期間 main 再前進至 a1ca683，加入管理員心跳刷新與 API 監控。整合其增量後，將 UI 驗收的執行範圍縮到指令按鈕，讓新增心跳計時器不影響指令驗收。新版監控程式與取消路徑保留。

## 2026-12-14｜P02-A4.1 混合 LINE Webhook 驗收

- 從 PR #148 的 b10049a 接續並納入 main cc48a7b。保留正式監控、裝置狀態與序列指令文案。延用同一個 Webhook、稽核表、三個 RPC、Worker 租約、冪等指令及通知復原。
- 開關啟用時，混合 LINE 文字、開啟與排程按鈕事件一次持久化收件，回應只代表收件。用戶依資料庫收件序號處理，同一批保留事件順序。不同用戶可由不同 Worker 並行。晚到或重送的外部事件以實際收件順序為準，保留既有過期選單與權限檢查。
- 綁定碼只保存 HMAC 摘要，回覆令牌不入庫。通知沿用持久化結果及固定推播重試鍵，隔離測試覆蓋等待超過 60 秒後的通知。開啟保有 45 秒時效，其他工作候選上限 10 分鐘，通知保留一小時。
- 排程與綁定寫入前保存租約下的寫入標記。寫入結果無法確認時轉 review_required，保留狀態並暫停同使用者後續工作，避免盲目重送。這類結果仍需人工對帳。既知寫入與通知檢查點分離。
- Node 22 隔離回歸 146/146。對收件 RPC 施加 190 ms 延遲，1、9、49、100 筆混合批次各約 210、202、205、203 ms。這些是收件延遲，獨立於業務處理完成時間。
- PostgreSQL 17.12 隔離實測通過：保留排序、獨立使用者並行、寫入標記與待對帳隔離；64 次重送、12 個 Worker、12 次入列、角色限制、遷移重跑與回滾均通過。20,000 筆合成資料的索引遷移約 15 ms，競爭鎖在約 3.03 秒中止。

## 2026-12-14｜P02-A5 發布驗收與 P03 開始

- PR #148 以 cc48a7b 為正式基準。Node 22 全套 146/146，新增人工對帳手冊及有狀態、指紋、工單檢查的暫存工作階段 SQL。
- 本機 PostgreSQL 雙 Worker 隔離運行 75 秒，180 個不同事件均重送一次，Mock 只接受 180 個不同通知鍵。測試包括收件故障、回應遺失、Worker 替換、租約接管與排空，尖峰 18、結束 0。候選差異未發現常見機密格式。
- 正式測試帳號的 LINE 送達與配額、跨日 Worker 負載仍待發布操作確認。P03 專案設定、邀請歷史、借還、管理員復原清冊獨立保存，分別延續 #137、#119、#131、#138。
