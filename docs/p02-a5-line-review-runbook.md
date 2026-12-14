# LINE 待對帳維運程序

適用於 PR #148 開關啟用後的 review_required。排程或綁定寫入結果無法證實時，該 LINE 使用者後續工作會等待。對帳只解除等待及留下紀錄，原事件不會再次派送。應用程式服務角色不進行人工決策。請先完成隔離演練，再由正式維運人員依發布程序操作。

## 調查

1. 建立事件單。以唯讀連線選取指定事件的稽核 ID、狀態、收件順序及工作指紋。使用參數綁定傳送事件 ID。

   ```sql
   SELECT audit_id, result, unlock_receipt_order,
          encode(sha256(convert_to(unlock_job::text,'UTF8')),'hex') AS fingerprint
   FROM public.line_audit_logs
   WHERE unlock_event_id = $1 AND result = 'review_required';
   ```

2. 在受控頁面核對該事件的綁定原子交易證據，或核對排程版本、申請 ID、受益人與專案。只查足以判斷結果的欄位。事件單保存去識別證據及審核人，避免儲存驗證碼摘要、工作內容及 LINE 使用者識別。
3. 分類為已確認生效、已確認未生效或仍不確定。若部分資料已改變或缺乏證據，保留 review_required，交由資料維運釐清。兩名人員分別核對事件單與判定後，再由有權操作者解除等待。若未生效且需重辦，讓使用者以新的正常事件重提。

## 安全解除等待

1. 使用個人維運身分、核對環境和事件單，於同一個 PostgreSQL 連線載入 [維運工作階段 SQL](sql/p02-a5-line-review-session.sql)。此 SQL 建立的是暫存函式。
2. 在交易內設定短鎖逾時，使用參數綁定執行以下查詢，四個參數為事件 ID、讀到的指紋、事件單編號、confirmed_applied 或 confirmed_not_applied。

   ```sql
   SELECT pg_temp.ikey_reconcile_line_review($1, $2, $3, $4);
   ```

3. 僅在回傳預期稽核 ID 時提交。狀態已變更、指紋不符、重複對帳或參數無效時，回滾並重新調查。核對結果為 reconciled、事件去重識別仍存在及同一使用者後續工作可前進。函式只更新當筆稽核，不重送通知或更改業務資料。
4. 若需通知使用者，依已確認結果另記一次維運通知。不要要求使用者重送可能已生效的操作。
