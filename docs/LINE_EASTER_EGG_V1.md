# iKey LINE 彩蛋 V1.0
2026-12-17 — EGG-01 E / 02 D / 03 B / 04 B / 05 E / 06 B / 07 D / 08 A / 09 A / 10 D / 11 D.
- 全部好友、起床與睡覺各一組，臺灣時間。單次、每日、平日、假日、自訂星期。
- 起床每五分鐘一次最多六次，四種確認方式；睡覺一次暖心訊息（未確認延後，不實作）。
- LINE 原生時間選擇、快捷時間、自訂文字可直接輸入（限彩蛋時間設定階段），或以「彩蛋 」開頭，避免誤攔排程申請或六位數綁定碼。
- Supabase RLS/server role only; separate reminder records, atomic claim and persistent retry key, no business table edits.
- Independent Edge worker / Cron, no Render cron paid service. Before enable: verify plan, token, quota, migrations, signed webhook and actual Rich Menu.
- Conservative provisional budget: min(100, 10% of confirmed finite monthly quota) for egg, reserve 90% for core, deny unknown quotas. Never upgrade plans. LINE quota values may be delayed; reserve cannot guarantee absolute priority over concurrent core pushes.
- Late occurrences >3 min are skipped; no burst replay after outage. Worker lease 45 sec, retry identical delivery ID. A cancellation cannot retract a message already accepted/in flight.
- Set IKEY_EGG_ENABLED=true only after worker setup; IKEY_EGG_WORKER_PROVISION=true (independent of the UI flag) transfers current server token to Supabase Vault through service-role-only RPC, not logs or Git. Disable provisioning after success; rotate on token change. Cron must be scheduled only after validation. Rollback: disable feature flag, unschedule ikey-egg-v1, remove Vault token if needed; do not alter core LINE token.
- Existing rich menu is managed separately; command 「彩蛋」 or postback ikey_egg:home routes to new entry. A native clickable Quick Reply is appended to existing menu replies when the feature is enabled, preserving other items and LINE's 13-item limit. Existing graphical menu must be inspected and updated without replacing unrelated buttons.
- Current stage: development branch. Tests, production schema, cron, edge deployment, quota and live LINE delivery not yet verified.
