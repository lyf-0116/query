---
'@tanstack/query-core': patch
'@tanstack/query-devtools': patch
---

Fix `gcTime` updates so a cached query or mutation always uses the `gcTime` from the options applied last, instead of keeping the longest value it had previously seen.

Previously, shortening `gcTime` (for example from five minutes to thirty seconds) had no effect on an entry that was already waiting to be garbage collected, switching to `Infinity` did not cancel the pending removal timer, and re-applying options without `gcTime` could not restore the default five-minute window. The pending GC timer is now re-armed whenever `gcTime` changes while the entry is scheduled for removal, so runtime option changes take effect at once. Use the same `gcTime` (for example through shared `queryOptions`) for every entry that reads the same key.

The devtools no longer pass `gcTime: -1` when triggering the loading state, which the new last-applied semantics would otherwise treat as an invalid timeout.
