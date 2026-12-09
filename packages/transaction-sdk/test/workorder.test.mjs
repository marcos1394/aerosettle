import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { buildApprovedAgentRegistration, buildApprovedWorkOrderInstruction,
  DEVNET_GENESIS, DEVNET_TEST_MINT,
  PROGRAM_ID, simulateApprovedWorkOrderInstruction,
  verifyWalletSignedWorkOrder } from '../dist/index.js';

const repo = new URL('../../../', import.meta.url);
const read = path => JSON.parse(readFileSync(new URL(path, repo)));
const idlText = readFileSync(new URL('evidence/con35/artifacts/aerosettle-idl.json', repo), 'utf8');
const scenarios = read('evidence/con36/scenario-plan.json').scenarios;
const scenario = name => scenarios.find(item => item.scenario === name);
const publicKey = value => new PublicKey(value);
const hash = value => createHash('sha256').update(value).digest();
const blockhash = publicKey(new Uint8Array(32).fill(9)).toBase58();
const state = { CREATE: null, FUND: 'Draft', CLAIM: 'Open', SUBMIT: 'Claimed',
  VERIFY: 'Submitted', SETTLE: 'Verified' };
const manifest = (s, phase) => read(`evidence/con36/matrix/plans/${s.scenario}-${phase.toLowerCase()}.json`);

function phaseInput(phase, name = 'E2E-01-full') {
  const s = scenario(name);
  const creator = publicKey(s.creator_pubkey);
  const agentSigner = publicKey(s.device_pubkey);
  const verifier = publicKey(s.verifier_pubkey);
  const input = { network: 'devnet', genesisHash: DEVNET_GENESIS, idlText, phase,
    observedStatus: state[phase], creator,
    workOrderId: Buffer.from(s.work_order_id_hex, 'hex'), tokenMint: DEVNET_TEST_MINT,
    feePayer: phase === 'CLAIM' || phase === 'SUBMIT' ? agentSigner :
      phase === 'VERIFY' ? verifier : creator,
    recentBlockhash: blockhash, lastValidBlockHeight: 500,
    agentId: Buffer.from(s.agent_id_hex, 'hex'),
    agentSigner, verifier, beneficiary: publicKey(s.agent_owner_pubkey),
    creatorTokenAccount: publicKey(s.creator_source_and_refund_ata),
    creatorTokenOwner: creator, creatorTokenMint: DEVNET_TEST_MINT,
    operatorTokenAccount: publicKey(s.operator_payout_ata),
    operatorTokenOwner: publicKey(s.agent_owner_pubkey),
    creatorRefundTokenAccount: publicKey(s.creator_source_and_refund_ata),
    creatorRefundOwner: creator };
  if (phase === 'CREATE') {
    const creation = read('evidence/con36/e2e-01-create-plan.json');
    input.args = { args: { work_order_id: input.workOrderId, work_type: 'Inspection',
      required_capabilities: 33n, evidence_requirements: 71n,
      manifest_hash: hash(`CON36:WORK_MANIFEST:${s.scenario}:V1`),
      settlement: { token_mint: DEVNET_TEST_MINT, total_amount: 1_000_000n,
        payment_model: s.payment_model, verifier },
      execution_deadline: BigInt(creation.execution_deadline_unix),
      verification_deadline: BigInt(creation.verification_deadline_unix) } };
  }
  if (phase === 'SUBMIT') {
    const data = Buffer.from(manifest(s, 'submit').instruction_data_hex, 'hex');
    input.args = { args: { execution_receipt_hash: data.subarray(8, 40),
      evidence_manifest_hash: data.subarray(40, 72),
      provided_evidence: data.readBigUInt64LE(72),
      execution_started_at: data.readBigInt64LE(80),
      execution_ended_at: data.readBigInt64LE(88),
      signature_sequence: data.readBigUInt64LE(96) } };
  }
  if (phase === 'VERIFY') {
    const data = Buffer.from(manifest(s, 'verify').instruction_data_hex, 'hex');
    input.args = { args: { verification_attestation_hash: data.subarray(8, 40),
      status: data[40] === 0 ? 'Accepted' : 'Rejected',
      completion_bps: data.readUInt16LE(41),
      verified_at: data.readBigInt64LE(43) } };
  }
  return input;
}

test('all six approved Devnet builders reproduce independent CON-36 instruction bytes and accounts', async () => {
  for (const phase of ['CREATE', 'FUND', 'CLAIM', 'SUBMIT', 'VERIFY', 'SETTLE']) {
    const name = phase === 'CREATE' ? 'E2E-02-zero' : 'E2E-01-full';
    const input = phaseInput(phase, name);
    const plan = await buildApprovedWorkOrderInstruction(input);
    const fixture = manifest(scenario(name), phase.toLowerCase());
    assert.equal(plan.instructionDataHex, fixture.instruction_data_hex, phase);
    assert.deepEqual(plan.review.accounts, fixture.instruction_accounts.map(account => ({
      pubkey: account.pubkey, isSigner: account.is_signer,
      isWritable: account.is_writable || account.pubkey === input.feePayer.toBase58() })), phase);
    assert.equal(plan.review.workOrder, scenario(name).work_order_pda);
    assert.equal(plan.review.escrow, scenario(name).escrow_vault);
    assert.equal(plan.transaction.instructions.length, 1);
    assert.equal(plan.transaction.instructions[0].programId.toBase58(), PROGRAM_ID.toBase58());
    assert.match(plan.messageSha256, /^[0-9a-f]{64}$/);
  }
});

