import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewWorkOrderPhase, WORKORDER_PHASES } from '../devnet/workorder/lifecycle.ts';
import type { Catalog, VerifiedAgent, VerifiedWorkOrder } from '../devnet/catalog.ts';
import { DEVNET_MANIFEST } from '../config/devnet-manifest.ts';
import type { LiveWorkOrder } from '../devnet/workorder/liveOrder.ts';

const order = {
  work_order_account: '4'.repeat(32), work_order_id: 'a'.repeat(64),
  creator: '5'.repeat(32), protocol_config: '6'.repeat(32),
  token_mint: DEVNET_MANIFEST.token_mint, token_program: DEVNET_MANIFEST.token_program,
  required_capabilities: 3, execution_deadline: 2_000_000_000,
  is_open: false, status: 'Draft', provenance: 'ONCHAIN_VERIFIED',
} as VerifiedWorkOrder;
const agent = { agent_account: '9'.repeat(32), agent_id: 'b'.repeat(64),
  owner: 'A'.repeat(32), signing_authority: 'B'.repeat(32),
  protocol_config: order.protocol_config, capabilities: 3,
  active: true, status: 'Active', provenance: 'ONCHAIN_VERIFIED',
} as VerifiedAgent;
const catalog = { agents: [agent], workorders: [order],
  expiresAt: '2035-01-01T00:00:00Z', snapshotSha: 'c'.repeat(64),
  provenance: { network: DEVNET_MANIFEST.network,
    genesis_hash: DEVNET_MANIFEST.genesis_hash,
    program_id: DEVNET_MANIFEST.program_id,
    idl_sha256: DEVNET_MANIFEST.idl_sha256,
    mint: DEVNET_MANIFEST.token_mint,
    token_program: DEVNET_MANIFEST.token_program } } as Catalog;
const wallet = { status: 'CONNECTED', networkStatus: 'NETWORK_UNVERIFIED',
  address: order.creator } as const;
const input = { catalog, wallet, rpcIdentityVerified: true, now: 1_800_000_000_000 };

test('every lifecycle step remains blocked even with a connected wallet and verified RPC', () => {
  const states = ['Draft', 'Draft', 'Open', 'Claimed', 'Submitted', 'Verified'] as const;
  for (let i = 0; i < WORKORDER_PHASES.length; i++) {
    const phase = WORKORDER_PHASES[i];
    const current = { ...order, status: states[i], is_open: states[i] === 'Open' };
    const populated = { ...catalog, workorders: [current] };
    const review = reviewWorkOrderPhase({ ...input, phase,
      catalog: populated, order: phase === 'CREATE' ? undefined : current });
    assert.equal(review.stage, 'INSUFFICIENT_DATA');
    assert.equal(review.mayRequestSignature, false);
    assert.ok(review.blockers.includes('WALLET_NETWORK_UNVERIFIED'));
    assert.equal(review.simulationResult, null);
    assert.equal(review.transactionDigest, null);
    assert.equal(review.amountBaseUnits, null);
    assert.equal(review.estimatedFeeLamports, null);
    assert.equal(review.expectedPayoutBaseUnits, null);
    assert.equal(review.expectedRefundBaseUnits, null);
  }
});

test('wrong actor, sequence, substituted record and stale index cannot authorize funding', () => {
  const wrongActor = reviewWorkOrderPhase({ ...input, phase: 'FUND', order,
    wallet: { ...wallet, address: agent.signing_authority } });
  assert.ok(wrongActor.blockers.includes('ROLE_NOT_AUTHORIZED'));
  const wrongState = reviewWorkOrderPhase({ ...input, phase: 'FUND',
    order: { ...order, status: 'Settled' } });
  assert.ok(wrongState.blockers.includes('ORDER_OUT_OF_SEQUENCE'));
  const substituted = reviewWorkOrderPhase({ ...input, phase: 'FUND',
    order: { ...order, work_order_id: 'e'.repeat(64) } });
  assert.ok(substituted.blockers.includes('ORDER_OUT_OF_SEQUENCE'));
  const expired = reviewWorkOrderPhase({ ...input, phase: 'FUND', order,
    catalog: { ...catalog, expiresAt: '2020-01-01T00:00:00Z' } });
  assert.ok(expired.blockers.includes('SNAPSHOT_EXPIRED'));
  assert.equal(expired.mayRequestSignature, false);
});

