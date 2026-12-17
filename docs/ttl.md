# ttl module

`soroban_testkit::ttl` reads storage TTLs and simulates expiry, so missing TTL bumps show up as failing tests.

## API overview

The ttl module provides the following key functions:

- **`env.ttl_of(&contract, storage_kind, key)`** — Reads the current TTL (in ledger entries) for a storage entry. Panics if the entry is missing or already expired.
- **`env.assert_bumps_ttl(&contract, storage_kind, key, closure)`** — Asserts that the closure extends the TTL for the given entry. Fails if the TTL does not increase.
- **`env.assert_survives_expiry(storage_kind, closure)`** — Advances the ledger past `max_entry_ttl` first, then asserts that the closure handles expired data gracefully (no panics or unwraps on missing values).
- **`env.expire(storage_kind)`** — Advances the ledger one entry past the environment's current `max_entry_ttl`, expiring all storage entries of all kinds. The kind argument documents intent but does not filter expiry.

**Storage kinds:**
- `StorageKind::Persistent` — Long-lived contract state (default TTL: 4,294,967 ledger entries, ~6 months).
- `StorageKind::Temporary` — Short-lived state requiring frequent TTL extension (default TTL: 2,629,743 ledger entries, ~100 days).
- `StorageKind::Instance` — Single TTL per contract, ignores specific keys.

TTL values come from the test ledger configuration rather than hardcoded constants in the module. The figures above are rules of thumb; read the actual value with `ttl_of` before asserting on it.

## Runnable example

Put this in a test file of your contract crate (for example `tests/ttl.rs`), with `soroban-testkit` as a dev-dependency, then run `cargo test`:

```rust
use soroban_sdk::symbol_short;
use soroban_testkit::core::TestEnv;
use soroban_testkit::ttl::StorageKind;

#[test]
fn test_ttl_bump_on_read() {
    let env = TestEnv::new();
    
    // Register contract and set persistent data
    let id = env.env().register(Store, ());
    let client = StoreClient::new(env.env(), &id);
    client.set(&symbol_short!("balance"), &1000);
    
    // Read initial TTL
    let ttl_before = env.ttl_of(&id, StorageKind::Persistent, symbol_short!("balance"));
    
    // Assert that reading the balance extends the TTL
    env.assert_bumps_ttl(&id, StorageKind::Persistent, symbol_short!("balance"), || {
        let _ = client.get(&symbol_short!("balance"));
    });
}

#[test]
fn test_contract_handles_expiry_gracefully() {
    let env = TestEnv::new();
    let id = env.env().register(Store, ());
    let client = StoreClient::new(env.env(), &id);
    client.set(&symbol_short!("config"), &42);
    
    // Assert that the contract handles expired temporary storage without panicking
    env.assert_survives_expiry(StorageKind::Temporary, || {
        let result = client.get_config_or_default(&symbol_short!("config"));
        // Result should be a default value, not a panic
        assert_eq!(result, 0);
    });
}
```

## Common failure modes

- **`ttl_of` panics** — The entry does not exist or has already expired (it returns a `u32`, never `None`). Write it first, and always read the TTL before calling `expire()` or advancing the ledger too far. Check that the storage kind matches where the data was written.

- **`expected the call to extend the TTL beyond X, but it was Y afterward`** — The closure did not call a function that extends the TTL (like `extend_ttl` or a contract function that accesses the entry). Alternatively, the entry's TTL was already above the threshold, so nothing changed. Verify that your contract client is calling the right method.

- **`expected the contract to survive ... expiry gracefully, but it panicked`** — The contract read an expired entry with `.unwrap()` or other panic operations on missing values. Use `get(...).unwrap_or(default)`, `has(key)`, or `Option` patterns to handle missing data. Never assume a storage entry still exists after expiry.

- **Different TTL values for `Persistent` vs. `Temporary`** — `StorageKind::Persistent` has a much longer default TTL (~6 months) than `Temporary` (~100 days). Tests for temporary storage will expire much faster. Use the correct `StorageKind` in your test.

- **`expire(kind)` ignores the storage kind** — It reads `max_entry_ttl` from the environment's current ledger info at runtime and advances one ledger past it, which expires every entry of every kind. Use it to test expiry of all storage types at once. The kind argument only documents intent; it does not filter expiry.