test('Devnet agent registration reproduces independent CON-36 Anchor instruction', async () => {
  const s = scenario('E2E-01-full');
  const fixture = read('evidence/con36/matrix/plans/E2E-01-full-register.json');
  const data = Buffer.from(fixture.instruction_data_hex, 'hex');
  const plan = await buildApprovedAgentRegistration({
    genesisHash: DEVNET_GENESIS, idlText,
    owner: publicKey(s.agent_owner_pubkey),
    signingAuthority: publicKey(s.device_pubkey),
    agentId: Buffer.from(s.agent_id_hex, 'hex'), agentType: 'Drone',
    capabilities: 33n | (1n << 15n), metadataHash: data.subarray(data.length - 32),
    recentBlockhash: blockhash, lastValidBlockHeight: 500,
  });
  assert.equal(plan.instructionDataHex, fixture.instruction_data_hex);
  assert.equal(plan.review.agentAccount, s.agent_account_pda);
  assert.deepEqual(plan.review.accounts, fixture.instruction_accounts.map(account => ({
    pubkey: account.pubkey, isSigner: account.is_signer,
    isWritable: account.is_writable || account.pubkey === s.agent_owner_pubkey,
  })));
});

test('agent registration rejects altered program, IDL, zero identity and missing authority', async () => {
  const s = scenario('E2E-01-full');
  const valid = { genesisHash: DEVNET_GENESIS, idlText,
    owner: publicKey(s.agent_owner_pubkey), signingAuthority: publicKey(s.device_pubkey),
    agentId: Buffer.from(s.agent_id_hex, 'hex'), agentType: 'Drone',
    capabilities: 33n, metadataHash: hash('CON56:TEST_AGENT_METADATA'),
    recentBlockhash: blockhash, lastValidBlockHeight: 500 };
  await assert.rejects(buildApprovedAgentRegistration({ ...valid, genesisHash: 'other' }));
  await assert.rejects(buildApprovedAgentRegistration({ ...valid, idlText: idlText + ' ' }));
  await assert.rejects(buildApprovedAgentRegistration({ ...valid, agentId: Buffer.alloc(32) }));
  await assert.rejects(buildApprovedAgentRegistration({ ...valid, capabilities: 0n }));
  await assert.rejects(buildApprovedAgentRegistration({ ...valid,
    signingAuthority: publicKey(new Uint8Array(32)) }));
});

test('approved identity, sequence, signer, source and destination checks fail closed', async () => {
  const fund = phaseInput('FUND');
  await assert.rejects(buildApprovedWorkOrderInstruction({ ...fund, genesisHash: 'wrong' }),
    /Approved network/);
  await assert.rejects(buildApprovedWorkOrderInstruction({ ...fund,
    tokenMint: publicKey(new Uint8Array(32).fill(8)) }), /test mint mismatch/);
  await assert.rejects(buildApprovedWorkOrderInstruction({ ...fund,
    idlText: idlText.replace('fund_work_order', 'fund_alt_work_order') }), /IDL bytes mismatch/);
  await assert.rejects(buildApprovedWorkOrderInstruction({ ...fund, observedStatus: 'Open' }),
    /out of sequence/);
  await assert.rejects(buildApprovedWorkOrderInstruction({ ...fund,
    feePayer: fund.agentSigner }), /Creator must be human fee payer/);
  await assert.rejects(buildApprovedWorkOrderInstruction({ ...fund,
    creatorTokenOwner: fund.agentSigner }), /source identity mismatch/);
  const settle = phaseInput('SETTLE');
  await assert.rejects(buildApprovedWorkOrderInstruction({ ...settle,
    operatorTokenOwner: settle.creator }), /destination identity mismatch/);
  await assert.rejects(buildApprovedWorkOrderInstruction({ ...settle,
    creatorRefundTokenAccount: settle.operatorTokenAccount }), /destination identity mismatch/);
});

test('message digest changes with blockhash and economic instruction data', async () => {
  const original = phaseInput('CREATE', 'E2E-02-zero');
  const a = await buildApprovedWorkOrderInstruction(original);
  const b = await buildApprovedWorkOrderInstruction({ ...original,
    recentBlockhash: publicKey(new Uint8Array(32).fill(10)).toBase58() });
  const c = await buildApprovedWorkOrderInstruction({ ...original,
    args: { args: { ...original.args.args,
      settlement: { ...original.args.args.settlement, total_amount: 2_000_000n } } } });
  assert.notEqual(a.messageSha256, b.messageSha256);
  assert.notEqual(a.messageSha256, c.messageSha256);
});

