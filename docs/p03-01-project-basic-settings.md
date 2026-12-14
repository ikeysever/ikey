# P03-01 專案基本設定發布說明

PR #137 延用 #137 的表單、樣式與基本設定 GET/PATCH，接入目前 main 的專案頁及 Supabase。GET 沿用伺服器的管理權限判斷。PATCH 使用既有 Session 與來源驗證，並以單一 RPC 交易鎖住帳號、工作階段、專案與必要的成員列，重查權限後只更新名稱、說明及更新時間。操作在交易內讀回，比對成功才回傳。若回應遺失，頁面要求重新讀取，不會自動重送。

發布前先在可丟棄資料庫驗證 docs/migrations/20261214-project-basic-settings.sql，再依授權先安裝 RPC、後部署應用。此 Migration 不新增資料表或欄位。RPC 僅授權 service_role；候選無法呼叫時回傳 503。若回滾，先回滾應用並確認路由已停止使用，再以核准 SQL 移除 public.ikey_project_basic_settings_update(text,text,text,text,text)。保留已確認的專案資料。

驗收包含專案設定相關 Node 22 測試、HTTP 權限和介面失敗回復，以及雙連線降權競爭、停用帳號、撤銷 Session、失敗回滾、讀回及權限授予的 PostgreSQL 17.12 測試。用 scripts/verify-project-basic-settings-postgres.cjs 在僅限 loopback 的可丟棄資料庫 ikey_p0301_acceptance 重跑 SQL 驗收；該隔離環境另需 pg 及測試角色。

main 的全套基準有四項既有失敗，分別在 LINE 開啟訊息與序列測試接線／管理介面。候選新增兩項測試皆通過，既有失敗集合相同。依照單一功能範圍保留原測試。發布須以已處理基準失敗的整合版本重新跑 CI。
