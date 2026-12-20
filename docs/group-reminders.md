# LINE group reminders (Asia/Taipei)
- Explicit @iKey command in group only, not a private account action.
- Examples: @iKey 提醒我們 12/21 晚上九點 上線討論; @iKey 提醒 每天 08:30 開會; @iKey 提醒 每週一 19:00 討論.
- @iKey 查詢提醒; @iKey 修改提醒 UUID 日期 時間 內容; @iKey 取消提醒 UUID.
- Group members can list their group; only creators can modify/cancel pending or failed reminders. Maximum 15 active/failed reminders per group; no implicit date/time guess for invalid dates.
- Replies use reply tokens only; one push per due group batch, with persistent retry key, 3 attempts at most, 1-hour quota backoff. LINE acceptance does not confirm device delivery.
- Apply migration only after isolated DB fixture and app CI pass. Then verify the existing signed Web Push cron calls /api/web-push/internal/tick; enable IKEY_LINE_GROUP_REMINDERS=true only after migration and deployment. Disable flag for rollback. No personal Web Push or unlock fallback.
- Terminal logs use a batch UUID, status and result only; no LINE group IDs or message content. Failed reminders remain visible in group list for manual rescheduling.
