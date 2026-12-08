import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import { DEVNET_MANIFEST } from '../config/devnet-manifest.ts';
import type { Rpc } from '../config/verify.ts';
import type { VerifiedWorkOrder } from '../devnet/catalog.ts';
import { fetchDirectWorkOrder, fetchLiveWorkOrder } from '../devnet/workorder/liveOrder.ts';
import { prepareFundOperation } from '../devnet/workorder/fundOperation.ts';
import { prepareClaimOperation } from '../devnet/workorder/claimOperation.ts';
import { prepareSubmitOperation } from '../devnet/workorder/submitOperation.ts';
import { prepareVerifyOperation, verificationAttestationHash } from '../devnet/workorder/verifyOperation.ts';
import { prepareSettleOperation } from '../devnet/workorder/settleOperation.ts';
import { readFileSync } from 'node:fs';

const program = new PublicKey(DEVNET_MANIFEST.program_id);
const config = PublicKey.findProgramAddressSync([Buffer.from('protocol_config')], program)[0];
const creator = new PublicKey(new Uint8Array(32).fill(11));
const verifier = new PublicKey(new Uint8Array(32).fill(12));
const agent = new PublicKey(new Uint8Array(32).fill(13));
const beneficiary = new PublicKey(new Uint8Array(32).fill(14));
const orderId = Buffer.alloc(32, 19);
const pda = PublicKey.findProgramAddressSync([
  Buffer.from('work_order'), config.toBuffer(), creator.toBuffer(), orderId,
], program)[0];
const escrow = PublicKey.findProgramAddressSync([
  Buffer.from('escrow'), pda.toBuffer(),
], program)[0];

test('PDA seeds match the independent finalized CON-36 scenario', () => {
  const actualCreator = new PublicKey('E9oJS2xuREA3QPsc1GM1Q2vtPQ5nFWTM9tFep1WtjeU1');
  const actualId = Buffer.from('e0ae3298decf282e1ae3536971ecc3507ef969013aaa89bdbba9766d5126a2f4', 'hex');
  assert.equal(config.toBase58(), 'C8HiYzxKjRcDFHoWSZ84smUsxnMQ7ipxPnQ96GK5qZVn');
  const actualOrder = PublicKey.findProgramAddressSync([
    Buffer.from('work_order'), config.toBuffer(), actualCreator.toBuffer(), actualId,
  ], program)[0];
  assert.equal(actualOrder.toBase58(), '2M2gMx8n5jDJ7ivKnLRxGVJepBAUst74vDuYZid4xRPr');
  const actualEscrow = PublicKey.findProgramAddressSync([
    Buffer.from('escrow'), actualOrder.toBuffer(),
  ], program)[0];
  assert.equal(actualEscrow.toBase58(), '4Rx5qwEsm4Nx8yvpXL2v4E8WnkKR5r77p8xWtj8ywtmb');
});

