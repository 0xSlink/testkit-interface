# core module

`soroban_testkit::core` provides `TestEnv`, a wrapper around `soroban_sdk::Env` that tracks testkit state (ledger clock position, captured events, registered tokens) alongside the raw SDK environment, and `TestkitError`, the error type the assertion helpers panic with. Every other module extends `TestEnv` rather than introducing its own handle, so one `TestEnv` is enough for a whole test.

## API overview

- `TestEnv::new()` — creates a deterministic environment wrapping `soroban_sdk::Env`; every other testkit module extends it.
- `TestEnv::with_seed(n)` — creates a reproducible environment so generated addresses and values repeat across runs.
- `env.address()` / `env.addresses(n)` — generates a test address for a caller or contract, or several at once.
- `env.env()` — returns the underlying `&soroban_sdk::Env` for SDK calls the core module does not wrap directly.
- `env.reset()` — clears contracts and the ledger clock while keeping the original seed and close interval.
- `TestkitError::code()` — classifies an assertion failure by a stable code instead of matching panic message text.

## Quick start

1. Add the crate as a dev-dependency: `cargo add --dev soroban-testkit`.
2. Create an environment with `TestEnv::new()`. Use `TestEnv::with_seed(42)` when a test must be reproducible.
3. Derive addresses with `env.address()`, or `env.addresses(n)` for several at once.
4. Move the ledger with `env.advance_hours(1)`, `env.advance(Duration)`, or `env.warp_to(timestamp)`, and read it with `env.now()` and `env.sequence()`. See the [ledger module](ledger.md).
5. For SDK calls this crate does not wrap, use `env.env()`, which returns the underlying `&soroban_sdk::Env`.

Run `cargo test` in your contract crate to confirm the setup. This walkthrough was written from the crate source; it has not been compiled or run against a checkout.

## Version and compatibility

| Topic | Compatibility |
|---|---|
| Core API | `soroban-testkit` core API with Soroban SDK 27.0.x and later |
| Minimum Rust version | Rust 1.84 or later with the `wasm32v1-none` target |
| Environment support | `TestEnv` wraps `soroban_sdk::Env`; use `env.env()` for SDK calls the core module does not expose directly |
| Network support | Tests run locally without RPC; Testnet and Mainnet behavior is represented by in-memory ledger state |
| Reproducibility | Use `TestEnv::with_seed(n)` when generated addresses must repeat across runs |
| Error handling | Match on `TestkitError::code()` instead of panic message text |

## Troubleshooting FAQ

### Why does `try_warp_to` return an error?

**Cause:** The target timestamp is earlier than `env.now()`; the mock ledger clock cannot move backwards.

