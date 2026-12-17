# tokens module

`soroban_testkit::tokens` provides Stellar Asset Contract (SAC) test doubles for deterministic minting, transfers, allowances, and balance assertions in contract tests.

## API overview

- `env.token()` — deploys an isolated Stellar Asset Contract (SAC) test double bound to `TestEnv`.
- `token.address()` — returns the `Address` of the SAC test double to pass into contracts under test.
- `token.mint(&to, amount)` — mints `amount` (`i128`) tokens to `to` using test admin privileges.
- `token.transfer(&from, &to, amount)` — transfers `amount` tokens from `from` to `to` while enforcing SAC authorization.
- `token.approve(&owner, &spender, amount, expiration_ledger)` — approves `spender` to transfer up to `amount` on behalf of `owner` until `expiration_ledger`.
- `token.transfer_from(&spender, &from, &to, amount)` — transfers `amount` from `from` to `to` using an existing allowance for `spender`.
- `TokenClient::allowance(&owner, &spender)` — reads the remaining delegated allowance from the SAC test double; create the client with `TokenClient::new(env.env(), &token.address())`.
- `token.balance(&id)` / `token.assert_balance(&id, expected)` — reads an account's `i128` balance or asserts it equals `expected`.

## Quick start

1. Add the crate: `cargo add --dev soroban-testkit`.
2. Create a deterministic `TestEnv` and deploy a Stellar Asset Contract test double:

   ```rust
   use soroban_testkit::core::TestEnv;

   let env = TestEnv::new();
   let token = env.token();
   let alice = env.address();
   let bob = env.address();
   ```

3. Mint an initial balance to an account:

   ```rust
   token.mint(&alice, 1_000);
   assert_eq!(token.balance(&alice), 1_000);
   ```

4. Transfer tokens or pass `token.address()` into your contract under test, then assert the resulting balances:

   ```rust
   token.transfer(&alice, &bob, 350);
   assert_eq!(token.balance(&alice), 650);
   assert_eq!(token.balance(&bob), 350);
   ```

## Common failure modes

- **`insufficient balance`**: `token.transfer` or `token.transfer_from` panicked because the sender balance was lower than the requested amount. Fund the sender with `token.mint(&from, amount)` first.
- **`negative amount or overflow`**: Soroban SAC amounts are signed `i128` values. Passing a negative amount or overflowing `i128::MAX` panics immediately.
- **`allowance exceeded or missing approval`**: `token.transfer_from` requires a prior `token.approve(&owner, &spender, amount, expiration_ledger)` covering the transfer amount that has not expired.
- **`authorization error on transfer`**: unlike `token.mint` (which uses test admin privileges), `token.transfer` and `token.approve` enforce SAC authorization. Mock auth for the sender or owner when testing without `mock_all_auths`.

## Related command-builder workflows