- **Key argument ignored for `StorageKind::Instance`** — Instance storage has one TTL per contract, not one per key. Any key argument returns the same TTL. If you need per-key lifetimes, use `StorageKind::Persistent` or `Temporary` instead.

## Common pitfalls

- **TTLs are ledger counts, not seconds.** Advancing 10 ledgers lowers `ttl_of` by exactly 10. Convert time-based expectations to ledgers before asserting.
- **A read is not a bump.** `assert_bumps_ttl` fails when the closure only reads an entry, or when the entry was already at the network's `max_entry_ttl` so there was no headroom to extend. Call the contract path that actually extends the TTL.
- **Do not pre-expire for `assert_survives_expiry`.** The helper calls `expire(kind)` itself and then runs the closure; advancing first gives a false pass on an already-empty store.
- **`expire(kind)` expires every kind.** Pass whichever `StorageKind` documents your intent, but expect persistent, temporary, and instance entries to be gone afterwards. Check individual headroom with `ttl_of` first if it matters.
- **Register and write before reading.** `ttl_of` panics for a missing or expired entry. Inside expiry closures, use `get(...).unwrap_or(default)`, `has(key)`, or `Option` handling instead of `.unwrap()`.

## Visualizing the last live ledger of a storage entry (#557)

`env.ttl_of(&contract, kind, key)` counts the ledgers remaining **excluding** the current ledger. Soroban keeps an entry live while `live_until_ledger >= current_sequence`, so an entry stays readable at `ttl_of == 0` (**its last live ledger**) and only expires on the very next ledger (`live_until_ledger + 1`).

### Ledger-by-ledger visibility (`StorageKind::Temporary`)

Suppose a temporary key is written at sequence `S` with initial `initial_ttl = env.ttl_of(&id, StorageKind::Temporary, key)` (so `live_until = S + initial_ttl`):

| Position relative to expiry | Ledger sequence | `ttl_of` / `ttl_status` | Visibility (`read`) | Matching assertion |
| --- | --- | --- | --- | --- |
| Start (write) | `S` | `Active(initial_ttl)` | Readable | `assert_eq!(env.ttl_of(...), initial_ttl)` |
| Immediately before boundary | `S + initial_ttl - 1` | `Active(1)` | Readable | `assert_eq!(env.ttl_status(...), EntryTtlStatus::Active(1))` |
| **At** last live ledger | `S + initial_ttl` | `Active(0)` | **Readable** (last live) | `assert_eq!(env.ttl_status(...), EntryTtlStatus::Active(0))` |
| **After** expiry boundary | `S + initial_ttl + 1` | `EntryTtlStatus::Missing` | **Expired / deleted** | `assert_eq!(env.ttl_status(...), EntryTtlStatus::Missing)` |

```rust
use soroban_sdk::symbol_short;
use soroban_testkit::core::TestEnv;
use soroban_testkit::ttl::{EntryTtlStatus, StorageKind};

#[test]
fn temporary_entry_visibility_around_last_live_ledger() {
    let env = TestEnv::new();
    let id = env.env().register(Store, ());
    let client = StoreClient::new(env.env(), &id);
    let key = symbol_short!("temp");
    client.set_temp(&key, &42);

    let initial_ttl = env.ttl_of(&id, StorageKind::Temporary, key.clone());

    // Immediately before expiry boundary: 1 ledger remains (`ttl_of == 1`).
    env.advance_ledgers(initial_ttl - 1);
    assert_eq!(env.ttl_status(&id, StorageKind::Temporary, key.clone()), EntryTtlStatus::Active(1));
    assert_eq!(client.get_temp(&key), Some(42));

    // At the last live ledger: `ttl_of == 0`, entry is still readable.
    env.advance_ledgers(1);
    assert_eq!(env.ttl_status(&id, StorageKind::Temporary, key.clone()), EntryTtlStatus::Active(0));
    assert_eq!(client.get_temp(&key), Some(42));

    // One ledger past the boundary: temporary entry is deleted cleanly.
    env.advance_ledgers(1);
    assert_eq!(env.ttl_status(&id, StorageKind::Temporary, key.clone()), EntryTtlStatus::Missing);
    assert_eq!(client.get_temp(&key), None);
}
```

