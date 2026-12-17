# money module

`soroban_testkit::money` provides adversarial numeric inputs and token conservation assertions so rounding errors, overflow boundaries, and leaked balances fail tests immediately.

## API overview

- `Conservation::new(before, after)` — captures the expected and observed total supply across participating accounts for a state transition.
- `.assert_holds()` — asserts that `before == after`, panicking with the signed delta if any value was leaked or created.
- `assert_conserved_over(initial, steps)` — verifies that total supply remains conserved after every transition in a multi-step lifecycle.
- `adversarial_amounts()` — generates boundary and rounding-edge `i128` inputs (`0`, `1`, `i128::MAX`) to stress-test arithmetic and overflow handling.

## Quick start

1. Add the crate: `cargo add --dev soroban-testkit`.
2. Create a `TestEnv`, spin up a token with `env.token()`, and generate buyer, seller, and escrow addresses via `env.address()`.
3. Mint the initial balance and record `initial_total` before executing transfers or contract calls.
4. Compute `after_total` and call `Conservation::new(initial_total, after_total).assert_holds()` (or `assert_conserved_over` for multi-step flows).

After adding conservation tests, run them with `cargo test`. To see which
contract paths those tests exercise, use the Coverage workflow in the
[README’s command-builder overview](../README.md#workflow-testing--verification).
Select your contract project's directory and choose HTML for local inspection
or LCOV for CI. The builder generates a command to run locally.

## Runnable example

Put this in a test file of your contract crate (for example `tests/money.rs`), with `soroban-testkit` as a dev-dependency, then run `cargo test`:

```rust
use soroban_testkit::core::TestEnv;
use soroban_testkit::money::Conservation;

#[test]
fn escrow_release_conserves_total_supply() {
    let env = TestEnv::new();
    let token = env.token();
    let buyer = env.address();
    let seller = env.address();
    let escrow = env.address();

    token.mint(&buyer, 1_000);
    let initial_total = token.balance(&buyer) + token.balance(&seller) + token.balance(&escrow);

    // Simulate escrow deposit and partial release.
    token.transfer(&buyer, &escrow, 1_000);
    token.transfer(&escrow, &seller, 600);

    let after_total = token.balance(&buyer) + token.balance(&seller) + token.balance(&escrow);
    Conservation::new(initial_total, after_total).assert_holds();
}
```

For multi-step lifecycles (such as vesting schedules with repeated claims), use `soroban_testkit::money::assert_conserved_over` to verify conservation after every state transition.

## Common failure modes

- **`supply conservation mismatch`**: `Conservation::new(before, after).assert_holds()` panicked because `after` differed from `before`. Check for unburned fees, rounding dust, or missed account balances in the total.
- **`i128 arithmetic overflow`**: summing balances or multiplying large adversarial amounts exceeded `i128::MAX`. Use checked arithmetic (`checked_add`, `checked_mul`) in contract calculations.
- **`rounding dust accumulation`**: integer division or fee splits truncated remainders across repeated transfers, causing `assert_conserved_over` to fail on a later step.
- **`negative amount input`**: passing a negative `i128` amount to token transfers or mints panics immediately; validate `amount >= 0` at contract entry points.

## Version and compatibility

- **Current version**: Soroban SDK 27.0.x and later.
- **Minimum Rust version**: Rust 1.84 or later with the `wasm32v1-none` target.
- **Stellar network support**: Compatible with Testnet and Mainnet `i128` / `u128` arithmetic and Stellar Asset Contract (SEP-41) balance semantics.
- **Known considerations**:
  - **Signed `i128` token balances**: Soroban SAC balances use signed `i128`; adversarial boundary inputs test `0`, `1`, `i128::MAX`, and overflow boundaries.
  - **Rounding and dust**: Integer division in fee splits or pro-rata payouts can leave dust; `Conservation::new(initial, after).assert_holds()` catches leaked or created value.
  - **Multi-step workflows**: Use `assert_conserved_over` when testing multi-step lifecycles such as escrow releases or vesting claims so invariants hold after every transition.

## Troubleshooting FAQ

- **Why does `Conservation::assert_holds()` fail by 1 or a few stroops?**
  Integer division in fee, split, or pro-rata calculations truncated a remainder without accounting for dust. Route remainder/dust explicitly to a designated recipient or treasury so total supply is conserved.
- **Why does my contract panic on `i128::MAX` or adversarial boundary inputs?**
  Unchecked arithmetic (`+`, `-`, `*`) overflowed `i128` in debug or WASM builds. Use `checked_add`, `checked_sub`, and `checked_mul` and return a contract error on overflow.
- **Why does `assert_conserved_over` fail on an intermediate step even though the final balance matches?**
  An intermediate state transition temporarily minted, burned, or miscounted a participant's balance before a later step compensated for it. Include every holding address (such as escrow or fee vaults) in the conserved total at each step.
- **Why do negative amounts cause a panic before my conservation check runs?**
  Soroban SAC `transfer` and `mint` reject negative `i128` amounts at the host boundary. Validate `amount > 0` (or `>= 0` where zero-value no-ops are allowed) at contract entry points.

## Conservation with explicit fees (#547)

When a transfer deducts a protocol fee from a gross debit, value conservation must include **three** account deltas simultaneously: the sender (`-gross`), the recipient (`+net`), and the fee collector (`+fee`). Omitting the fee collector looks like a supply leak in `Conservation`.

### Numeric fixture and invariant

- **Starting balances:** `sender = 1_000`, `recipient = 0`, `fee_collector = 0` (`deposited = 1_000`)
- **Single fee-bearing transfer:** `gross = 400`, `fee = 12` (3%), `net = 388`
- **Account deltas:** `sender = -400` (`remaining = 600`), `recipient = +388`, `fee_collector = +12`
- **Expected invariant:** `Conservation { deposited: 1_000, withdrawn: recipient_delta + fee_delta, refunded: 0, remaining: 600 }.assert_holds()` (`388 + 12 + 600 == 1_000`)

```rust
use soroban_testkit::money::Conservation;

#[test]
fn single_transfer_with_explicit_fee_conserves_value() {
    let deposited = 1_000_i128;
    let gross = 400_i128;
    let fee = gross * 300 / 10_000; // 12 units (300 bps)
    let net_to_recipient = gross - fee; // 388 units
    let sender_remaining = deposited - gross; // 600 units

    // Account for both recipient (+388) and fee collector (+12) deltas together.
    Conservation {
        deposited,
        withdrawn: net_to_recipient + fee,
        refunded: 0,
        remaining: sender_remaining,
    }
    .assert_holds();
}
```

### Failing counterexample

If the conservation check includes `recipient` (`388`) and `sender` (`600`) while omitting the `fee_collector` delta (`12`), `Conservation::assert_holds()` immediately flags the missing `12` units:

```rust
#[test]
#[should_panic(expected = "conservation violated: deposited=1000 withdrawn=388 refunded=0 remaining=600 delta=12")]
fn omitting_fee_collector_delta_fails_conservation() {
    // Regression check: tracking only net_to_recipient (388) leaks the 12-unit fee.
    Conservation {
        deposited: 1_000,
        withdrawn: 388,
        refunded: 0,
        remaining: 600,
    }
    .assert_holds();
}
```

## Uneven payout rounding (#548)

Integer division (`10 / 3 == 3`) drops remainders. When a pool splits `10` units equally among `3` recipients, each recipient gets `3` units (`9` total), and the remaining `1` unit must stay accounted for (either left in `remaining`, refunded via `refunded`, or assigned explicitly to one recipient).

### Numeric fixture and invariant

- **Pool balance (`deposited`):** `10`
- **Equal shares (`3` recipients):** `10 / 3 = 3` each -> `withdrawn = 3 * 3 = 9`
- **Remainder (`10 % 3`):** `remaining = 1` still held by the pool (or explicitly added to `refunded = 1` / recipient 0)
- **Expected invariant:** `Conservation { deposited: 10, withdrawn: 9, refunded: 0, remaining: 1 }.assert_holds()`

```rust
use soroban_testkit::money::Conservation;

#[test]
fn uneven_ten_way_split_accounts_for_remainder_unit() {
    let pool_deposited = 10_i128;
    let recipients = 3_i128;
    let per_recipient = pool_deposited / recipients; // 3
    let total_paid = per_recipient * recipients; // 9
    let dust_remaining = pool_deposited - total_paid; // 1

    Conservation {
        deposited: pool_deposited,
        withdrawn: total_paid,
        refunded: 0,
        remaining: dust_remaining,
    }
    .assert_holds();
}
```

### Failing counterexample

Assuming integer division paid out all `10` units (`remaining = 0`) leaves `withdrawn = 9 != deposited = 10`, failing conservation by `delta = 1`:

```rust
#[test]
#[should_panic(expected = "conservation violated: deposited=10 withdrawn=9 refunded=0 remaining=0 delta=1")]
fn dropping_remainder_unit_fails_conservation() {
    // Regression check: treating 10 / 3 * 3 as exhausting the 10-unit pool leaks 1 unit.
    Conservation {
        deposited: 10,
        withdrawn: 9,
        refunded: 0,
        remaining: 0,
    }
    .assert_holds();
}
```
