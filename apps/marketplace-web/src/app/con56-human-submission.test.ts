import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Buffer } from 'buffer';
import { Keypair, Transaction } from '@solana/web3.js';
import { PublicKey } from '@solana/web3.js';
// @ts-expect-error bs58 v4 has no declarations in this workspace.
import bs58 from 'bs58';
import { buildApprovedAgentRegistration, DEVNET_GENESIS,
  type WorkOrderSimulation } from '@aerosettle/transaction-sdk';
import { DEVNET_MANIFEST } from '../config/devnet-manifest.ts';
import { pendingAttempt, recoverSubmittedAttempt,
  submitHumanApprovedMessage, type AttemptStorage } from '../devnet/workorder/localHumanSubmission.ts';
import type { WalletIdentitySession } from '../devnet/wallet/standard.ts';
import type { Rpc } from '../config/verify.ts';

function memory(): AttemptStorage {
  const values = new Map<string, string>();
  return { getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); } };
}

async function fixture() {
  const owner = Keypair.generate();
  const idlText = readFileSync('public/idl/devnet-idl.json', 'utf8');
  const plan = await buildApprovedAgentRegistration({ genesisHash: DEVNET_GENESIS,
    idlText, owner: owner.publicKey, signingAuthority: owner.publicKey,
    agentId: createHash('sha256').update('CON56:agent').digest(), agentType: 'Drone',
    capabilities: 33n, metadataHash: createHash('sha256').update('CON56:metadata').digest(),
    recentBlockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 100 });
  const simulation: WorkOrderSimulation = { stage: 'SIMULATED',
    messageSha256: plan.messageSha256, approvalSha256: plan.approvalSha256,
    blockhash: plan.review.blockhash, lastValidBlockHeight: 100,
    observedBlockHeight: 1, feeLamports: 5000, rentLamports: 834300,
    maxPayerDebitLamports: 839300, simulationSlot: 10, unitsConsumed: 100 };
  const wallet = { features: { 'solana:signTransaction': { version: '1.0.0',
    signTransaction: async ({ transaction }: { transaction: Uint8Array }) => {
      const signed = Transaction.from(Buffer.from(transaction));
      signed.partialSign(owner);
      return [{ signedTransaction: Uint8Array.from(signed.serialize()) }];
    } } } };
  const session = { connectedWalletAccount: () => ({ wallet,
    account: { chains: ['solana:devnet'] }, address: owner.publicKey.toBase58(), generation: 1 }),
    sameConnectedWallet: () => true } as unknown as WalletIdentitySession;
  let broadcasts = 0;
  let signedBytes = '';
  let signature = '';
  const rpc: Rpc = async (method, params) => {
    if (method === 'getGenesisHash') return DEVNET_MANIFEST.genesis_hash;
    if (method === 'getBlockHeight') return 1;
    if (method === 'isBlockhashValid') return { value: true };
    if (method === 'sendTransaction') {
      broadcasts++;
      signedBytes = String(params[0]);
      signature = bs58.encode(Transaction.from(Buffer.from(signedBytes, 'base64')).signature!);
      return signature;
    }
    if (method === 'getSignatureStatuses') return { value: [{ err: null,
      slot: 15, confirmationStatus: 'finalized' }] };
    if (method === 'getTransaction') return { slot: 15, meta: { err: null },
      transaction: [signedBytes, 'base64'] };
    throw Error(`UNEXPECTED_RPC:${method}`);
  };
  return { plan, simulation, session, rpc, owner, storage: memory(),
    broadcasts: () => broadcasts };
}

test('exact human approval signs once, journals signature, and recovers finalized evidence without resend', async () => {
  const sample = await fixture();
  const stages: string[] = [];
  const input = { ...sample, approvedIntentId: 'approved', requiredIntentId: 'approved',
    maxPayerDebitLamports: 1_020_000,
    recheckLiveState: async () => {}, onStage: (stage: string) => { stages.push(stage); } };
  const submitted = await submitHumanApprovedMessage(input);
  assert.equal(submitted.stage, 'SUBMITTED');
  assert.deepEqual(stages, ['AWAITING_WALLET_SIGNATURE', 'SUBMITTED']);
  assert.equal(sample.broadcasts(), 1);
  assert.equal(pendingAttempt(sample.storage)?.signature, submitted.signature);
  assert.equal((await recoverSubmittedAttempt(sample.storage, sample.rpc))?.stage, 'FINALIZED');
  assert.equal(sample.broadcasts(), 1);
  await assert.rejects(submitHumanApprovedMessage(input), /PENDING_SIGNATURE_REQUIRES_RECOVERY/);
});