When token tests move from library setup to CLI verification, use the command-builder workflows documented in the [README](../README.md#workflow-testing--verification):

- **Coverage** — measure which token-contract test paths execute and choose HTML, LCOV, or text output.
- **Limits** — probe resource ceilings for token-heavy entry points such as batched transfers or minting flows.
- **Audit** — scan contract sources for authorization, arithmetic, and TTL risks that commonly matter in token integrations.

These are CLI workflows; the `tokens` API on this page remains a Rust test module.

## Version and compatibility

- **Current version**: Soroban SDK 27.0.x and later.
- **Minimum Rust version**: Rust 1.84 or later with the `wasm32v1-none` target.
- **Token standard support**: Implements the Stellar Asset Contract (SEP-41) token interface (`transfer`, `transfer_from`, `approve`, `balance`, `allowance`).
- **Stellar network support**: Compatible with Testnet and Mainnet SAC behavior, using `i128` signed amounts.
- **Known considerations**:
  - **Signed `i128` amounts**: All token amounts and balances use `i128`; negative values or overflows panic as in the Soroban SAC.
  - **Auth requirements on transfers**: `token.mint` uses test admin privileges, whereas `token.transfer` and `token.transfer_from` follow standard SAC authorization rules.
  - **Isolated per `TestEnv`**: Each `env.token()` instance is scoped to its `TestEnv` and does not share state across tests.

## Related command-builder workflows

The [command builder](../README.md#features) in this interface provides offline CLI tooling to benchmark, measure, and audit contracts using `soroban_testkit::tokens`:

- **[Limits Workflow](../README.md#features)** — Benchmark and verify resource consumption (CPU instructions and memory) for token entrypoints like `transfer` or custom batch operations via `soroban-testkit limits`. See the [Limits command reference](../README.md#features) and [Limits Workflow verification](../README.md#workflow-testing--verification).
- **[Coverage Workflow](../README.md#features)** — Generate coverage reports (`html`, `lcov`, `text`) for token test suites using `soroban-testkit coverage` with the [Coverage preflight checklist](../README.md#features).
- **[Audit Workflow](../README.md#features)** — Verify contract source invariants, strict auth checks, and signed `i128` boundary handling prior to deployment via `soroban-testkit audit`. See [Audit workflow support](../README.md#features).

## Verifying a failed overdraft (#545)

When a sender attempts to transfer more base units than their available balance, the Stellar Asset Contract test double rejects the call with SAC `ContractError::BalanceError` (`Error(Contract, #10)`) and leaves **both** sender and recipient balances untouched. Use `token.assert_transfer_fails_with_insufficient_balance(&from, &to, amount)` to mock `from`'s authorization for that single call so the test verifies the balance failure rather than failing early on missing authorization, then assert both final balances explicitly.

### Starting state, operation, and expected final balances

- **Starting balances:** `alice = 500`, `bob = 200` (base units via `token.mint_raw`)
- **Operation:** Attempt `transfer(&alice, &bob, 501)` (`1` unit above `alice`'s balance)
- **Expected outcome:** Fails with `Error(Contract, #10)` (`ContractError::BalanceError`)
- **Expected final balances:** `alice = 500`, `bob = 200`, `token.total_tracked() == 700`

```rust
use soroban_testkit::core::TestEnv;

#[test]
fn failed_overdraft_leaves_both_balances_unchanged() {
    let env = TestEnv::new();
    let token = env.token();
    let alice = env.address();
    let bob = env.address();

    // Setup: fund both participants with known base-unit balances.
    token.mint_raw(&alice, 500);
    token.mint_raw(&bob, 200);

    // Operation: attempt an overdraft (501 > 500); auth for `alice` is mocked inside the helper.
    token.assert_transfer_fails_with_insufficient_balance(&alice, &bob, 501);

    // Final assertions: neither balance moved after the rejected overdraft.
    token.assert_balance(&alice, 500);
    token.assert_balance(&bob, 200);
    assert_eq!(token.total_tracked(), 700);
}
```

### Before-and-after regression check

- **Before (false positive risk):** Calling raw `TokenClient::new(env.env(), &token.address()).transfer(&alice, ..., &501)` under `#[should_panic]` without authorization mocking fails with `Error(Context, InvalidAction)` (missing auth) instead of proving the overdraft check ran; even worse, ignoring balances afterward would miss partial debits.
- **After:** Using `assert_transfer_fails_with_insufficient_balance(&alice, &bob, 501)` pins the failure specifically to `Error(Contract, #10)` while verifying `alice == 500` and `bob == 200`.

## Replacing a spender approval (#546)

In Soroban's SEP-41 token interface (`TokenClient::new(env.env(), &token.address())`), calling `approve(owner, spender, new_amount, expiration_ledger)` **replaces** any prior allowance granted to `(owner, spender)` — it does not add to or keep the higher previous limit. If you first approve `600` and then approve `250`, the controlling limit for subsequent `transfer_from` calls is **`250`**.

### Starting state, operations, and expected final balances

- **Starting balances:** `alice = 1_000`, `bob = 0` (`spender` starts with no allowance)
- **Step 1:** `approve(&alice, &spender, &600, &expiration)` -> `allowance(&alice, &spender) == 600`
- **Step 2:** `approve(&alice, &spender, &250, &expiration)` -> **replaces** `600` with `250` (`allowance(&alice, &spender) == 250`)
- **Step 3:** `try_transfer_from(&spender, &alice, &bob, &300)` -> **fails** (`300 > 250`, even though `300 <= 600`); balances remain `alice = 1_000`, `bob = 0`
- **Step 4:** `transfer_from(&spender, &alice, &bob, &200)` -> **succeeds** under the replacing `250` allowance; **final balances:** `alice = 800`, `bob = 200`, remaining `allowance(&alice, &spender) == 50`

```rust
use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
use soroban_sdk::token::TokenClient;
use soroban_sdk::{IntoVal, MuxedAddress};
use soroban_testkit::core::TestEnv;

#[test]
fn later_approve_replaces_earlier_spender_allowance() {
    let env = TestEnv::new();
    let token = env.token();
    let alice = env.address();
    let bob = env.address();
    let spender = env.address();

    token.mint_raw(&alice, 1_000);
    let client = TokenClient::new(env.env(), &token.address());
    let expiration = env.sequence() + 100;

    // 1. Initial approval: 600 base units.
    client
        .mock_auths(&[MockAuth {
            address: &alice,
            invoke: &MockAuthInvoke {
                contract: &token.address(),
                fn_name: "approve",
                args: (alice.clone(), spender.clone(), 600_i128, expiration).into_val(env.env()),
                sub_invokes: &[],
            },
        }])
        .approve(&alice, &spender, &600, &expiration);
    assert_eq!(client.allowance(&alice, &spender), 600);

    // 2. Replacing approval: 250 base units overwrites 600 (does not stack to 850).
    client
        .mock_auths(&[MockAuth {
            address: &alice,
            invoke: &MockAuthInvoke {
                contract: &token.address(),
                fn_name: "approve",
                args: (alice.clone(), spender.clone(), 250_i128, expiration).into_val(env.env()),
                sub_invokes: &[],
            },
        }])
        .approve(&alice, &spender, &250, &expiration);
    assert_eq!(client.allowance(&alice, &spender), 250);

    // 3. A transfer of 300 fails because 250 now controls the allowance.
    let exceeded = client
        .mock_auths(&[MockAuth {
            address: &spender,
            invoke: &MockAuthInvoke {
                contract: &token.address(),
                fn_name: "transfer_from",
                args: (spender.clone(), alice.clone(), bob.clone(), 300_i128).into_val(env.env()),
                sub_invokes: &[],
            },
        }])
        .try_transfer_from(&spender, &alice, &MuxedAddress::from(bob.clone()), &300);
    assert!(exceeded.is_err());
    token.assert_balance(&alice, 1_000);
    token.assert_balance(&bob, 0);

    // 4. A transfer within the replacement limit (200 <= 250) succeeds and leaves 50 allowance.
    client
        .mock_auths(&[MockAuth {
            address: &spender,
            invoke: &MockAuthInvoke {
                contract: &token.address(),
                fn_name: "transfer_from",
                args: (spender.clone(), alice.clone(), bob.clone(), 200_i128).into_val(env.env()),
                sub_invokes: &[],
            },
        }])
        .transfer_from(&spender, &alice, &MuxedAddress::from(bob.clone()), &200);

    token.assert_balance(&alice, 800);
    token.assert_balance(&bob, 200);
    assert_eq!(client.allowance(&alice, &spender), 50);
}
```

### Before-and-after regression check

- **Before (additive assumption):** Treating `approve(..., 600)` followed by `approve(..., 250)` as cumulative (`850`) or thinking the larger `600` limit still applies predicts `transfer_from(..., 300)` will succeed.
- **After:** Inspecting `allowance(&alice, &spender) == 250` and verifying `try_transfer_from(..., 300)` fails while `transfer_from(..., 200)` leaves `alice = 800`, `bob = 200` locks in overwrite semantics.

## Spending only part of an allowance (#542)

An approved amount is a spending limit, not an all-or-nothing transfer. After a delegated transfer, check the remaining allowance and use part of it in a second transfer. This fixture uses the `env.token()` SAC test double; `mock_all_auths` isolates allowance behavior from authorization behavior.

### Starting state, operations, and expected final balances

- **Starting balances:** `alice = 1_000`, `bob = 0`
- **Approval:** `alice` approves `spender` for `800` base units.
- **First operation:** `spender` transfers `300` from `alice` to `bob`; remaining allowance is `500`.
- **Second operation:** `spender` transfers `200` from `alice` to `bob`.
- **Expected final balances:** `alice = 500`, `bob = 500`; remaining allowance is `300`.

```rust
use soroban_sdk::token::TokenClient;
use soroban_sdk::MuxedAddress;
use soroban_testkit::core::TestEnv;

#[test]
fn partial_allowance_remains_available_for_another_transfer() {
    let env = TestEnv::new();
    let token = env.token();
    let alice = env.address();
    let bob = env.address();
    let spender = env.address();
    let client = TokenClient::new(env.env(), &token.address());
    env.env().mock_all_auths();

    // Starting balances: alice = 1_000, bob = 0.
    token.mint(&alice, 1_000);
    let expiration = env.sequence() + 100;
    client.approve(&alice, &spender, &800, &expiration);

    // Spend only 300 of the 800-unit approval; 500 remains for a later transfer.
    client.transfer_from(&spender, &alice, &MuxedAddress::from(bob.clone()), &300);
    assert_eq!(client.allowance(&alice, &spender), 500);

    // Spend another 200 from the remaining allowance.
    client.transfer_from(&spender, &alice, &MuxedAddress::from(bob.clone()), &200);

    token.assert_balance(&alice, 500);
    token.assert_balance(&bob, 500);
    assert_eq!(client.allowance(&alice, &spender), 300);
}
```

### Before-and-after regression check

- **Before (approval treated as consumed at first use):** A test that spends `300` from an `800` approval but never checks the allowance can miss an implementation that incorrectly clears all `800` units after that transfer.
- **After:** The first transfer must leave `500`; a second `200` transfer succeeds, yielding balances `500` and `500` and a remaining allowance of `300`.

## Allowance expiry across ledger changes (#543)

An allowance can be used before its expiration ledger but not after it. The example deliberately performs the first delegated transfer at a sequence below the expiration, then advances the ledger to a sequence above the expiration before trying again. `try_transfer_from` lets the test assert the rejection without aborting the test.

### Starting state, operations, and expected final balances

- **Starting balances:** `alice = 1_000`, `bob = 0`
- **Approval:** `alice` approves `spender` for `400` units through `expiration = start_sequence + 5`.
- **Before expiration:** Advance four ledgers (to `expiration - 1`) and transfer `100`; this succeeds.
- **After expiration:** Advance two more ledgers (to `expiration + 1`) and try to transfer another `50`; this is rejected because the allowance has expired.
- **Expected final balances:** `alice = 900`, `bob = 100`; the rejected operation changes neither balance.

```rust
use soroban_sdk::token::TokenClient;
use soroban_sdk::MuxedAddress;
use soroban_testkit::core::TestEnv;

#[test]
fn delegated_transfer_stops_after_allowance_expiration_ledger() {
    let env = TestEnv::new();
    let token = env.token();
    let alice = env.address();
    let bob = env.address();
    let spender = env.address();
    let client = TokenClient::new(env.env(), &token.address());
    env.env().mock_all_auths();

    // Starting balances: alice = 1_000, bob = 0.
    token.mint(&alice, 1_000);
    let start_sequence = env.sequence();
    let expiration = start_sequence + 5;
    client.approve(&alice, &spender, &400, &expiration);

    // At expiration - 1, the allowance is still live and 100 transfers successfully.
    env.advance_ledgers(4);
    assert_eq!(env.sequence(), expiration - 1);
    client.transfer_from(&spender, &alice, &MuxedAddress::from(bob.clone()), &100);
    token.assert_balance(&alice, 900);
    token.assert_balance(&bob, 100);

    // At expiration + 1, a further delegated transfer is rejected.
    env.advance_ledgers(2);
    assert_eq!(env.sequence(), expiration + 1);
    let expired = client.try_transfer_from(
        &spender,
        &alice,
        &MuxedAddress::from(bob.clone()),
        &50,
    );
    assert!(expired.is_err());

    // The failed post-expiration call leaves the balances unchanged.
    token.assert_balance(&alice, 900);
    token.assert_balance(&bob, 100);
}
```

### Before-and-after regression check

- **Before (only checking allowance creation):** Approving `400` and immediately asserting the recorded allowance does not prove that ledger progression invalidates spending rights.
- **After:** The test proves a `100` transfer succeeds at `expiration - 1`, then proves a `50` transfer fails at `expiration + 1` with both balances unchanged.

## Token test doubles keep independent asset state (#544)

Two calls to `env.token()` create separate SAC test doubles. Mint the same accounts on both assets, transfer on only one, and assert both assets' balances so an accidental shared balance map is detected.

### Starting state, operation, and expected final balances

- **Starting balances:** On each asset, `alice = 1_000` and `bob = 0`.
- **Operation:** Transfer `300` from `alice` to `bob` on `asset_a` only.
- **Expected final balances on `asset_a`:** `alice = 700`, `bob = 300`.
- **Expected final balances on `asset_b`:** `alice = 1_000`, `bob = 0`.

```rust
use soroban_testkit::core::TestEnv;

#[test]
fn transferring_one_token_double_does_not_change_another() {
    let env = TestEnv::new();
    let asset_a = env.token();
    let asset_b = env.token();
    let alice = env.address();
    let bob = env.address();
    env.env().mock_all_auths();

    // Starting state: both assets have the same balances for both accounts.
    asset_a.mint(&alice, 1_000);
    asset_b.mint(&alice, 1_000);

    // Operation: transfer only on asset_a.
    asset_a.transfer(&alice, &bob, 300);

    // Final state: asset_a changed, while asset_b retained its starting balances.
    asset_a.assert_balance(&alice, 700);
    asset_a.assert_balance(&bob, 300);
    asset_b.assert_balance(&alice, 1_000);
    asset_b.assert_balance(&bob, 0);
}
```

### Before-and-after regression check

- **Before (checking only the active asset):** Verifying `asset_a` alone cannot reveal whether its transfer also mutated a shared balance store used by `asset_b`.
- **After:** The test verifies both accounts on both token doubles; only `asset_a` changes after the transfer.