> **Regression check (before vs. after):** Advancing by `initial_ttl` ledgers and expecting expiry immediately triggers a false failure because `ttl_of == 0` is still live; advance to `initial_ttl + 1` for post-expiry checks or assert `Active(0)` right on the boundary.

## Comparing temporary and persistent storage expiry (#558)

Writing a `StorageKind::Temporary` entry and a `StorageKind::Persistent` entry on the same ledger starts them with different default TTLs and completely different post-expiry recovery semantics: temporary storage is permanently deleted at expiry, whereas persistent storage is archived and can be restored.

### Ledger-by-ledger comparison (started at ledger `S`)

Suppose `tmp_ttl < pers_ttl` at ledger `S`:

| Checkpoint | Ledger advance from `S` | `Temporary` (`tmp_key`) | `Persistent` (`pers_key`) | Recovery semantics |
| --- | --- | --- | --- | --- |
| Start (both written) | `+0` | `Active(tmp_ttl)` | `Active(pers_ttl)` | Both readable |
| After temporary expiry | `+(tmp_ttl + 1)` | `EntryTtlStatus::Missing` | `Active(pers_ttl - tmp_ttl - 1)` | Temporary gone; persistent still live |
| After `env.expire(...)` | `+(max_entry_ttl + 1)` | `EntryTtlStatus::Missing` (deleted) | Archived -> restored on rewrite/access (`Active(_)`) | Temporary requires fresh write; persistent supports `assert_restores_expired_persistent` |

```rust
use soroban_sdk::symbol_short;
use soroban_testkit::core::TestEnv;
use soroban_testkit::ttl::{EntryTtlStatus, StorageKind};

#[test]
fn temporary_deletes_while_persistent_restores_after_expiry() {
    let env = TestEnv::new();
    let id = env.env().register(Store, ());
    let client = StoreClient::new(env.env(), &id);

    let tmp_key = symbol_short!("tmp");
    let pers_key = symbol_short!("pers");
    client.set_temp(&tmp_key, &10);
    client.set_pers(&pers_key, &20);

    let tmp_ttl = env.ttl_of(&id, StorageKind::Temporary, tmp_key.clone());

    // Advance past Temporary expiry: Persistent remains Active.
    env.advance_ledgers(tmp_ttl + 1);
    assert_eq!(env.ttl_status(&id, StorageKind::Temporary, tmp_key.clone()), EntryTtlStatus::Missing);
    assert!(matches!(
        env.ttl_status(&id, StorageKind::Persistent, pers_key.clone()),
        EntryTtlStatus::Active(_)
    ));

    // Expire all entries past `max_entry_ttl`: Temporary stays Missing,
    // while Persistent recovery/restore re-establishes a positive TTL.
    env.assert_restores_expired_persistent(&id, pers_key.clone(), || {
        client.restore_pers(&pers_key);
    });
    assert_eq!(env.ttl_status(&id, StorageKind::Temporary, tmp_key), EntryTtlStatus::Missing);
}
```

> **Regression check (before vs. after):** In `soroban-sdk` Protocol 23 test environments, querying `env.ttl_of` on an expired `StorageKind::Persistent` key auto-restores it instead of panicking (unlike expired `Temporary`, which panics); pair `ttl_status` with `assert_restores_expired_persistent` to verify explicit recovery paths.

## Illustrating a TTL extension threshold (#559)

Soroban's `extend_ttl(&key, threshold, extend_to)` only extends an entry when `remaining_ttl <= threshold`. If an entry's current TTL is still strictly above `threshold`, `extend_ttl` is a no-op; once `remaining_ttl` drops at or below `threshold`, `extend_ttl` bumps it up to `extend_to`.

### Ledger-by-ledger threshold comparison (`threshold = 5_000`, `extend_to = 10_000`)

Suppose `key_high` currently has remaining TTL `6_000` (above threshold) and `key_low` has remaining TTL `4_000` (below threshold):