function fixture(status: 'Verified' | 'Draft' = 'Verified') {
  const row = { work_order_account: pda.toBase58(), work_order_id: orderId.toString('hex'),
    creator: creator.toBase58(), protocol_config: config.toBase58(),
    token_mint: DEVNET_MANIFEST.token_mint,
    token_program: DEVNET_MANIFEST.token_program,
    required_capabilities: 3, execution_deadline: 2_000_000_000,
    is_open: false, status, provenance: 'ONCHAIN_VERIFIED' } as VerifiedWorkOrder;
  const data = Buffer.alloc(585);
  createHash('sha256').update('account:WorkOrderAccount').digest().copy(data, 0, 0, 8);
  data[8] = 1;
  config.toBuffer().copy(data, 9);
  orderId.copy(data, 41);
  creator.toBuffer().copy(data, 73);
  data.writeBigUInt64LE(3n, 106);
  data.writeBigUInt64LE(7n, 114);
  new PublicKey(DEVNET_MANIFEST.token_mint).toBuffer().copy(data, 154);
  data.writeBigUInt64LE(1_000_001n, 186);
  data[194] = 1;
  verifier.toBuffer().copy(data, 195);
  data.writeBigInt64LE(2_000_000_000n, 291);
  data.writeBigInt64LE(2_000_086_400n, 299);
  if (status === 'Verified') {
    escrow.toBuffer().copy(data, 227);
    new PublicKey(DEVNET_MANIFEST.token_program).toBuffer().copy(data, 259);
    data[307] = 4;
    agent.toBuffer().copy(data, 308);
    beneficiary.toBuffer().copy(data, 340);
    Buffer.alloc(32, 43).copy(data, 500);
    data[532] = 1;
    data[533] = 0;
    data.writeUInt16LE(7350, 534);
    data.writeBigInt64LE(1_800_000_000n, 552);
    data.writeBigInt64LE(1_800_000_100n, 492);
  }
  const token = Buffer.alloc(165);
  new PublicKey(DEVNET_MANIFEST.token_mint).toBuffer().copy(token, 0);
  escrow.toBuffer().copy(token, 32);
  token.writeBigUInt64LE(1_000_003n, 64);
  token[108] = 1;
  const account = (bytes: Buffer, owner: string, slot: number) => ({
    context: { slot }, value: { owner, executable: false,
      data: [bytes.toString('base64'), 'base64'] },
  });
  const rpc: Rpc = async (method, params) => {
    if (method === 'getGenesisHash') return DEVNET_MANIFEST.genesis_hash;
    if (method === 'getAccountInfo' && params[0] === row.work_order_account)
      return account(data, program.toBase58(), 100);
    if (method === 'getAccountInfo' && params[0] === escrow.toBase58())
      return account(token, DEVNET_MANIFEST.token_program, 101);
    throw Error('UNEXPECTED_RPC_CALL');
  };
  return { row, data, token, rpc };
}

test('finalized verified WorkOrder yields exact read-only terms and conservative split', async () => {
  const f = fixture();
  const result = await fetchLiveWorkOrder(f.row, f.rpc);
  assert.equal(result.provenance, 'LIVE_RPC_READ_ONLY');
  assert.equal(result.slot, 100);
  assert.equal(result.escrowPda, escrow.toBase58());
  assert.equal(result.escrowBalanceBaseUnits, '1000003');
  assert.equal(result.totalAmountBaseUnits, '1000001');
  assert.equal(result.expectedPayoutBaseUnits, '735000');
  assert.equal(result.expectedRefundBaseUnits, '265003');
  assert.equal(result.beneficiary, beneficiary.toBase58());
  assert.equal(result.evidenceRequirements, '7');
  assert.equal(result.claimedAtUnix, '1800000000');
  assert.equal(result.executionEndedAtUnix, '1800000100');
});

test('newly created order can be loaded from finalized RPC without a published index row', async () => {
  const f = fixture('Draft');
  const direct = await fetchDirectWorkOrder(f.row.work_order_account, f.rpc);
  assert.equal(direct.order.work_order_id, f.row.work_order_id);
  assert.equal(direct.order.creator, f.row.creator);
  assert.equal(direct.order.status, 'Draft');
  assert.equal(direct.live.workOrderPda, f.row.work_order_account);
  assert.equal(direct.live.totalAmountBaseUnits, '1000001');
});

test('draft has no fabricated escrow or settlement amounts', async () => {
  const f = fixture('Draft');
  const result = await fetchLiveWorkOrder(f.row, f.rpc);
  assert.equal(result.escrowPda, null);
  assert.equal(result.escrowBalanceBaseUnits, null);
  assert.equal(result.expectedPayoutBaseUnits, null);
  assert.equal(result.expectedRefundBaseUnits, null);
});