test('agent claim needs active matching authority and capabilities', () => {
  const open = { ...order, status: 'Open' as const, is_open: true };
  const source = { ...catalog, workorders: [open] };
  const valid = reviewWorkOrderPhase({ ...input, phase: 'CLAIM', order: open,
    catalog: source, wallet: { ...wallet, address: agent.signing_authority } });
  assert.ok(!valid.blockers.includes('ROLE_NOT_AUTHORIZED'));
  assert.equal(valid.mayRequestSignature, false);
  for (const changed of [{ ...agent, active: false },
    { ...agent, capabilities: 1 },
    { ...agent, protocol_config: 'D'.repeat(32) }]) {
    const rejected = reviewWorkOrderPhase({ ...input, phase: 'CLAIM', order: open,
      catalog: { ...source, agents: [changed] },
      wallet: { ...wallet, address: agent.signing_authority } });
    assert.ok(rejected.blockers.includes('ROLE_NOT_AUTHORIZED'));
  }
});

test('wallet disconnect, wrong network and unavailable RPC stay explicit', () => {
  const disconnected = reviewWorkOrderPhase({ ...input, phase: 'FUND', order,
    wallet: { status: 'DISCONNECTED', networkStatus: 'NETWORK_UNVERIFIED', address: null } });
  assert.ok(disconnected.blockers.includes('WALLET_DISCONNECTED'));
  const wrongNetwork = reviewWorkOrderPhase({ ...input, phase: 'FUND', order,
    wallet: { ...wallet, networkStatus: 'WRONG_NETWORK' }, rpcIdentityVerified: false });
  assert.ok(wrongNetwork.blockers.includes('WRONG_NETWORK'));
  assert.ok(wrongNetwork.blockers.includes('RPC_IDENTITY_UNVERIFIED'));
  assert.equal(wrongNetwork.mayRequestSignature, false);
});

test('public snapshot cannot prove submission or verification authority', () => {
  for (const [phase, status] of [['SUBMIT', 'Claimed'], ['VERIFY', 'Submitted']] as const) {
    const current = { ...order, status };
    const review = reviewWorkOrderPhase({ ...input, phase, order: current,
      catalog: { ...catalog, workorders: [current] },
      wallet: { ...wallet, address: agent.signing_authority } });
    assert.ok(review.blockers.includes('ROLE_NOT_PROVEN'));
    assert.equal(review.escrowAccount, null);
  }
});

test('alternate genesis, mint and inconsistent Open flag are rejected explicitly', () => {
  const alternateGenesis = reviewWorkOrderPhase({ ...input, phase: 'FUND', order,
    catalog: { ...catalog, provenance: { ...catalog.provenance,
      genesis_hash: 'alternate' } } });
  assert.ok(alternateGenesis.blockers.includes('APPROVED_CONTEXT_MISMATCH'));
  const alteredMint = reviewWorkOrderPhase({ ...input, phase: 'FUND',
    order: { ...order, token_mint: 'wrong-mint' } });
  assert.ok(alteredMint.blockers.includes('APPROVED_CONTEXT_MISMATCH'));
  const inconsistentOpen = reviewWorkOrderPhase({ ...input, phase: 'CLAIM',
    order: { ...order, status: 'Open', is_open: false } });
  assert.ok(inconsistentOpen.blockers.includes('APPROVED_CONTEXT_MISMATCH'));
});

test('a matching live account can establish a role candidate but never unlock signature', () => {
  const claimed = { ...order, status: 'Claimed' as const };
  const live = { provenance: 'LIVE_RPC_READ_ONLY', slot: 100,
    status: 'Claimed', workOrderPda: claimed.work_order_account,
    claimedAgent: agent.agent_account, verifier: 'C'.repeat(32),
    escrowPda: 'D'.repeat(32), escrowBalanceBaseUnits: '1000000',
    totalAmountBaseUnits: '1000000', beneficiary: agent.owner,
    paymentModel: 'Fixed', completionBps: null,
    expectedPayoutBaseUnits: null, expectedRefundBaseUnits: null } as LiveWorkOrder;
  const review = reviewWorkOrderPhase({ ...input, phase: 'SUBMIT', order: claimed,
    catalog: { ...catalog, workorders: [claimed] }, live,
    wallet: { ...wallet, address: agent.signing_authority } });
  assert.ok(!review.blockers.includes('LIVE_ACCOUNT_REQUIRED'));
  assert.ok(!review.blockers.includes('ROLE_NOT_PROVEN'));
  assert.ok(review.blockers.includes('WALLET_NETWORK_UNVERIFIED'));
  assert.equal(review.mayRequestSignature, false);
  const changed = reviewWorkOrderPhase({ ...input, phase: 'SUBMIT', order: claimed,
    catalog: { ...catalog, workorders: [claimed] },
    live: { ...live, workOrderPda: 'X'.repeat(32) },
    wallet: { ...wallet, address: agent.signing_authority } });
  assert.ok(changed.blockers.includes('LIVE_ACCOUNT_REQUIRED'));
});