| Key state before `extend_ttl` | Remaining TTL vs. `threshold (5_000)` | Resulting TTL after `extend_ttl(5_000, 10_000)` | Expected helper assertion |
| --- | --- | --- | --- |
| `key_high` (above threshold) | `6_000 > 5_000` (above) | Remains `6_000` (unchanged) | `env.assert_ttl_unchanged(&id, StorageKind::Persistent, key_high, ...)` |
| `key_low` (below threshold) | `4_000 <= 5_000` (below) | Bumped to `10_000` (`+6_000`) | `env.assert_bumps_ttl_by_at_least(&id, StorageKind::Persistent, key_low, 6_000, ...)` |

```rust
use soroban_sdk::symbol_short;
use soroban_testkit::core::TestEnv;
use soroban_testkit::ttl::StorageKind;

#[test]
fn extend_ttl_skips_above_threshold_and_bumps_below_threshold() {
    let env = TestEnv::new();
    let id = env.env().register(Store, ());
    let client = StoreClient::new(env.env(), &id);

    let key_high = symbol_short!("high");
    let key_low = symbol_short!("low");
    client.set_pers(&key_low, &2);
    let initial = env.ttl_of(&id, StorageKind::Persistent, key_low.clone());

    // Write `key_high` 2_000 ledgers later, then advance until `key_high == 6_000` and `key_low == 4_000`.
    env.advance_ledgers(2_000);
    client.set_pers(&key_high, &1);
    if initial > 6_000 {
        env.advance_ledgers(initial - 6_000);
    }
    assert_eq!(env.ttl_of(&id, StorageKind::Persistent, key_high.clone()), 6_000);
    assert_eq!(env.ttl_of(&id, StorageKind::Persistent, key_low.clone()), 4_000);

    // Above threshold: `extend_ttl(&key_high, 5_000, 10_000)` leaves TTL unchanged.
    env.assert_ttl_unchanged(&id, StorageKind::Persistent, key_high.clone(), || {
        client.extend_with_threshold(&key_high, &5_000, &10_000);
    });

    // Below threshold: `extend_ttl(&key_low, 5_000, 10_000)` extends lifetime to 10_000.
    env.assert_bumps_ttl_by_at_least(&id, StorageKind::Persistent, key_low.clone(), 5_000, || {
        client.extend_with_threshold(&key_low, &5_000, &10_000);
    });
    assert_eq!(env.ttl_of(&id, StorageKind::Persistent, key_low), 10_000);
}
```

> **Regression check (before vs. after):** Using `assert_bumps_ttl` (which only asserts `after > before`) misses a threshold regression that bumps by too little; `assert_bumps_ttl_by_at_least(..., 5_000, ...)` fails immediately with `"expected the call to extend ... by at least 5000"` if `extend_to` shrinks.

## Independent lifetimes for two storage keys (#560)

Each key in `StorageKind::Persistent` or `StorageKind::Temporary` carries its own independent TTL. Extending one key extends **only** that key; sibling keys continue ticking down on their original expiry schedule. (By contrast, `StorageKind::Instance` shares a single TTL contract-wide across all keys.)

### Ledger-by-ledger schedule (`key_extended` vs. `key_untouched` in `Temporary`)

Suppose both keys start on ledger `S` with initial TTL `initial_ttl` (`live_until = S + initial_ttl`), and `key_extended` is bumped to `initial_ttl + 500`:

| Ledger offset | `key_extended` TTL / status | `key_untouched` TTL / status | Matching assertion |
| --- | --- | --- | --- |
| `S` (both written) | `Active(initial_ttl)` | `Active(initial_ttl)` | `env.ttl_snapshot(...)` shows equal initial TTLs |
| `S` (extend `key_extended`) | `Active(initial_ttl + 500)` | `Active(initial_ttl)` (unchanged) | `assert_bumps_ttl` on `key_extended` & `assert_ttl_unchanged` on `key_untouched` |
| `S + initial_ttl` (last live of untouched) | `Active(500)` | `Active(0)` | `ttl_of(key_extended) == 500`, `ttl_of(key_untouched) == 0` |
| `S + initial_ttl + 1` | `Active(499)` | `EntryTtlStatus::Missing` (expired) | `key_extended` still live; `key_untouched` is `Missing` |