test('wrong genesis, owner, mint, PDA and status are rejected before display', async () => {
  const f = fixture();
  const wrongGenesis: Rpc = async (method, params) => method === 'getGenesisHash' ?
    'wrong-genesis' : f.rpc(method, params);
  await assert.rejects(fetchLiveWorkOrder(f.row, wrongGenesis), /GENESIS_MISMATCH/);
  await assert.rejects(fetchLiveWorkOrder({ ...f.row, work_order_account: creator.toBase58() }, f.rpc),
    /WORKORDER_PDA_MISMATCH/);
  await assert.rejects(fetchLiveWorkOrder({ ...f.row, status: 'Settled' }, f.rpc),
    /WORKORDER_STATE_MISMATCH/);
  const wrongOwner: Rpc = async (method, params) => {
    const response = await f.rpc(method, params);
    if (method !== 'getAccountInfo') return response;
    const result = response as { context: { slot: number }; value: { owner: string } };
    return { ...result, value: { ...result.value, owner: creator.toBase58() } };
  };
  await assert.rejects(fetchLiveWorkOrder(f.row, wrongOwner), /WORKORDER_OWNER_MISMATCH/);
  f.data[154] = 0;
  await assert.rejects(fetchLiveWorkOrder(f.row, f.rpc), /WORKORDER_IDENTITY_MISMATCH/);
});

test('escrow substitution, underfunding and non-finalized-shaped RPC fail closed', async () => {
  const f = fixture();
  f.token.writeBigUInt64LE(999_999n, 64);
  await assert.rejects(fetchLiveWorkOrder(f.row, f.rpc), /ESCROW_UNDERFUNDED/);
  f.token.writeBigUInt64LE(1_000_003n, 64);
  creator.toBuffer().copy(f.token, 32);
  await assert.rejects(fetchLiveWorkOrder(f.row, f.rpc), /ESCROW_TOKEN_IDENTITY_MISMATCH/);
  escrow.toBuffer().copy(f.token, 32);
  f.token[108] = 0;
  await assert.rejects(fetchLiveWorkOrder(f.row, f.rpc), /ESCROW_TOKEN_IDENTITY_MISMATCH/);
  const incomplete: Rpc = async (method, params) => method === 'getGenesisHash' ?
    DEVNET_MANIFEST.genesis_hash : { value: null };
  await assert.rejects(fetchLiveWorkOrder(f.row, incomplete), /WORKORDER_RPC_INCOMPLETE/);
});