test('no exact intent, changed live state, wrong genesis and altered signed message prevent broadcast', async () => {
  const sample = await fixture();
  const base = { ...sample, approvedIntentId: 'approved', requiredIntentId: 'approved',
    maxPayerDebitLamports: 1_020_000,
    recheckLiveState: async () => {} };
  await assert.rejects(submitHumanApprovedMessage({ ...base, approvedIntentId: 'other' }),
    /EXACT_INTENT_NOT_APPROVED/);
  await assert.rejects(submitHumanApprovedMessage({ ...base,
    recheckLiveState: async () => { throw Error('AGENT_ALREADY_REGISTERED'); } }),
  /AGENT_ALREADY_REGISTERED/);
  await assert.rejects(submitHumanApprovedMessage({ ...base,
    rpc: async (method, params) => method === 'getGenesisHash' ? 'wrong' : sample.rpc(method, params) }),
  /SIGNING_RPC_GENESIS_CHANGED/);
  const wallet = sample.session.connectedWalletAccount()!.wallet;
  const feature = wallet.features['solana:signTransaction'] as { version: string;
    signTransaction: (input: { transaction: Uint8Array }) => Promise<{ signedTransaction: Uint8Array }[]> };
  feature.signTransaction = async ({ transaction }) => {
    const changed = Transaction.from(Buffer.from(transaction));
    changed.recentBlockhash = Keypair.generate().publicKey.toBase58();
    changed.partialSign(sample.owner);
    return [{ signedTransaction: Uint8Array.from(changed.serialize()) }];
  };
  await assert.rejects(submitHumanApprovedMessage(base), /Wallet signed a different or invalid message/);
  assert.equal(sample.broadcasts(), 0);
  assert.equal(pendingAttempt(sample.storage), null);
});

test('the reviewable Devnet registration intent binds the approved Anchor bytes and spending cap', async () => {
  const manifest = JSON.parse(readFileSync('../../evidence/con56/agent-registration-intent.json',
    'utf8')) as Record<string, unknown>;
  const { intent_id: identifier, ...body } = manifest;
  assert.equal(identifier, createHash('sha256').update(JSON.stringify(body)).digest('hex'));
  assert.equal(manifest.max_owner_debit_lamports, 1_020_000);
  assert.equal(manifest.spl_token_debit_base_units, '0');
  assert.equal(manifest.broadcast, 'REQUIRES_SEPARATE_EXPLICIT_APPROVAL');
  const owner = new PublicKey(String(manifest.owner_and_fee_payer));
  const plan = await buildApprovedAgentRegistration({ genesisHash: DEVNET_GENESIS,
    idlText: readFileSync('public/idl/devnet-idl.json', 'utf8'),
    owner, signingAuthority: owner,
    agentId: Buffer.from(String(manifest.agent_id_hex), 'hex'), agentType: 'Drone',
    capabilities: 33n, metadataHash: createHash('sha256').update(String(manifest.metadata)).digest(),
    recentBlockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 100 });
  assert.equal(plan.instructionDataHex, manifest.instruction_data_hex);
  assert.deepEqual(plan.review.accounts, manifest.instruction_accounts);
  assert.equal(plan.review.agentAccount, manifest.agent_account_pda);
});

test('expired blockhash and changed wallet generation block signing or sending', async () => {
  const sample = await fixture();
  const base = { ...sample, approvedIntentId: 'approved', requiredIntentId: 'approved',
    maxPayerDebitLamports: 1_020_000, recheckLiveState: async () => {} };
  await assert.rejects(submitHumanApprovedMessage({ ...base,
    rpc: async (method, params) => method === 'getBlockHeight' ? 101 : sample.rpc(method, params) }),
  /REVIEWED_BLOCKHASH_EXPIRED/);
  const changedSession = { ...sample.session,
    sameConnectedWallet: () => false } as unknown as WalletIdentitySession;
  await assert.rejects(submitHumanApprovedMessage({ ...base, session: changedSession }),
    /WALLET_CHANGED_BEFORE_SIGNATURE/);
  assert.equal(sample.broadcasts(), 0);
  assert.equal(pendingAttempt(sample.storage), null);
});

