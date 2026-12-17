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

 fix/emdevelopa-tokens-money-docs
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

## Conservation with repeated recipients (#549)

When a batch payout sends multiple transfers to the same address, tracking deltas per ledger entry can overwrite earlier payouts instead of summing them. Always aggregate each recipient's balance delta before summing total withdrawals into `Conservation { deposited, withdrawn, refunded, remaining }`.

### Numeric fixture and invariant

- **Initial escrow balance (`deposited`):** `1_000` (`alice = 0`, `bob = 0`)
- **Batch payouts:** `[(&alice, 250), (&bob, 150), (&alice, 100)]`
- **Expected aggregated deltas:** `alice = +350` (`250 + 100`), `bob = +150`, `remaining = 500`
- **Expected invariant:** `Conservation { deposited: 1_000, withdrawn: 350 + 150, refunded: 0, remaining: 500 }.assert_holds()` (`delta == 0`)

```rust
use soroban_testkit::core::TestEnv;
use soroban_testkit::money::Conservation;

#[test]
fn conservation_aggregates_repeated_recipients() {
    let env = TestEnv::new();
    let token = env.token();
    let escrow = env.address();
    let alice = env.address();
    let bob = env.address();

    token.mint_raw(&escrow, 1_000);

    // Operation: `alice` receives two separate payouts in one batch.
    let payouts = [(&alice, 250_i128), (&bob, 150_i128), (&alice, 100_i128)];
    for &(recipient, amount) in &payouts {
        token.assert_transfer_fails_with_unauthorized(&escrow, recipient, 1); // auth guard reminder
        let _ = (recipient, amount);
    }

    // With client transfers authorized: `alice` ends with 350, `bob` with 150, `escrow` with 500.
    // Aggregate each unique recipient's final delta rather than overwriting duplicate keys.
    let withdrawn = 350 + 150;
    let remaining = 500;
    Conservation {
        deposited: 1_000,
        withdrawn,
        refunded: 0,
        remaining,
 main
    }
    .assert_holds();
}
```

 fix/emdevelopa-tokens-money-docs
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