function fundFixture(changes: { owner?: string; balance?: bigint;
  escrowExists?: boolean; fee?: number; simulationError?: unknown } = {}) {
  const f = fixture('Draft');
  const calls: string[] = [];
  const creatorKey = new PublicKey(f.row.creator);
  const mintKey = new PublicKey(DEVNET_MANIFEST.token_mint);
  const tokenKey = new PublicKey(DEVNET_MANIFEST.token_program);
  const ataProgram = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
  const source = PublicKey.findProgramAddressSync([
    creatorKey.toBuffer(), tokenKey.toBuffer(), mintKey.toBuffer(),
  ], ataProgram)[0].toBase58();
  const programDataAddress = '7kYZxnujXJ9sKGhG9CbDwThJECb693WvvqVFHGmNSsrr';
  const loader = 'BPFLoaderUpgradeab1e11111111111111111111111';
  const programBytes = Buffer.alloc(36); programBytes[0] = 2;
  new PublicKey(programDataAddress).toBuffer().copy(programBytes, 4);
  const programData = Buffer.alloc(45); programData[0] = 3; programData[12] = 1;
  new PublicKey('DdHrtAxE5SwcVQUgoKRzoWatZ5yw9UdtBQnRwBizPK2D').toBuffer().copy(programData, 13);
  const mintBytes = Buffer.alloc(82); mintBytes[0] = 1; mintBytes[44] = 6; mintBytes[45] = 1;
  new PublicKey('4om6LcFXaZ2Wtbn3P2ZvvyqssXFQs1xjNmE2Fnj7mRHa').toBuffer().copy(mintBytes, 4);
  const configBytes = Buffer.alloc(155);
  new PublicKey(DEVNET_MANIFEST.genesis_hash).toBuffer().copy(configBytes, 41);
  const clock = Buffer.alloc(40); clock.writeBigInt64LE(1_800_000_000n, 32);
  const token = Buffer.alloc(165); mintKey.toBuffer().copy(token, 0);
  new PublicKey(changes.owner ?? f.row.creator).toBuffer().copy(token, 32);
  token.writeBigUInt64LE(changes.balance ?? 1_100_000n, 64); token[108] = 1;
  const encoded = (bytes: Buffer, owner: string, executable = false) => ({
    context: { slot: 101 }, value: { owner, executable,
      data: [bytes.toString('base64'), 'base64'] },
  });
  const rpc: Rpc = async (method, params) => {
    calls.push(method);
    if (method === 'getAccountInfo') {
      switch (params[0]) {
        case DEVNET_MANIFEST.program_id: return encoded(programBytes, loader, true);
        case programDataAddress: return encoded(programData, loader);
        case DEVNET_MANIFEST.token_mint: return encoded(mintBytes, tokenKey.toBase58());
        case config.toBase58(): return encoded(configBytes, program.toBase58());
        case 'SysvarC1ock11111111111111111111111111111111':
          return encoded(clock, 'Sysvar1111111111111111111111111111111');
        case source: return encoded(token, tokenKey.toBase58());
        case escrow.toBase58(): return { context: { slot: 101 },
          value: changes.escrowExists ? encoded(token, tokenKey.toBase58()).value : null };
      }
    }
    if (method === 'getLatestBlockhash') return { context: { slot: 102 },
      value: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 200 } };
    if (method === 'getBlockHeight') return 100;
    if (method === 'isBlockhashValid') return { context: { slot: 102 }, value: true };
    if (method === 'getFeeForMessage') return { context: { slot: 102 }, value: changes.fee ?? 5_000 };
    if (method === 'getMinimumBalanceForRentExemption') return 754_475;
    if (method === 'simulateTransaction') return { context: { slot: 103 },
      value: { err: changes.simulationError ?? null, unitsConsumed: 40_000 } };
    return f.rpc(method, params);
  };
  return { f, rpc, calls, source };
}

test('main marketplace FUND uses finalized Draft and authentic SPL source before exact simulation', async () => {
  const { f, rpc, calls, source } = fundFixture();
  const idl = readFileSync(new URL('../../public/idl/devnet-idl.json', import.meta.url), 'utf8');
  const result = await prepareFundOperation(f.row.work_order_account, f.row.creator,
    rpc, async () => idl);
  assert.equal(result.plan.review.phase, 'FUND');
  assert.equal(result.creatorTokenAccount, source);
  assert.equal(result.amountBaseUnits, '1000001');
  assert.equal(result.simulation.rentLamports, 754_475);
  assert.ok(calls.includes('simulateTransaction'));
  assert.ok(!calls.includes('sendTransaction'));
});

test('main marketplace FUND rejects wrong owner, insufficient tokens and existing escrow', async () => {
  const idl = readFileSync(new URL('../../public/idl/devnet-idl.json', import.meta.url), 'utf8');
  for (const changes of [{ owner: verifier.toBase58() }, { balance: 999_999n },
    { escrowExists: true }]) {
    const { f, rpc, calls } = fundFixture(changes);
    await assert.rejects(prepareFundOperation(f.row.work_order_account,
      f.row.creator, rpc, async () => idl));
    assert.ok(!calls.includes('simulateTransaction'));
  }
});

