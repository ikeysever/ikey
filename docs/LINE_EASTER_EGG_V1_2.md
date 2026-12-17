# iKey 彩蛋 V1.2
- Unified home and reminder management, single Flex card with status and next occurrence for wake/sleep; existing manage postback remains compatible.
- Explicit cancel at each setup stage, no change to saved reminders; stale/failed interactions provide a recovery action.
- Native LINE datetime picker dismissal does not send a webhook; provide explicit cancel or select again on the original card. Do not claim a server callback on dismissal.
- Suppress loading indicator for explicit egg controls; no claim that this was the sole cause of observed cancellation issue.
