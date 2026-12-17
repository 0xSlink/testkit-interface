# auth module

> **Library API, not a CLI subcommand.** The `soroban-testkit` executable
> offers `coverage`, `limits`, `audit` and `help` (see
> `soroban-testkit --help`). It has no `auth` command or auth-specific
> flags. The `soroban_testkit::auth` module is used in Rust tests run with
> `cargo test`, not from the CLI.

`soroban_testkit::auth` checks that privileged entry points reject callers who are not allowed to call them.

## API overview

- `AuthMatrix::new(&env)` — creates a privilege matrix bound to `TestEnv` to verify allowed and disallowed callers across entry points.
- `.entry_point(name, allowed, invoke)` — registers an entry point with its slice of authorized addresses and a closure that returns `Ok(())` on success or `Err(...)` on rejection.
- `.assert_enforced()` — runs every registered entry point against both its allowed callers and all other known addresses, panicking with the full matrix on any mismatch.
- `env.assert_requires_auth(|| { ... })` — asserts that a single contract call fails when invoked without authorization.

## Quick start

1. Add the crate: `cargo add --dev soroban-testkit`.
2. Create a `TestEnv` and generate test identities with `env.address()`.
3. Register each entry point with `AuthMatrix::new(&env).entry_point(name, allowed, invoke)`.
4. Call `.assert_enforced()` to verify that allowed callers succeed and every other known caller is rejected.

## Runnable example

Put this in a test file of your contract crate (for example `tests/auth.rs`), with `soroban-testkit` as a dev-dependency, then run `cargo test`:

```rust
use soroban_testkit::auth::AuthMatrix;
use soroban_testkit::core::TestEnv;

#[test]
fn only_owner_can_withdraw() {
    let env = TestEnv::new();
    let owner = env.address();
    let other = env.address();

    AuthMatrix::new(&env)
        // `deposit` is open to both, which makes `other` a known caller.
        .entry_point("deposit", &[owner.clone(), other.clone()], |_caller| Ok(()))
        // `withdraw` must accept `owner` only.
        .entry_point("withdraw", &[owner.clone()], |caller| {
            if *caller == owner {
                Ok(())
            } else {
                Err(soroban_sdk::Error::from_contract_error(1))
            }
        })
        .assert_enforced();
}
```

This example illustrates matrix semantics with ordinary closures rather
than invoking a deployed contract. In a real integration test, each closure
calls the generated `try_*` contract-client method with per-call
`mock_auths` using `MockAuth` and `MockAuthInvoke` for the tested caller,
function and arguments. Map successful client calls to `Ok(())` and
rejections to `Err(...)`. Do not use `mock_all_auths`, which bypasses
the authorization checks the matrix must verify.

For a single call, use `env.assert_requires_auth(|| { /* call without auth */ })`.
This helper catches *any panic*, so ensure the invocation would otherwise
succeed; an unrelated contract panic can otherwise produce a false positive.

## Common failure modes

- **`auth matrix violated ... expected to be rejected but succeeded`**: the entry point does not call `require_auth` on the right address. The message names the entry point and the caller, followed by the full grid.
- **`expected to succeed but was rejected`**: an allowed caller was rejected. The closure is usually mocking auth for the wrong function name or arguments.
- **A gap nobody notices**: the matrix only cross-checks addresses listed as `allowed` on some entry point. An attacker address that appears nowhere is never tried, so add it to an open entry point (as `other` above) or the test passes without checking it.
- **`expected the call to fail without authorization, but it succeeded`**: from `assert_requires_auth`. The closure returned normally, so the call did not require auth.
- **Closure always returns `Ok`**: mapping every result to `Ok(())` hides rejections. Return `Err` whenever the `try_*` call fails.

## CLI help terminology

Run `soroban-testkit --help` for the executable's supported workflows: `coverage`, `limits`, and `audit`. The CLI doesn't run `AuthMatrix` directly. For this module, the commands are `cargo add --dev soroban-testkit` to install the Rust testing crate and `cargo test` to execute your authorization tests. The method names `.entry_point(...)` and `.assert_enforced()` are **Rust methods**, not flags or subcommands.

## Version and compatibility

- **Current version**: Soroban SDK 27.0.x and later.
- **Minimum Rust version**: Rust 1.84 or later with the `wasm32v1-none` target.
- **Stellar network support**: Compatible with Testnet and Mainnet authorization semantics (`require_auth` and `require_auth_for_args`).
- **Mocking behavior**: Works with `env.mock_auths(...)` and generated `try_*` client methods so unauthorized calls return `Err` instead of panicking.
- **Known considerations**:
  - **Do not mix `mock_all_auths` with `AuthMatrix`**: enabling `mock_all_auths` globally bypasses `require_auth` checks and causes unauthorized callers to succeed.
  - **Register every test actor**: `AuthMatrix` only tests addresses that appear as `allowed` on at least one entry point; include an unprivileged address on an open entry point or register a dedicated probe.
  - **Use `try_*` client methods**: non-`try` client methods panic on authorization failures instead of returning `Err`, which prevents `AuthMatrix` from inspecting the rejection.

## Troubleshooting FAQ

- **Why does an unauthorized caller succeed in `AuthMatrix`?**
  Global auth mocking (`mock_all_auths`) is enabled, or the entry point never calls `require_auth()`. Remove `mock_all_auths()` from auth tests and mock per-call auths for the tested caller with `try_*` client methods.