function claimFixture(changes: { signer?: PublicKey; status?: number;
  capabilities?: bigint; escrowBalance?: bigint } = {}) {
  const base = fundFixture({ escrowExists: true });
  base.f.row.status = 'Open';
  base.f.row.is_open = true;
  base.f.data[307] = 1;
  escrow.toBuffer().copy(base.f.data, 227);
  new PublicKey(DEVNET_MANIFEST.token_program).toBuffer().copy(base.f.data, 259);
  base.f.token.writeBigUInt64LE(changes.escrowBalance ?? 1_000_003n, 64);
  const agentId = Buffer.alloc(32, 73);
  const [agentPda, bump] = PublicKey.findProgramAddressSync([
    Buffer.from('agent'), config.toBuffer(), agentId,
  ], program);
  const agentBytes = Buffer.alloc(196);
  createHash('sha256').update('account:AgentAccount').digest().copy(agentBytes, 0, 0, 8);
  agentBytes[8] = 1;
  config.toBuffer().copy(agentBytes, 9);
  agentId.copy(agentBytes, 41);
  beneficiary.toBuffer().copy(agentBytes, 73);
  (changes.signer ?? agent).toBuffer().copy(agentBytes, 105);
  agentBytes.writeBigUInt64LE(changes.capabilities ?? 35n, 138);
  agentBytes[178] = changes.status ?? 0;
  agentBytes[187] = bump;
  const rpc: Rpc = async (method, params) => {
    if (method === 'getAccountInfo' && params[0] === agentPda.toBase58())
      return { context: { slot: 101 }, value: { owner: program.toBase58(),
        executable: false, data: [agentBytes.toString('base64'), 'base64'] } };
    if (method === 'getAccountInfo' && params[0] === escrow.toBase58())
      return { context: { slot: 101 }, value: {
        owner: DEVNET_MANIFEST.token_program, executable: false,
        data: [base.f.token.toString('base64'), 'base64'] } };
    return base.rpc(method, params);
  };
  return { ...base, rpc, agentId, agentPda };
}

test('main marketplace CLAIM binds finalized agent identity and beneficiary before simulation', async () => {
  const f = claimFixture();
  const idl = readFileSync(new URL('../../public/idl/devnet-idl.json', import.meta.url), 'utf8');
  const result = await prepareClaimOperation(f.f.row.work_order_account,
    f.agentId.toString('hex'), agent.toBase58(), f.rpc, async () => idl);
  assert.equal(result.plan.review.phase, 'CLAIM');
  assert.equal(result.agent.account, f.agentPda.toBase58());
  assert.equal(result.agent.signingAuthority, agent.toBase58());
  assert.equal(result.beneficiary, beneficiary.toBase58());
  assert.equal(result.simulation.rentLamports, 0);
  assert.ok(f.calls.includes('simulateTransaction'));
  assert.ok(!f.calls.includes('sendTransaction'));
});

test('CLAIM rejects a changed signer, suspended agent, capability loss and underfunded escrow', async () => {
  const idl = readFileSync(new URL('../../public/idl/devnet-idl.json', import.meta.url), 'utf8');
  for (const changes of [{ signer: verifier }, { status: 1 },
    { capabilities: 0n }, { escrowBalance: 999_999n }]) {
    const f = claimFixture(changes);
    await assert.rejects(prepareClaimOperation(f.f.row.work_order_account,
      f.agentId.toString('hex'), agent.toBase58(), f.rpc, async () => idl));
    assert.ok(!f.calls.includes('simulateTransaction'));
  }
});

function submitFixture(changes: { wrongBeneficiary?: boolean; wrongAgent?: boolean;
  status?: number } = {}) {
  const f = claimFixture({ status: changes.status });
  f.f.row.status = 'Claimed';
  f.f.row.is_open = false;
  f.f.data[307] = 2;
  (changes.wrongAgent ? verifier : f.agentPda).toBuffer().copy(f.f.data, 308);
  (changes.wrongBeneficiary ? verifier : beneficiary).toBuffer().copy(f.f.data, 340);
  f.f.data.writeBigInt64LE(1_800_000_000n, 551);
  return f;
}

