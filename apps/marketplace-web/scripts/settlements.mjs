import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DEVNET_MANIFEST as devnet } from '../src/config/devnet-manifest.ts';

const read = file => JSON.parse(readFileSync(new URL('../../../evidence/con36/' + file, import.meta.url)));
export const digest = text => createHash('sha256').update(text).digest('hex');

// Only project the historical cohort reconciled by CON-36. Never derive a payment
// from a WorkOrder status, or expose raw RPC responses and wallet metadata.
export function history(load = read) {
  const matrix = load('verified-matrix.json');
  const { network, genesis_hash, program_id, mint } = matrix;
  assert.equal(network, devnet.network);
  assert.equal(genesis_hash, devnet.genesis_hash);
  assert.equal(program_id, devnet.program_id);
  assert.equal(mint, devnet.token_mint);
  assert.equal(matrix.receipts.length, matrix.settlement_count);
  const orders = new Set();
  const signatures = new Set();
  const items = matrix.receipts.map(receipt => {
    const { scenario, transaction_signature, slot, evidence_hash, operator_payout, creator_refund } = receipt;
    assert.match(scenario, /^E2E-0[1-7]-[a-z-]+$/);
    assert.equal(receipt.ledger_status, 'RECONCILED');
    assert.equal(receipt.provenance, 'LIVE_RPC');
    assert.match(evidence_hash, /^[a-f0-9]{64}$/);
    const record = load('matrix/' + scenario + '.json');
    const { manifest_id, ...plan } = load('matrix/plans/' + scenario + '-settle.json');
    assert.equal(digest(JSON.stringify(plan)), manifest_id);
    for (const entry of [record, plan]) {
      assert.equal(entry.network, network);
      assert.equal(entry.genesis_hash, genesis_hash);
      assert.equal(entry.program_id, program_id);
      assert.equal(entry.scenario, scenario);
      assert.equal(entry.work_order_pda, plan.work_order_pda);
    }
    assert.equal(plan.test_mint, mint);
    assert.equal(record.token_mint, mint);
    assert.equal(plan.instruction_program, program_id);
    assert.equal(plan.phase, 'settle');
    assert.ok(!orders.has(plan.work_order_pda));
    orders.add(plan.work_order_pda);
    const events = [...record.events];
    if (scenario === 'E2E-01-full') {
      const created = load('e2e-01-create-verified.json');
      assert.equal(created.verification_status, 'VERIFIED');
      assert.equal(created.work_order_pda, plan.work_order_pda);
      assert.equal(created.genesis_hash, genesis_hash);
      assert.equal(created.mint_pubkey, mint);
      events.unshift({ ...created, phase: 'create', state: 'FINALIZED', transaction_error: null });
    }
    const timeline = events.map(({ phase, signature, slot, state, anchor_error_code, transaction_error }) => {
      assert.match(signature, /^[1-9A-HJ-NP-Za-km-z]{80,88}$/);
      assert.ok(!signatures.has(signature) && Number.isSafeInteger(slot) && slot > 0);
      signatures.add(signature);
      assert.ok(state === 'FINALIZED' ? transaction_error === null :
        state === 'FINALIZED_REJECTED' && transaction_error && anchor_error_code);
      return { phase, signature, slot, rejection: anchor_error_code ?? null };
    });
    assert.deepEqual(timeline.filter(e => !e.rejection && !['register', 'donate'].includes(e.phase))
      .map(e => e.phase), ['create', 'fund', 'claim', 'submit', 'verify', 'settle']);
    const settled = events.find(e => e.phase === 'settle');
    assert.equal(settled.manifest_id, manifest_id);
    assert.equal(settled.signature, transaction_signature);
    assert.equal(settled.slot, slot);
    assert.equal(operator_payout, plan.expected_operator_payout_base_units);
    assert.equal(creator_refund, plan.expected_creator_refund_base_units);
    const before = settled.settlement_balances_before, after = settled.settlement_balances_after;
    assert.equal(after.vault, '0');
    assert.equal(BigInt(before.vault), BigInt(operator_payout) + BigInt(creator_refund));
    assert.equal(BigInt(before.vault), BigInt(plan.amount_base_units) + BigInt(plan.donated_surplus_base_units));
    const shared = plan.instruction_accounts[4].pubkey === plan.instruction_accounts[5].pubkey;
    for (const [key, amount] of [['operator', operator_payout], ['refund', creator_refund]]) {
      assert.equal(BigInt(after[key]) - BigInt(before[key]), BigInt(shared ? before.vault : amount));
    }
    return { scenario, work_order: plan.work_order_pda, agent: plan.agent_account_pda,
      escrow: plan.escrow_vault, model: plan.payment_model, completion_bps: plan.completion_bps,
      deposited: plan.amount_base_units, surplus: plan.donated_surplus_base_units, shared,
      operator_payout, creator_refund, slot, evidence_hash, timeline };
  });
  return JSON.stringify({ source: 'HISTORICAL_CON36_RECONCILED', network, genesis_hash, program_id,
    mint, decimals: devnet.token_decimals, items, advisory_only: true, is_executable: false,
    is_financial_authority: false });
}
