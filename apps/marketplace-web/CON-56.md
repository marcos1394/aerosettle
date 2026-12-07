# CON-56 — Human-signed Devnet WorkOrder lifecycle

## State on 4 December 2026

CON-56 remains **in progress** in PR #60. The full marketplace frontend now integrates finalized Devnet WorkOrder lookup and unsigned `CREATE` and `FUND` preparation. Its public build does not request wallet signatures or submit WorkOrders; a local development control can request one `CREATE` signature and discard it solely for interoperability testing. The published Cloudflare release predates these changes; deployment requires a separate exact release and destination approval. Mainnet stays disabled.

The user asked that integration and testing happen in the actual marketplace. The separate wallet diagnostic page was removed. The relevant routes are `/app/missions/prepare` for `CREATE`, `/app/missions` for direct lookup, and `/app/missions/:pubkey` for live detail and `FUND`. The live detail reads a finalized WorkOrder from the approved Devnet RPC, derives its PDA, validates owner, discriminator, ProtocolConfig, test mint and economic terms, and checks escrow identity and balance when present. A recently created order can be inspected before the public catalog includes it. An account read is **not** proof of transaction finalization or economic reconciliation.

The `CREATE` form uses the connected public wallet as creator and fee payer. It verifies the approved IDL, deployed program and test mint, live ProtocolConfig, chain clock, deadlines and absent PDA. It builds one Anchor instruction, quotes a fresh blockhash, fee and rent, simulates exact unsigned bytes and displays the accounts, inputs, message SHA-256 and approval SHA-256. A changed form or wallet clears the preparation. A real Devnet unsigned `CREATE` simulation passed; no WorkOrder was created.

`FUND` is available for a live `Draft` WorkOrder and its creator. It rechecks program/IDL/mint, WorkOrder, ProtocolConfig, chain time, creator ATA mint/owner/balance and absent escrow before building and simulating the exact unsigned message with bounded fee/rent. Wrong owner, insufficient test tokens and an existing escrow fail before simulation. No tokens move during preparation.

The SDK has approved-IDL builders for all six phases with independent CON-36 instruction parity, PDA, signer and destination checks. `CLAIM`, `SUBMIT`, `VERIFY` and `SETTLE` are **not yet integrated into the browser**. The existing six-phase review remains informational and fail-closed.

## Wallet and network boundary

Wallet Standard declares compatible chains but does not attest a persistent active network. The owner accepted a per-operation Devnet binding after real Phantom and Solflare tests. Each eventual operation must use a verified Devnet blockhash, request `chain='solana:devnet'`, validate the signature against the unchanged exact message, and submit only through the approved Devnet RPC after distinct human approval. `NETWORK_UNVERIFIED` remains visible. Connection is not standing permission.

The owner tested real Phantom and Solflare connection in an isolated Chrome profile. Both announced `standard:connect`, `standard:disconnect`, `standard:events` and `solana:signTransaction` and connected approved public test accounts. The removed diagnostic page's earlier Phantom signature attempt was rejected by its exact-message checker. In the actual marketplace, a **local development only** `CREATE` signature proof now requests `chain='solana:devnet'` after an exact unsigned simulation and explicit checkbox, checks the fresh blockhash and absent PDA, verifies returned signed bytes and discards them. The owner reported `EXACT_SIGNATURE_VERIFIED_AND_DISCARDED` for both real Phantom and Solflare on 4 December 2026. The Solflare test was solely signature interoperability; it did not assign Solflare the creator role or send a CREATE. Evidence is `evidence/con56/real-wallet-main-marketplace.json`, with `OWNER_REPORTED_MANUAL_TEST` provenance and no signed bytes or screenshots. Vite eliminates this module and button from the public Devnet build. Unit tests cover unchanged/altered signed messages, wallet changes and no broadcast. Consent rejection, account/network changes during signing, Solflare's agent role and recovery still need live extension evidence.

## Approved Devnet test-account setup

The owner approved setup plan ID `c8ca1b896533bc547c6f06e9a9671b14811586a1f4d5db0a64d8c9b5800eada5`. It was simulated with message SHA-256 `9c0bc65def059103ceb72f0580ca2420f1c87fe276c12b57ff20dd65f42c93db` and five bounded instructions. The transaction finalized at slot `529254100`, signature `5GyWB81T5dzmLdEjTJznmfa8Bd9GmwrYpxL32TM3K3LDGrHviVuwhCbhhGWu6ojkFaJypRwQnGqsuf8x69VU6xpu`. JSON-RPC verified exact message, instructions, fee, SOL movements and SPL effects. Phantom test account `Cb6bzg8x8CeJUQmMQ42UvqGuvcXG4iLxvcqApfh51scv` received 0.05 Devnet SOL and 1.1 test tokens. Solflare test account `GdkPB1etGQZUFTseDJz1Z3ErowbR7iWzGijCBFSyJtLS` received 0.05 Devnet SOL and an empty test-mint ATA. Total payer debit was 0.10151895 SOL, below the approved 0.10152895 SOL cap. See `evidence/con56/test-wallet-setup-plan.json` and `evidence/con56/test-wallet-setup-finalized.json`. **This approval does not authorize agent registration or any WorkOrder transaction.**

## Evidence and remaining gates

The earlier persistent Localnet E2E completed all six phases, verified SPL payouts and SQLite reconciliation after validator restart. The CON-34 five-scenario matrix and seven adverse Localnet simulations passed. Reports are in `evidence/con56/localnet/`, `localnet-matrix/` and `localnet-adversarial-final/`. Controlled signers do not replace real browser wallet evidence.

The Transaction SDK has 16 passing tests. The marketplace suite has 108 passing tests including unsigned `CREATE` and `FUND` simulation, negative RPC/owner/balance/escrow cases and mocked local signature checks. TypeScript and Devnet build pass. The Devnet bundle gate still reports `TRANSACTION_SIGNING_ENABLED=false` and rejects signing/sending capabilities. CI must be rerun for the next pushed SHA. The earlier CON-46 gate failure was an expired dependency exception. Compatible fixes updated `react-router`, `cross-spawn`, `terser` and `ws`; GitHub withdrew the old `picomatch` advisory, so its exception was removed. The owner approved renewing only the existing `bigint-buffer`, `stream-json` and `uuid` exceptions through 31 December 2026. The local npm dependency audit now reports `VERIFIED_WITH_EXCEPTIONS`; see `evidence/con56/security-audit.json`.

| Criterion | Current result |
| --- | --- |
| Approved six-phase Anchor builders | SDK parity passed; browser integration complete for unsigned `CREATE` and `FUND` only |
| Real wallet context and exact signing | Owner-reported sign-only exact-message success for Phantom and Solflare in actual local marketplace; active network setting and full role/change/rejection matrix pending |
| Human approval, idempotent submission and recovery | Pending; no WorkOrder transaction sent |
| Localnet lifecycle and reconciliation | Passed with controlled signers; extension consent tests pending |
| Devnet E2E and Economic Ledger reconciliation | Pending exact WorkOrder manifest and separate human approval |
| Public Cloudflare release | Pending exact release ID and destination approval |

Next: integrate live agent registration and the four remaining phase adapters into the same marketplace; prove wallet signing without altered messages; add per-message consent and submit/finalize/reconcile state; prepare an exact Devnet WorkOrder manifest and seek its separate approval; run and verify E2E; then build and authorize a Cloudflare release. Keep PR #60 draft, do not merge or close Jira until these gates pass.