test('main marketplace SUBMIT binds exact evidence, frozen beneficiary and live sequence', async () => {
  const f = submitFixture();
  const idl = readFileSync(new URL('../../public/idl/devnet-idl.json', import.meta.url), 'utf8');
  const result = await prepareSubmitOperation({
    workOrderAddress: f.f.row.work_order_account, agentIdHex: f.agentId.toString('hex'),
    walletAddress: agent.toBase58(), executionReceipt: 'CON-56 test execution receipt',
    evidenceManifest: 'CON-56 test evidence manifest', providedEvidence: '7',
    executionStartedAtUnix: '1800000000', executionEndedAtUnix: '1800000000',
  }, f.rpc, async () => idl);
  assert.equal(result.plan.review.phase, 'SUBMIT');
  assert.equal(result.claimedBeneficiary, beneficiary.toBase58());
  assert.match(result.receiptSha256, /^[a-f0-9]{64}$/);
  assert.match(result.evidenceSha256, /^[a-f0-9]{64}$/);
  assert.equal(result.agent.nextSignatureSequence, 0n);
  assert.ok(f.calls.includes('simulateTransaction'));
  assert.ok(!f.calls.includes('sendTransaction'));
});

test('SUBMIT rejects changed beneficiary, claimed agent, suspended status and missing evidence', async () => {
  const idl = readFileSync(new URL('../../public/idl/devnet-idl.json', import.meta.url), 'utf8');
  for (const [changes, evidence] of [
    [{ wrongBeneficiary: true }, '7'], [{ wrongAgent: true }, '7'],
    [{ status: 1 }, '7'], [{}, '0'],
  ] as const) {
    const f = submitFixture(changes);
    await assert.rejects(prepareSubmitOperation({
      workOrderAddress: f.f.row.work_order_account, agentIdHex: f.agentId.toString('hex'),
      walletAddress: agent.toBase58(), executionReceipt: 'CON-56 test receipt',
      evidenceManifest: 'CON-56 test evidence',
      providedEvidence: evidence,
      executionStartedAtUnix: '1800000000', executionEndedAtUnix: '1800000000',
    }, f.rpc, async () => idl));
    assert.ok(!f.calls.includes('simulateTransaction'));
  }
});

function verifyFixture() {
  const f = submitFixture();
  f.f.row.status = 'Submitted';
  f.f.data[307] = 3;
  Buffer.alloc(32, 41).copy(f.f.data, 372);
  Buffer.alloc(32, 42).copy(f.f.data, 404);
  agent.toBuffer().copy(f.f.data, 436);
  f.f.data.writeBigUInt64LE(0n, 468);
  f.f.data.writeBigUInt64LE(7n, 476);
  f.f.data.writeBigInt64LE(1_800_000_000n, 484);
  f.f.data.writeBigInt64LE(1_800_000_000n, 492);
  return f;
}

test('main marketplace VERIFY commits to submitted hashes and actual verifier', async () => {
  const f = verifyFixture();
  const idl = readFileSync(new URL('../../public/idl/devnet-idl.json', import.meta.url), 'utf8');
  const result = await prepareVerifyOperation(f.f.row.work_order_account,
    verifier.toBase58(), 'Accepted', 7_500, f.rpc, async () => idl);
  assert.equal(result.plan.review.phase, 'VERIFY');
  assert.equal(result.completionBps, 7_500);
  assert.equal(result.verifiedAtUnix, '1800000000');
  assert.match(result.attestationSha256, /^[a-f0-9]{64}$/);
  assert.ok(f.calls.includes('simulateTransaction'));
  assert.ok(!f.calls.includes('sendTransaction'));
});

test('verification commitment matches independent finalized CON-36 Devnet instruction', async () => {
  const scenario = JSON.parse(readFileSync(new URL('../../../../evidence/con36/scenario-plan.json',
    import.meta.url), 'utf8')).scenarios[0];
  const submitPlan = JSON.parse(readFileSync(new URL(
    '../../../../evidence/con36/matrix/plans/E2E-01-full-submit.json', import.meta.url), 'utf8'));
  const verifyPlan = JSON.parse(readFileSync(new URL(
    '../../../../evidence/con36/matrix/plans/E2E-01-full-verify.json', import.meta.url), 'utf8'));
  const submitted = Buffer.from(submitPlan.instruction_data_hex, 'hex');
  const verified = Buffer.from(verifyPlan.instruction_data_hex, 'hex');
  const result = await verificationAttestationHash(scenario.work_order_id_hex,
    submitted.subarray(8, 40).toString('hex'), submitted.subarray(40, 72).toString('hex'),
    new PublicKey(verifyPlan.instruction_accounts[2].pubkey), 'Accepted',
    verified.readUInt16LE(41), verified.readBigInt64LE(43));
  assert.equal(result.toString('hex'), verified.subarray(8, 40).toString('hex'));
});