**Solution:** Compute targets from `env.now()`, or handle the `Err` returned by `try_warp_to`. The clock is left unchanged, so the same environment can keep advancing. See [Recover from a rejected time warp](#recover-from-a-rejected-time-warp).

### Why did an `advance` call overflow ledger arithmetic?

**Cause:** The requested sequence or timestamp exceeds the ledger counter type after applying the duration.

**Solution:** Use smaller whole-second durations, or call the `try_advance*` variants and inspect the error.

### Why do addresses and clients stop working after `reset()`?

**Cause:** `reset()` discards all state, so handles created before the reset still point at the old environment.

**Solution:** Recreate addresses, clients, and `Env` handles after calling `reset()`. See [Rebuild a fixture after `reset()`](#rebuild-a-fixture-after-reset).

## Common failure modes

| Symptom | Cause (from the source) | What to do |
|---|---|---|
| Panic: `misuse of testkit API: ...` from `warp_to` | The target timestamp is earlier than `env.now()`. The ledger clock cannot run backwards. | Compute targets from `env.now()`, or use `try_warp_to` and handle the `Err`. |
| Panic: `... overflows ledger arithmetic` from `advance*` | The matching ledger count does not fit the `u32` sequence number, or the new sequence or timestamp would exceed its type's maximum. The clock is left unchanged. | Use smaller durations, or use the `try_advance*` variants and check the result. |
| Panic: `ledger close interval must be at least 1 second` | `with_ledger_close_interval(0)` was called. A zero interval cannot map time onto sequence numbers. | Pass 1 or more. |
| Clock moved less than expected | `advance(Duration)` applies only whole seconds; any sub-second part is ignored. | Use whole-second durations. |
| Contract or address handle misbehaves after `reset()` | `reset()` discards all state. Addresses, clients, and `Env` handles created before the reset keep pointing at the discarded state. | Recreate them after calling `reset()`. |
| A ledger setting changed through `env.env()` is missing in a copy | `clone_config()` and `reset()` carry over only the seed and the ledger close interval. Changes made directly on the raw `Env` are not carried over. | Re-apply such changes to the new environment. |
| Two environments seem to share state | They do not. `TestEnv` has no `Clone` impl on purpose; a cloned `Env` would share one host. | Use `clone_config()` for an isolated copy with the same configuration and a fresh clock. |
| Test results differ between runs | `TestEnv::new()` uses a non-reproducible seed for randomized value generation. | Use `TestEnv::with_seed(n)` for reproducible runs. |
| CI needs to classify a failure | Messages may be reworded. | Match on `TestkitError::code()`. Current codes: `TESTKIT_ASSERTION_FAILED`, `TESTKIT_DECODE_FAILED`, `TESTKIT_MISUSE`. Codes are not reused for other variants. |

The `try_*` variants return `Err(TestkitError::Misuse(..))` instead of panicking, and leave the clock unchanged on error.

## Runnable example

Put this in a test file of your contract crate (for example `tests/core.rs`), with `soroban-testkit` as a dev-dependency, then run `cargo test`:

```rust
use soroban_testkit::core::TestEnv;

#[test]
fn quick_start_is_reproducible_and_advances_clock() {
    // Setup: a seeded environment, so addresses repeat across runs.
    let env = TestEnv::with_seed(42);
    let alice = env.address();
    let bob = env.address();
    assert_ne!(alice, bob);

    // Operation: advance the ledger clock by one hour.
    let start = env.now();
    env.advance_hours(1);

    // Assertion: the timestamp moved forward by exactly 3600 seconds.
    assert_eq!(env.now(), start + 3600);
}

#[test]
fn seeded_environments_issue_the_same_addresses() {
    let a = TestEnv::with_seed(42);
    let b = TestEnv::with_seed(42);
    assert_eq!(a.address(), b.address());
}

#[test]
fn failed_warp_leaves_the_clock_unchanged() {
    let env = TestEnv::new();
    env.advance_hours(1);
    let before = env.now();
    // Warping to an earlier timestamp is rejected and the clock stays put.
    assert!(env.try_warp_to(before - 1).is_err());
    assert_eq!(env.now(), before);
}
```

The example uses only functions that appear in the crate source: `TestEnv::new`, `TestEnv::with_seed`, `address`, `now`, `advance_hours`, and `try_warp_to`. The example has not been compiled here.

## Fixture recipes

The three recipes below share one small contract and one set of imports. Put this block at the top of a test file such as `tests/fixtures.rs`, then paste any of the recipes under it. It needs `soroban-sdk` as a dev-dependency with the `testutils` feature, next to `soroban-testkit`:

```rust
use soroban_sdk::{contract, contractimpl, symbol_short, Address, Env};
use soroban_testkit::core::{TestEnv, TestkitError};

#[contract]
pub struct Counter;

#[contractimpl]
impl Counter {
    pub fn init(env: Env, owner: Address, start: u32) {
        env.storage().instance().set(&symbol_short!("owner"), &owner);
        env.storage().instance().set(&symbol_short!("count"), &start);
    }

    pub fn increment(env: Env, by: u32) -> u32 {
        let count: u32 = env.storage().instance().get(&symbol_short!("count")).unwrap_or(0);
        let next = count + by;
        env.storage().instance().set(&symbol_short!("count"), &next);
        next
    }

    pub fn count(env: Env) -> u32 {
        env.storage().instance().get(&symbol_short!("count")).unwrap_or(0)
    }

    pub fn owner(env: Env) -> Address {
        env.storage().instance().get(&symbol_short!("owner")).unwrap()
    }
}
```

### Rebuild a fixture after `reset()`

`reset()` takes `&mut self` and swaps in a brand-new `soroban_sdk::Env`. Registered contracts, addresses, and clients from before the reset belong to the discarded environment. The compiler enforces part of this: a `CounterClient` borrows `env`, so it must go out of scope before `env.reset()` compiles. Addresses and contract IDs are owned `Address` values, so they do compile after the reset. They are still object handles into the discarded host, though. Passing one to the new environment panics with `HostError: Error(Value, InvalidInput)`, and the diagnostic log says `unknown object reference`.

To rebuild, generate fresh addresses, register the contract again, and build a new client from the new `env.env()`:

```rust
#[test]
fn fixture_is_rebuilt_after_reset() {
    // Initial values: seed 7, counter starts at 10, clock at its starting ledger.
    let mut env = TestEnv::with_seed(7);
    let start_time = env.now();
    let first_owner = env.address();
    let first_id = env.env().register(Counter, ());
    {
        let client = CounterClient::new(env.env(), &first_id);
        client.init(&first_owner, &10);
        assert_eq!(client.increment(&5), 15);
    } // The client borrows `env`, so it is dropped here, before `reset()`.
    env.advance_hours(1);

    // Action: reset the environment.
    env.reset();

    // Rebuild: fresh addresses, a fresh registration, and a fresh client.
    let owner = env.address();
    let id = env.env().register(Counter, ());
    let client = CounterClient::new(env.env(), &id);
    client.init(&owner, &10);

    // The replacement fixture works and starts from the initial values again.
    assert_eq!(env.now(), start_time);
    assert_eq!(client.count(), 10);
    assert_eq!(client.owner(), owner);
    assert_eq!(client.increment(&5), 15);
    assert_eq!(client.count(), 15);
}
```

Before the fix, a test that reuses a handle from before the reset fails like this:

```rust
#[test]
#[should_panic(expected = "InvalidInput")]
fn stale_contract_id_is_rejected_after_reset() {
    let mut env = TestEnv::with_seed(7);
    let stale_id = env.env().register(Counter, ());

    env.reset();

    // The ID belongs to the discarded host, so the new host rejects it.
    CounterClient::new(env.env(), &stale_id).count();
}
```

Because the seed is kept, `env.address()` after the reset issues the same sequence of addresses as a new `TestEnv::with_seed(7)` would. Those values are equal, but they are new handles in the new host. Use them, not the old ones.

### Recover from a rejected time warp

`try_warp_to` returns `Err(TestkitError::Misuse(..))` when the target is earlier than `env.now()`. The clock does not move, so the same environment can keep going. Inspect the error by its stable code and variant, not by its full message, and then make a valid advance:

```rust
#[test]
fn rejected_warp_leaves_a_usable_clock() {
    // Initial values: a 5-second close interval, clock warped to t = 1_000.
    let env = TestEnv::with_seed(1).with_ledger_close_interval(5);
    env.warp_to(1_000);
    let (now, sequence) = (env.now(), env.sequence());
    assert_eq!(now, 1_000);

    // Action: try to warp one second into the past.
    let err = env.try_warp_to(999).unwrap_err();

    // The error is a misuse, classified by a stable code.
    assert!(matches!(err, TestkitError::Misuse(_)));
    assert_eq!(err.code(), "TESTKIT_MISUSE");
    assert!(err.to_string().contains("cannot run backwards"));

    // The clock is unchanged by the rejected warp.
    assert_eq!((env.now(), env.sequence()), (now, sequence));

    // Recovery: a valid warp forward still works. 60 seconds is 12 ledgers of 5 seconds.
    env.try_warp_to(1_060).expect("a forward warp is accepted");
    assert_eq!(env.now(), 1_060);
    assert_eq!(env.sequence(), sequence + 12);

    // A warp to the current time is accepted and changes nothing.
    assert!(env.try_warp_to(1_060).is_ok());
    assert_eq!(env.now(), 1_060);
}
```

### Share a fixture constructor between tests

Put setup in one helper that returns the `TestEnv` together with the identifiers it registered. Return the IDs, not a client: a client borrows the environment, so it cannot be stored in the same struct. Build the client on demand instead. Each call to the helper creates its own `TestEnv`, so tests that share the helper never share state.

```rust
struct CounterFixture {
    env: TestEnv,
    owner: Address,
    counter_id: Address,
}

impl CounterFixture {
    fn client(&self) -> CounterClient<'_> {
        CounterClient::new(self.env.env(), &self.counter_id)
    }
}

/// One place to build the environment, the owner, and the registered contract.
fn counter_fixture(start: u32) -> CounterFixture {
    let env = TestEnv::with_seed(42);
    let owner = env.address();
    let counter_id = env.env().register(Counter, ());
    CounterClient::new(env.env(), &counter_id).init(&owner, &start);
    CounterFixture { env, owner, counter_id }
}

#[test]
fn increment_adds_to_the_starting_count() {
    // Initial values: counter starts at 10.
    let fx = counter_fixture(10);
    assert_eq!(fx.client().count(), 10);

    // Action: increment twice.
    fx.client().increment(&3);
    fx.client().increment(&4);

    // Assertions: the count and owner come from this fixture only.
    assert_eq!(fx.client().count(), 17);
    assert_eq!(fx.client().owner(), fx.owner);
}

#[test]
fn time_moves_without_touching_the_count() {
    // Initial values: counter starts at 10, in a fresh environment.
    let fx = counter_fixture(10);
    let start = fx.env.now();

    // Action: advance the clock by one hour.
    fx.env.advance_hours(1);

    // Assertions: no increment from the other test is visible here.
    assert_eq!(fx.env.now(), start + 3_600);
    assert_eq!(fx.client().count(), 10);
}

#[test]
fn two_fixtures_are_isolated() {
    // Regression check: mutating one fixture never changes another.
    let a = counter_fixture(10);
    let b = counter_fixture(10);
    a.client().increment(&5);
    a.env.advance_hours(2);

    assert_eq!(a.client().count(), 15);
    assert_eq!(b.client().count(), 10);
    assert_eq!(b.env.now() + 7_200, a.env.now());
}
```

### Check isolation between test environments

Each `TestEnv` owns its own host, so moving the ledger in one environment never moves another. Build two environments from the same configuration, change only the first, and assert that the second still has its starting state:

```rust
#[test]
fn changing_one_environment_leaves_the_other_at_its_starting_state() {
    // Initial values: two environments with the same seed and a 5-second
    // close interval, both warped to t = 1_000.
    let a = TestEnv::with_seed(42).with_ledger_close_interval(5);
    let b = TestEnv::with_seed(42).with_ledger_close_interval(5);
    a.warp_to(1_000);
    b.warp_to(1_000);
    let b_start = (b.now(), b.sequence());
    assert_eq!(b_start.0, 1_000);
    assert_eq!((a.now(), a.sequence()), b_start);

    // Action: advance only environment A by one hour (3_600 s = 720 ledgers).
    a.advance_hours(1);

    // Assertions: A moved by exactly one hour...
    assert_eq!(a.now(), 1_000 + 3_600);
    assert_eq!(a.sequence(), b_start.1 + 720);

    // ...and B still has the state it started with.
    assert_eq!((b.now(), b.sequence()), b_start);
}
```

If the second assertion block ever fails, the two environments are sharing a host. The usual cause is cloning the raw `Env` instead of building a second `TestEnv` or calling `clone_config()`.

This example was written from the crate source and has not been compiled or run against a checkout.

## Known considerations

- `TestEnv` deliberately has no `Clone` impl. To get a second environment with the same configuration, use `clone_config()`; it starts with a fresh clock and no contracts.
- Use `reset()` between scenarios in one test when you want the original seed and close interval but a clean clock and no deployed contracts.