test('ambiguous RPC 429 records the signature and recovery never resends', async () => {
  const sample = await fixture();
  let calls = 0;
  const rpc: Rpc = async (method, params) => {
    if (method === 'sendTransaction') { calls++; throw Error('429'); }
    if (method === 'getSignatureStatuses') return { value: [null] };
    return sample.rpc(method, params);
  };
  await assert.rejects(submitHumanApprovedMessage({ ...sample, rpc,
    approvedIntentId: 'approved', requiredIntentId: 'approved',
    maxPayerDebitLamports: 1_020_000, recheckLiveState: async () => {} }),
  /BROADCAST_OUTCOME_UNKNOWN_RECOVER_BY_SIGNATURE/);
  assert.equal(calls, 1);
  assert.ok(pendingAttempt(sample.storage));
  assert.equal((await recoverSubmittedAttempt(sample.storage, rpc))?.stage, 'BROADCAST_UNKNOWN');
  assert.equal(calls, 1);
});

test('finalized status alone cannot promote a different transaction message', async () => {
  const sample = await fixture();
  await submitHumanApprovedMessage({ ...sample, approvedIntentId: 'approved',
    requiredIntentId: 'approved', maxPayerDebitLamports: 1_020_000,
    recheckLiveState: async () => {} });
  const rpc: Rpc = async (method, params) => method === 'getTransaction'
    ? { slot: 15, meta: { err: null }, transaction: [
      sample.plan.unsignedBase64, 'base64'] }
    : sample.rpc(method, params);
  await assert.rejects(recoverSubmittedAttempt(sample.storage, rpc),
    /FINALIZED_TRANSACTION_MESSAGE_MISMATCH/);
  assert.equal(sample.broadcasts(), 1);
});

test('concurrent double click allows only one wallet prompt and one broadcast', async () => {
  const sample = await fixture();
  const wallet = sample.session.connectedWalletAccount()!.wallet;
  const feature = wallet.features['solana:signTransaction'] as { version: string;
    signTransaction: (input: { transaction: Uint8Array }) => Promise<{ signedTransaction: Uint8Array }[]> };
  let release!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { entered = resolve; });
  let prompts = 0;
  feature.signTransaction = async ({ transaction }) => {
    prompts++;
    entered();
    await gate;
    const signed = Transaction.from(Buffer.from(transaction));
    signed.partialSign(sample.owner);
    return [{ signedTransaction: Uint8Array.from(signed.serialize()) }];
  };
  const input = { ...sample, approvedIntentId: 'approved', requiredIntentId: 'approved',
    maxPayerDebitLamports: 1_020_000, recheckLiveState: async () => {} };
  const first = submitHumanApprovedMessage(input);
  await started;
  await assert.rejects(submitHumanApprovedMessage(input), /DUPLICATE_SUBMISSION_IN_FLIGHT/);
  release();
  await first;
  assert.equal(prompts, 1);
  assert.equal(sample.broadcasts(), 1);
});

test('missing transaction after expiry and a corrupt journal both block blind retry', async () => {
  const sample = await fixture();
  const input = { ...sample, approvedIntentId: 'approved', requiredIntentId: 'approved',
    maxPayerDebitLamports: 1_020_000, recheckLiveState: async () => {} };
  await submitHumanApprovedMessage(input);
  const rpc: Rpc = async (method, params) => method === 'getSignatureStatuses' ? { value: [null] }
    : method === 'getBlockHeight' ? 101 : sample.rpc(method, params);
  await assert.rejects(recoverSubmittedAttempt(sample.storage, rpc), /EXPIRED_WITHOUT_STATUS/);
  await assert.rejects(submitHumanApprovedMessage(input), /PENDING_SIGNATURE/);
  sample.storage.setItem('con56:devnet:pending-signature', '{');
  await assert.rejects(submitHumanApprovedMessage(input), /CORRUPT_ATTEMPT/);
  assert.equal(sample.broadcasts(), 1);
});