test('VERIFY rejects wrong authority and nonzero completion on rejection', async () => {
  const f = verifyFixture();
  const idl = readFileSync(new URL('../../public/idl/devnet-idl.json', import.meta.url), 'utf8');
  await assert.rejects(prepareVerifyOperation(f.f.row.work_order_account,
    agent.toBase58(), 'Accepted', 7_500, f.rpc, async () => idl),
  /VERIFY_ROLE_OR_PRESTATE_INVALID/);
  await assert.rejects(prepareVerifyOperation(f.f.row.work_order_account,
    verifier.toBase58(), 'Rejected', 7_500, f.rpc, async () => idl),
  /VERIFICATION_COMPLETION_INVALID/);
  assert.ok(!f.calls.includes('simulateTransaction'));
});

function settleFixture(changes: { operatorOwner?: PublicKey; operatorMint?: PublicKey;
  escrowBalance?: bigint } = {}) {
  const f = verifyFixture();
  f.f.row.status = 'Verified';
  f.f.data[307] = 4;
  Buffer.alloc(32, 44).copy(f.f.data, 500);
  f.f.data[532] = 1;
  f.f.data[533] = 0;
  f.f.data.writeUInt16LE(7_500, 534);
  f.f.token.writeBigUInt64LE(changes.escrowBalance ?? 1_000_003n, 64);
  const mint = new PublicKey(DEVNET_MANIFEST.token_mint);
  const token = new PublicKey(DEVNET_MANIFEST.token_program);
  const associated = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
  const operator = PublicKey.findProgramAddressSync([
    beneficiary.toBuffer(), token.toBuffer(), mint.toBuffer(),
  ], associated)[0];
  const operatorBytes = Buffer.alloc(165);
  (changes.operatorMint ?? mint).toBuffer().copy(operatorBytes, 0);
  (changes.operatorOwner ?? beneficiary).toBuffer().copy(operatorBytes, 32);
  operatorBytes[108] = 1;
  const rpc: Rpc = async (method, params) => {
    if (method === 'getAccountInfo' && params[0] === operator.toBase58())
      return { context: { slot: 101 }, value: { owner: token.toBase58(),
        executable: false, data: [operatorBytes.toString('base64'), 'base64'] } };
    return f.rpc(method, params);
  };
  return { ...f, rpc, operator };
}

test('main marketplace SETTLE preserves exact payout, refund and SPL owners', async () => {
  const f = settleFixture();
  const idl = readFileSync(new URL('../../public/idl/devnet-idl.json', import.meta.url), 'utf8');
  const result = await prepareSettleOperation(f.f.row.work_order_account,
    creator.toBase58(), f.rpc, async () => idl);
  assert.equal(result.plan.review.phase, 'SETTLE');
  assert.equal(result.operatorTokenAccount, f.operator.toBase58());
  assert.equal(result.payoutBaseUnits, '750000');
  assert.equal(result.refundBaseUnits, '250003');
  assert.equal(result.escrowBalanceBaseUnits, '1000003');
  assert.ok(f.calls.includes('simulateTransaction'));
  assert.ok(!f.calls.includes('sendTransaction'));
});

test('SETTLE rejects wrong payout owner, mint and underfunded escrow before simulation', async () => {
  const idl = readFileSync(new URL('../../public/idl/devnet-idl.json', import.meta.url), 'utf8');
  for (const changes of [{ operatorOwner: verifier },
    { operatorMint: verifier }, { escrowBalance: 999_999n }]) {
    const f = settleFixture(changes);
    await assert.rejects(prepareSettleOperation(f.f.row.work_order_account,
      creator.toBase58(), f.rpc, async () => idl));
    assert.ok(!f.calls.includes('simulateTransaction'));
  }
});