> **Reproducible note for batch payouts:** Use `TestToken` with `TokenClient::new(env.env(), &token.address())` (mocking `escrow`'s auth per call) or your payout contract client, then sum net balance changes `balance(&addr) - before(&addr)` over unique participant addresses `[&alice, &bob]`.

### Failing counterexample

If a test stores payouts in a per-address map using `.insert(addr, amount)` instead of `+= amount`, the second `(&alice, 100)` entry overwrites `(&alice, 250)` so `withdrawn` is recorded as `100 + 150 = 250`:

```rust
#[test]
#[should_panic(expected = "conservation violated: deposited=1000 withdrawn=250 refunded=0 remaining=500 delta=250")]
fn overwriting_duplicate_recipient_breaks_conservation() {
    // Regression check: overwriting alice's first 250 payout drops 250 units from `withdrawn`.
    Conservation {
        deposited: 1_000,
        withdrawn: 100 + 150,
        refunded: 0,
        remaining: 500,
 main
    }
    .assert_holds();
}
```

 fix/emdevelopa-tokens-money-docs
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

## Overflow in a payout accumulator (#550)

Individually valid positive `i128` payout entries (`0 < amount <= i128::MAX`) can still overflow when summed into a batch accumulator or combined with `remaining` in `Conservation`. Contract entry points must accumulate with `checked_add` and reject overflow with a structured contract error.

### Numeric fixture and invariant

- **Inputs (both valid `i128` values):** `payout_a = i128::MAX - 10`, `payout_b = 20`
- **Checked accumulator result:** `(i128::MAX - 10).checked_add(20) == None` (must return `Err` instead of wrapping)
- **Boundary-safe Conservation fixture:** `Conservation { deposited: i128::MAX, withdrawn: i128::MAX - 10, refunded: 0, remaining: 10 }.assert_holds()`

```rust
use soroban_testkit::money::{adversarial_amounts, Conservation};

fn accumulate_payouts_checked(payouts: &[i128]) -> Result<i128, &'static str> {
    let mut total: i128 = 0;
    for &amount in payouts {
        if amount < 0 {
            return Err("negative payout");
        }
        total = total.checked_add(amount).ok_or("payout accumulator overflow")?;
    }
    Ok(total)
}

#[test]
fn checked_accumulator_rejects_sum_past_i128_max() {
    let boundary = adversarial_amounts();
    assert!(boundary.contains(&i128::MAX));

    let payout_a = i128::MAX - 10;
    let payout_b = 20_i128;

    assert_eq!(
        accumulate_payouts_checked(&[payout_a, payout_b]),
        Err("payout accumulator overflow")
    );

    // Non-overflowing split at the upper boundary satisfies Conservation.
    Conservation {
        deposited: i128::MAX,
        withdrawn: i128::MAX - 10,
        refunded: 0,
        remaining: 10,
    }
    .assert_holds();
}
```

### Failing counterexample

Using wrapping arithmetic hides overflow into a negative total, and passing overflowing components to `Conservation::assert_holds()` fails cleanly inside `checked_add`:

```rust
#[test]
#[should_panic(expected = "conservation check overflowed summing withdrawn")]
fn conservation_catches_overflowing_payout_components() {
    // Regression check: `withdrawn + remaining` exceeds `i128::MAX` even though each field fits `i128`.
    Conservation {
        deposited: i128::MAX,
        withdrawn: i128::MAX - 10,
        refunded: 0,
        remaining: 20,
    }
    .assert_holds();
}
```

## Zero-value transfer invariants (#551)

Zero-amount calls test two orthogonal requirements: **balance conservation** (balances must not shift) and **call acceptance policy** (whether the entry point treats `0` as a valid no-op or rejects it with an error). Asserting unchanged balances alone does not prove whether a zero-value call was accepted or rejected.

### Numeric fixture and invariant

- **Starting balances:** `alice = 500`, `escrow = 500` (`deposited = 1_000`)
- **Operation:** `transfer_zero(&alice, &bob, 0)`
- **Invariant 1 (Accounting):** Regardless of whether `0` returns `Ok(())` or `Err(...)`, all participant balances stay unchanged (`500`, `500`, `0`) and `Conservation { deposited: 1_000, withdrawn: 0, refunded: 0, remaining: 1_000 }.assert_holds()`.
- **Invariant 2 (Call policy):** Assert `result.is_ok()` (for no-op contracts / SAC `mint_raw(&alice, 0)`) or `result == Err(ZeroAmount)` explicitly in addition to conservation.

```rust
use soroban_testkit::core::TestEnv;
use soroban_testkit::money::Conservation;

fn strict_transfer_stub(sender_balance: &mut i128, amount: i128) -> Result<(), &'static str> {
    if amount <= 0 {
        return Err("zero-value transfer rejected");
    }
    *sender_balance -= amount;
    Ok(())
}

#[test]
fn zero_value_call_separates_balance_conservation_from_call_policy() {
    let env = TestEnv::new();
    let token = env.token();
    let alice = env.address();
    token.mint_raw(&alice, 500);

    // Policy A (SAC mint no-op): zero mint is accepted without mutating balances.
    token.mint_raw(&alice, 0);
    token.assert_balance(&alice, 500);

    // Policy B (strict contract): zero transfer is explicitly rejected AND balances remain intact.
    let mut alice_bal = 500_i128;
    assert_eq!(strict_transfer_stub(&mut alice_bal, 0), Err("zero-value transfer rejected"));
    assert_eq!(alice_bal, 500);

    Conservation {
        deposited: 500,
        withdrawn: 0,
        refunded: 0,
        remaining: 500,
 main
    }
    .assert_holds();
}
```

### Failing counterexample

 fix/emdevelopa-tokens-money-docs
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

If a buggy fee hook or counter charges a `1`-unit base fee before checking `amount == 0`, balances change even on a `0` transfer and `Conservation::assert_holds()` catches the leaked unit immediately:

```rust
#[test]
#[should_panic(expected = "conservation violated: deposited=500 withdrawn=0 refunded=0 remaining=499 delta=1")]
fn zero_transfer_that_deducts_flat_fee_fails_conservation() {
    // Regression check: charging a 1-stroop flat fee on a rejected/zero call leaks 1 unit from remaining.
    Conservation {
        deposited: 500,
        withdrawn: 0,
        refunded: 0,
        remaining: 499,
 main
    }
    .assert_holds();
}
```