- **Why did `AuthMatrix` pass even though an unprivileged address was not rejected?**
  `AuthMatrix` only tests addresses that appear in at least one entry point's `allowed` slice. Register the unprivileged address as allowed on an open entry point (such as `deposit` or a read-only probe) so it becomes a known caller.
- **Why does my test panic instead of returning `Err` for disallowed callers?**
  The closure invokes the standard contract client method, which panics on `HostError`/`AuthError`. Call the generated `try_*` client method inside the closure and map `Ok`/`Err` so `AuthMatrix` can inspect rejections.
- **Why does `env.assert_requires_auth` fail with "succeeded without authorization"?**
  The contract entry point did not invoke `address.require_auth()` or `require_auth_for_args()` before returning. Add `require_auth()` on the authorizing address at the start of the privileged contract method.

## Delegated spender authorization matrix (#552)

SEP-41 allowances separate two distinct authorization steps:

1. **Granting an allowance (`approve`):** requires **`owner`** authorization (`owner.require_auth()` / `MockAuth` for `owner`). Only `owner` may create or update an allowance for `spender`; neither `spender`, `recipient`, nor an unprivileged `other` account can authorize `approve`.
2. **Spending an allowance (`transfer_from`):** once `approve` has recorded an allowance, spending it requires **`spender`** authorization (`spender.require_auth()` / `MockAuth` for `spender`). Even though `owner` granted the allowance, `owner` cannot execute `transfer_from` on behalf of `spender`, and `recipient` / `other` are rejected.

### Actors, permissions, and expected outcomes

| Entry point | Required permission | `owner` | `spender` | `recipient` | `other` (candidate) |
| --- | --- | --- | --- | --- | --- |
| `approve(owner, spender, amount, live_until)` | `owner.require_auth()` | Allowed | Denied | Denied | Denied |
| `transfer_from(spender, owner, recipient, amount)` | `spender.require_auth()` | Denied | Allowed | Denied | Denied |

```rust
use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
use soroban_sdk::token::TokenClient;
use soroban_sdk::{IntoVal, MuxedAddress};
use soroban_testkit::auth::AuthMatrix;
use soroban_testkit::core::TestEnv;

#[test]
fn delegated_spender_matrix_separates_owner_approve_from_spender_transfer() {
    let env = TestEnv::new();
    let token = env.token();
    let owner = env.address();
    let spender = env.address();
    let recipient = env.address();
    let other = env.address();

    token.mint_raw(&owner, 1_000);
    let token_client = TokenClient::new(env.env(), &token.address());
    let expiration = env.sequence() + 100;

    // Seed an allowance so `transfer_from` can succeed when `spender` actually signs.
    token_client
        .mock_auths(&[MockAuth {
            address: &owner,
            invoke: &MockAuthInvoke {
                contract: &token.address(),
                fn_name: "approve",
                args: (owner.clone(), spender.clone(), 400_i128, expiration).into_val(env.env()),
                sub_invokes: &[],
            },
        }])
        .approve(&owner, &spender, &400, &expiration);

    AuthMatrix::new(&env)
        .candidate(&other)
        .entry_point("approve", std::slice::from_ref(&owner), |caller| {
            let res = TokenClient::new(env.env(), &token.address())
                .mock_auths(&[MockAuth {
                    address: caller,
                    invoke: &MockAuthInvoke {
                        contract: &token.address(),
                        fn_name: "approve",
                        args: (owner.clone(), spender.clone(), 400_i128, expiration).into_val(env.env()),
                        sub_invokes: &[],
                    },
                }])
                .try_approve(&owner, &spender, &400, &expiration);
            match res {
                Ok(Ok(())) => Ok(()),
                _ => Err(soroban_sdk::Error::from_contract_error(1)),
            }
        })
        .entry_point("transfer_from", std::slice::from_ref(&spender), |caller| {
            let res = TokenClient::new(env.env(), &token.address())
                .mock_auths(&[MockAuth {
                    address: caller,
                    invoke: &MockAuthInvoke {
                        contract: &token.address(),
                        fn_name: "transfer_from",
                        args: (spender.clone(), owner.clone(), recipient.clone(), 100_i128).into_val(env.env()),
                        sub_invokes: &[],
                    },
                }])
                .try_transfer_from(&spender, &owner, &MuxedAddress::from(recipient.clone()), &100);
            match res {
                Ok(Ok(())) => Ok(()),
                _ => Err(soroban_sdk::Error::from_contract_error(1)),
            }
        })
        .assert_enforced();

    // Regression check: unauthenticated `transfer_from` without `spender` signature fails immediately.
    env.assert_requires_auth(|| {
        TokenClient::new(env.env(), &token.address()).transfer_from(
            &spender,
            &owner,
            &MuxedAddress::from(recipient.clone()),
            &100,
        );
    });
}
```

### Before and after regression check

- **Before (insecure pattern):** Using `env.env().mock_all_auths()` before `transfer_from` hides whether `spender.require_auth()` was actually called, allowing any known actor (`owner`, `recipient`, or `other`) to pass silently.
- **After (enforced matrix):** Per-caller `MockAuth` with `.candidate(&other)` and `.assert_enforced()` proves only `owner` passes `approve` and only `spender` passes `transfer_from`, while `env.assert_requires_auth` confirms unauthenticated calls trap cleanly.
