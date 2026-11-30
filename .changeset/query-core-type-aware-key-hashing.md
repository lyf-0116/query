---
'@tanstack/query-core': minor
---

fix(query-core): hash query keys type-aware so distinct keys no longer share a cache entry

`hashKey` now encodes `undefined` values and `Date` objects with dedicated sentinels instead of dropping/serializing them like `JSON.stringify` does. Keys such as `['todos', { status: undefined }]` and `['todos', {}]` (or `[undefined]` vs `[null]`, or a `Date` vs its ISO string) previously produced the same hash, so a later-mounted query reused the earlier entry's data without running its own `queryFn`. These keys now get separate cache entries. Keys without `undefined` values, `Date` objects, or `\0`-prefixed strings hash exactly as before, so existing persisted caches for those keys stay valid; persisted entries whose keys contain `undefined`/`Date` will be re-fetched once (use the persister `buster` to invalidate them explicitly).

Matching is normalized the same way everywhere: `partialMatchKey` no longer treats an `undefined` property as a missing property, and exact filters stay consistent with the new hashes.

Additionally, `QueryCache.build` now keeps entries apart when a custom `queryKeyHashFn` maps different keys to the same hash, by namespacing the hash with the default key hash (`<hash>__<defaultHash>`). Note that this changes behavior for setups that intentionally shared one cache entry between different keys via a custom `queryKeyHashFn`.