function simulationRpc({ genesis = DEVNET_GENESIS, height = 450, valid = true,
  fee = 5000, rent = 2_039_280, error = null } = {}) {
  const calls = [];
  const rpc = async (method, params) => {
    calls.push({ method, params });
    if (method === 'getGenesisHash') return genesis;
    if (method === 'getBlockHeight') return height;
    if (method === 'isBlockhashValid') return { context: { slot: 100 }, value: valid };
    if (method === 'getFeeForMessage') return { context: { slot: 100 }, value: fee };
    if (method === 'getMinimumBalanceForRentExemption') return rent;
    if (method === 'simulateTransaction') return { context: { slot: 101 },
      value: { err: error, unitsConsumed: 41200 } };
    throw Error(`UNEXPECTED_RPC_METHOD:${method}`);
  };
  return { rpc, calls };
}

test('simulation quotes the reviewed unsigned message, fee and rent without sending', async () => {
  const plan = await buildApprovedWorkOrderInstruction(phaseInput('FUND'));
  const { rpc, calls } = simulationRpc();
  const result = await simulateApprovedWorkOrderInstruction(plan, rpc,
    { maxFeeLamports: 20_000, maxRentLamports: 3_000_000 });
  assert.equal(result.stage, 'SIMULATED');
  assert.equal(result.messageSha256, plan.messageSha256);
  assert.equal(result.approvalSha256, plan.approvalSha256);
  assert.equal(result.feeLamports, 5000);
  assert.equal(result.rentLamports, 2_039_280);
  assert.equal(result.maxPayerDebitLamports, 2_044_280);
  assert.equal(calls.find(call => call.method === 'getFeeForMessage').params[0],
    plan.transaction.serializeMessage().toString('base64'));
  assert.equal(calls.find(call => call.method === 'simulateTransaction').params[0],
    plan.unsignedBase64);
  assert.ok(!calls.some(call => /send|sign/i.test(call.method)));
});

test('simulation rejects mutation, wrong network, expiry, cap, RPC 429 and runtime error', async () => {
  const plan = await buildApprovedWorkOrderInstruction(phaseInput('FUND'));
  const limits = { maxFeeLamports: 20_000, maxRentLamports: 3_000_000 };
  await assert.rejects(simulateApprovedWorkOrderInstruction({ ...plan,
    messageSha256: '0'.repeat(64) }, simulationRpc().rpc, limits), /changed/);
  await assert.rejects(simulateApprovedWorkOrderInstruction({ ...plan,
    review: { ...plan.review, tokenMint: 'substituted' } }, simulationRpc().rpc, limits), /changed/);
  await assert.rejects(simulateApprovedWorkOrderInstruction(plan,
    simulationRpc({ genesis: 'wrong' }).rpc, limits), /genesis mismatch/);
  await assert.rejects(simulateApprovedWorkOrderInstruction(plan,
    simulationRpc({ height: 501 }).rpc, limits), /expired/);
  await assert.rejects(simulateApprovedWorkOrderInstruction(plan,
    simulationRpc({ valid: false }).rpc, limits), /not valid/);
  await assert.rejects(simulateApprovedWorkOrderInstruction(plan,
    simulationRpc({ fee: 30_000 }).rpc, limits), /exceeds cap/);
  await assert.rejects(simulateApprovedWorkOrderInstruction(plan,
    simulationRpc({ error: { InstructionError: [0, 'Custom'] } }).rpc, limits), /simulation failed/);
  await assert.rejects(simulateApprovedWorkOrderInstruction(plan,
    async method => { if (method === 'getGenesisHash') return DEVNET_GENESIS;
      throw Error('RPC 429'); }, limits), /RPC 429/);
});

test('wallet output verifies the exact approved message but cannot prove active network', async () => {
  const wallet = Keypair.generate();
  const input = phaseInput('CREATE', 'E2E-02-zero');
  input.creator = wallet.publicKey;
  input.feePayer = wallet.publicKey;
  const plan = await buildApprovedWorkOrderInstruction(input);
  const simulation = await simulateApprovedWorkOrderInstruction(plan,
    simulationRpc().rpc, { maxFeeLamports: 20_000, maxRentLamports: 3_000_000 });
  await assert.rejects(verifyWalletSignedWorkOrder(plan, simulation,
    Buffer.from(plan.unsignedBase64, 'base64'), wallet.publicKey),
    /different or invalid message/);
  const transaction = Transaction.from(Buffer.from(plan.unsignedBase64, 'base64'));
  transaction.partialSign(wallet);
  const signed = transaction.serialize();
  await verifyWalletSignedWorkOrder(plan, simulation, signed, wallet.publicKey);
  await assert.rejects(verifyWalletSignedWorkOrder(plan, simulation, signed,
    Keypair.generate().publicKey), /approval context mismatch/);
  await assert.rejects(verifyWalletSignedWorkOrder(plan,
    { ...simulation, approvalSha256: '0'.repeat(64) }, signed, wallet.publicKey),
    /approval context mismatch/);
  transaction.recentBlockhash = publicKey(new Uint8Array(32).fill(15)).toBase58();
  await assert.rejects(verifyWalletSignedWorkOrder(plan, simulation,
    transaction.serialize({ verifySignatures: false }), wallet.publicKey),
    /different or invalid message/);
});
