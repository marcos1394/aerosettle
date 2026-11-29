# CON-56 — WorkOrder lifecycle, gated preparation

## Scope and current state

This branch starts from the CON-54 merge `83fa0cbb2e088b322ac7c417f0d835042dc2ce08`. It adds a Devnet WorkOrder operation review for `CREATE → FUND → CLAIM → SUBMIT → VERIFY → SETTLE` to the premium marketplace. It does **not** enable transaction construction in the public build, wallet signing, submission, payments, or settlement. The public page remains read-only. CON-56 is a prepared phase, not complete E2E.

The existing on-chain protocol and approved CON-35 IDL are unchanged. `tools/integration/devnet/workorder_matrix.cjs` already contains an approval-gated Devnet runner with actual instruction encoding, PDA, mint, escrow, signer, fee, simulation, finalization, and SPL balance checks for controlled test scenarios. It uses protected local keypairs and is **not** a browser wallet integration. `packages/transaction-sdk` currently builds only an unsigned Localnet create instruction and enforces the Localnet genesis. The frontend must not reuse that Localnet builder with a Devnet label.

## Trust boundary

CON-54 establishes a connected public account, but the wallet announces compatible chains rather than proving its active chain. The public CON-59 index pins a finalized Devnet snapshot for discovery, but the index omits live economic terms, escrow, frozen beneficiary, verifier, balances, fees, and blockhash. A verified RPC identity is independent of the wallet's active network. These three observations cannot collectively authorize a transaction.

The `reviewWorkOrderPhase` function takes the current wallet and verified index state. It rejects a disconnected or wrong-network wallet, unavailable or expired snapshot, wrong WorkOrder sequence, creator mismatch on `FUND`, and an inactive or under-capable agent signer on `CLAIM`. It marks `SUBMIT` and `VERIFY` role proof unavailable because the public index omits claimed agent and verifier. Even when a role is a plausible candidate, the result is `INSUFFICIENT_DATA`, `mayRequestSignature=false`, with no transaction digest or simulation result. Amounts, fees, payout, refund and escrow are `null`, never fabricated as zero.

| Phase | Required on-chain pre-state | Human authority to check | Current UI result |
| --- | --- | --- | --- |
| CREATE | No account at derived PDA | Creator | Review of approved context; no unsigned transaction |
| FUND | Draft | Creator | Published status and creator check; live escrow/amount required |
| CLAIM | Open | Active compatible agent signing authority | Candidate check against index; live agent and WorkOrder required |
| SUBMIT | Claimed | Claimed agent signing authority | Claim identity unavailable in public index |
| VERIFY | Submitted | Assigned verifier | Verifier identity unavailable in public index |
| SETTLE | Verified | Human fee payer plus exact beneficiaries | Beneficiary, vault and payout unavailable in public index |

All phases display the approved Devnet genesis, program, IDL hash, mint and SPL Token Program. The WorkOrder PDA shown on an existing order is the published account address; the UI does not claim to have freshly derived or validated it against RPC for a transaction. The preview names each missing field explicitly. The Devnet build gate still rejects signing and sending features.

The Wallet Standard design discusses a chain argument and cluster-specific simulation, but does not provide an active-wallet-network attestation through `standard:connect` ([Solana extensions](https://github.com/wallet-standard/wallet-standard/blob/master/extensions/solana.md), [design notes](https://github.com/wallet-standard/wallet-standard/blob/master/DESIGN.md)). The design notes themselves warn that they may be outdated; a future signing proposal must validate actual Phantom and Solflare behavior with a per-operation Devnet chain binding, an exact transaction digest and fresh simulation. A wallet connection or prior signature is not standing permission.

## Transaction work still required

1. Obtain fresh finalized RPC accounts and verify genesis, deployed ProgramData, IDL, ProtocolConfig, mint decimals/owner, WorkOrder and agent PDAs, escrow, frozen beneficiary, token account owners and balances. Reject snapshot-only authority and changed state.
2. Build each instruction from the approved IDL and derive the exact account metas and Borsh payload. Reuse the proven CON-36 ABI logic in a browser-compatible, audited library; do not duplicate the protocol ad hoc.
3. Pin a recent Devnet blockhash, quote the actual fee, simulate the exact unsigned message, and bind the full preview to its message digest. If state, account, blockhash or digest changes, clear approval and simulate again.
4. Prove a per-operation wallet network binding for real Phantom and Solflare, with no Mainnet fallback. Require explicit human review and approval for each exact message. Add concurrency lock and persistent idempotency/recovery by signed signature and WorkOrder phase.
5. Track `SUBMITTED`, `CONFIRMED`, `FINALIZED` and `RECONCILED` separately with real JSON-RPC transaction and SPL balance evidence. Recovery after disconnect, refresh, expiration and RPC failure must never infer success from a send response alone.
6. Run Localnet E2E and negative cases. Prepare a separate exact Devnet execution manifest with public test wallets, mint, instructions, maximum token amounts/fees and integrity hashes; obtain human approval before any new Devnet transaction. Cloudflare publication requires a distinct release ID/destination approval. CI must remain read-only.

## Evidence and validation

`evidence/con56/preparation.json` records the current phase and gates. `src/app/workorder-lifecycle.test.ts` covers all six steps, creator and agent authority mismatch, substituted and stale records, wrong sequence/network, alternate genesis/mint and missing role proof. Local validation passed 94 web tests (six new lifecycle cases), 10 transaction SDK tests, TypeScript, Localnet and Devnet builds, both build gates and `git diff --check`. A local browser at 450 px rendered the creation review with missing data shown explicitly and no signing control. The local index was unavailable during that visual check, so it was not a live RPC or simulation test. No `LIVE_RPC`, `FINALIZED`, or `RECONCILED` claim is made for a transaction under CON-56.

CON-54 manual smoke has also been corrected in `evidence/con54/real-wallet-e2e.json` and `CON-54.md`: the owner reported successful connect, disconnect and reconnect in both real extensions. The full extension matrix remains pending and did not prove the active network.

## Acceptance status

The six-step review UI and fail-closed role/status gate are prepared. Exact builders, simulations, network-bound signing, idempotent submission, Localnet and Devnet E2E, and economic reconciliation remain pending. Do not merge CON-56 or close Jira as complete on this evidence alone.