```rust
use soroban_sdk::symbol_short;
use soroban_testkit::core::TestEnv;
use soroban_testkit::ttl::{EntryTtlStatus, StorageKind};

#[test]
fn extending_one_key_leaves_second_key_on_original_expiry_schedule() {
    let env = TestEnv::new();
    let id = env.env().register(Store, ());
    let client = StoreClient::new(env.env(), &id);

    let key_extended = symbol_short!("ext");
    let key_untouched = symbol_short!("base");
    client.set_temp(&key_extended, &1);
    client.set_temp(&key_untouched, &2);

    let initial_ttl = env.ttl_of(&id, StorageKind::Temporary, key_untouched.clone());

    // Extend only `key_extended`; verify `key_untouched` stays untouched.
    env.assert_ttl_unchanged(&id, StorageKind::Temporary, key_untouched.clone(), || {
        env.assert_bumps_ttl(&id, StorageKind::Temporary, key_extended.clone(), || {
            client.bump_temp(&key_extended, &(initial_ttl + 500));
        });
    });

    // At `key_untouched`'s last live ledger (`+initial_ttl`): untouched hits 0, extended has 500 left.
    env.advance_ledgers(initial_ttl);
    let snapshot = env.ttl_snapshot(
        &id,
        StorageKind::Temporary,
        [("extended", key_extended.clone()), ("untouched", key_untouched.clone())],
    );
    assert_eq!(snapshot, vec![("extended", 500), ("untouched", 0)]);

    // One ledger later (`+1`): `key_untouched` expires while `key_extended` remains active at 499.
    env.advance_ledgers(1);
    assert_eq!(env.ttl_status(&id, StorageKind::Temporary, key_untouched), EntryTtlStatus::Missing);
    assert_eq!(env.ttl_status(&id, StorageKind::Temporary, key_extended), EntryTtlStatus::Active(499));
}
```

> **Regression check (before vs. after):** Wrapping `assert_bumps_ttl` for `key_extended` inside `assert_ttl_unchanged` for `key_untouched` guarantees that a contract storing both keys inside `StorageKind::Instance` (or extending both keys by mistake) fails immediately instead of silently coupling their lifetimes.

## Failure modes: symptoms and fixes (#46)

Each entry gives the symptom a test shows, then the fix. Quoted messages come from this file; the exact Rust output may differ in wording. The repo has no Rust code, so these notes are for the Rust `soroban_testkit::ttl` module.

- **Symptom:** `ttl_of` panics. **Fix:** Write the entry first, using the same `StorageKind` it was written with, and read the TTL before calling `expire()` or advancing the ledger too far.
- **Symptom:** `assert_bumps_ttl` fails with "expected the call to extend the TTL beyond X, but it was Y afterward". **Fix:** Call the contract method that extends the TTL, not one that only reads the entry. If the TTL is already at `max_entry_ttl`, there is no headroom; check it with `ttl_of` first.
- **Symptom:** `assert_survives_expiry` fails with "expected the contract to survive ... expiry gracefully, but it panicked". **Fix:** Replace `.unwrap()` on missing values in the contract read path with `unwrap_or(default)`, `has(key)`, or `Option` handling.
- **Symptom:** `assert_survives_expiry` passes, but the store was already empty before the check. **Fix:** Do not advance the ledger first. The helper calls `expire(kind)` itself.
- **Symptom:** A `Temporary` entry disappears much sooner than the test expects. **Fix:** Temporary storage has a default TTL of about 100 days, against about 6 months for Persistent. Use the `StorageKind` the contract actually uses.
- **Symptom:** Different keys report the same TTL under `StorageKind::Instance`. **Fix:** Instance storage has one TTL per contract. Use `StorageKind::Persistent` or `Temporary` for per-key lifetimes.
- **Symptom:** An entry is still readable at the point a test expects it to be gone. **Fix:** `ttl_of == 0` is the last live ledger, so advance `initial_ttl + 1` ledgers before checking for expiry, not `initial_ttl`.
- **Symptom:** A TTL extension that is too small still passes `assert_bumps_ttl`, which only checks that the TTL increased. **Fix:** Use `assert_bumps_ttl_by_at_least` with the minimum you expect. It fails with "expected the call to extend ... by at least N" when the extension is smaller.
- **Symptom:** Expected TTL values are off by a small amount. **Fix:** TTLs are ledger counts, not seconds. Convert time-based expectations to ledgers before asserting.
