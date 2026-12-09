import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Buffer } from 'buffer';
import { Keypair, PublicKey, Transaction } from '@solana/web3.js';
import { DEVNET_MANIFEST } from '../config/devnet-manifest.ts';
import { prepareCreateOperation, type CreateOperationInput } from '../devnet/workorder/createOperation.ts';
import type { Rpc } from '../config/verify.ts';
import { signCreateThenDiscard } from '../devnet/workorder/localCreateSignature.ts';
import { prepareAgentRegistration } from '../devnet/workorder/registerAgentOperation.ts';
import type { WalletIdentitySession } from '../devnet/wallet/standard.ts';

const idl = readFileSync(new URL('../../public/idl/devnet-idl.json', import.meta.url), 'utf8');
const programDataAddress = '7kYZxnujXJ9sKGhG9CbDwThJECb693WvvqVFHGmNSsrr';
const loader = 'BPFLoaderUpgradeab1e11111111111111111111111';
const config = PublicKey.findProgramAddressSync([Buffer.from('protocol_config')],
  new PublicKey(DEVNET_MANIFEST.program_id))[0].toBase58();
const input: CreateOperationInput = {
  creator: 'E9oJS2xuREA3QPsc1GM1Q2vtPQ5nFWTM9tFep1WtjeU1',
  verifier: 'Cb6bzg8x8CeJUQmMQ42UvqGuvcXG4iLxvcqApfh51scv',
  workOrderIdHex: 'ec3afe6e649a127197afbb2a27b9828639e5ddf8d1f52c7621f17e6a0b650e47',
  workManifest: 'An explicit test mission manifest', amountBaseUnits: '1000000',
  requiredCapabilities: '33', evidenceRequirements: '71',
  executionDeadlineUnix: '1800604800', verificationDeadlineUnix: '1800691200',
};
function encoded(bytes: Uint8Array, owner: string, executable = false, slot = 50) {
  return { context: { slot }, value: { data: [Buffer.from(bytes).toString('base64'), 'base64'],
    owner, executable } };
}
function fixture(changes: { genesis?: string; configOwner?: string; paused?: boolean;
  orderExists?: boolean; simulationError?: unknown; fee?: number;
  balance?: number } = {}) {
  const calls: string[] = [];
  const program = Buffer.alloc(36); program[0] = 2;
  program.set(new PublicKey(programDataAddress).toBytes(), 4);
  const programData = Buffer.alloc(45); programData[0] = 3; programData[12] = 1;
  programData.set(new PublicKey('DdHrtAxE5SwcVQUgoKRzoWatZ5yw9UdtBQnRwBizPK2D').toBytes(), 13);
  const mint = Buffer.alloc(82); mint[0] = 1; mint[44] = 6; mint[45] = 1;
  mint.set(new PublicKey('4om6LcFXaZ2Wtbn3P2ZvvyqssXFQs1xjNmE2Fnj7mRHa').toBytes(), 4);
  const protocol = Buffer.alloc(155);
  protocol.set(new PublicKey(DEVNET_MANIFEST.genesis_hash).toBytes(), 41);
  protocol[146] = changes.paused ? 1 : 0;
  const clock = Buffer.alloc(40); clock.writeBigInt64LE(1_800_000_000n, 32);
  const rpc: Rpc = async (method, params) => {
    calls.push(method);
    if (method === 'getGenesisHash') return changes.genesis ?? DEVNET_MANIFEST.genesis_hash;
    if (method === 'getAccountInfo') {
      switch (params[0]) {
        case DEVNET_MANIFEST.program_id: return encoded(program, loader, true);
        case DEVNET_MANIFEST.token_mint: return encoded(mint, DEVNET_MANIFEST.token_program);
        case programDataAddress: return encoded(programData, loader);
        case config: return encoded(protocol, changes.configOwner ?? DEVNET_MANIFEST.program_id);
        case 'SysvarC1ock11111111111111111111111111111111':
          return encoded(clock, 'Sysvar1111111111111111111111111111111111111');
        default: return { context: { slot: 50 }, value: changes.orderExists ? {} : null };
      }
    }
    if (method === 'getLatestBlockhash') return { context: { slot: 51 },
      value: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 200 } };
    if (method === 'getBlockHeight') return 100;
    if (method === 'isBlockhashValid') return { context: { slot: 51 }, value: true };
    if (method === 'getFeeForMessage') return { context: { slot: 51 }, value: changes.fee ?? 5_000 };
    if (method === 'getBalance') return { context: { slot: 51 }, value: changes.balance ?? 50_000_000 };
    if (method === 'getMinimumBalanceForRentExemption')
      return params[0] === 196 ? 834_300 : 1_835_975;
    if (method === 'simulateTransaction') return { context: { slot: 52 },
      value: { err: changes.simulationError ?? null, unitsConsumed: 43_000 } };
    throw Error(`UNEXPECTED_RPC_METHOD:${method}`);
  };
  return { rpc, calls };
}

test('main marketplace prepares a Solflare-owned AgentAccount without registration send', async () => {
  const { rpc, calls } = fixture();
  const result = await prepareAgentRegistration({
    owner: 'GdkPB1etGQZUFTseDJz1Z3ErowbR7iWzGijCBFSyJtLS',
    agentIdHex: '11'.repeat(32), metadata: 'CON-56 test drone',
    capabilities: '33',
  }, rpc, async () => idl);
  assert.equal(result.plan.review.phase, 'REGISTER_AGENT');
  assert.equal(result.plan.review.owner, result.owner);
  assert.equal(result.plan.review.signingAuthority, result.owner);
  assert.equal(result.simulation.rentLamports, 834_300);
  assert.equal(result.simulation.stage, 'SIMULATED');
  assert.ok(calls.includes('simulateTransaction'));
  assert.ok(!calls.includes('sendTransaction'));
});

test('test agent registration rejects prior account, pause, insufficient SOL and wrong IDL', async () => {
  const input = { owner: 'GdkPB1etGQZUFTseDJz1Z3ErowbR7iWzGijCBFSyJtLS',
    agentIdHex: '11'.repeat(32), metadata: 'CON-56 test drone', capabilities: '33' };
  for (const change of [{ orderExists: true }, { paused: true }, { balance: 0 }]) {
    const { rpc, calls } = fixture(change);
    await assert.rejects(prepareAgentRegistration(input, rpc, async () => idl));
    assert.ok(!calls.includes('sendTransaction'));
  }
  const { rpc, calls } = fixture();
  await assert.rejects(prepareAgentRegistration(input, rpc, async () => idl + ' '));
  assert.ok(!calls.includes('simulateTransaction'));
});

test('main frontend CREATE binds real RPC identity, protocol state and exact unsigned simulation', async () => {
  const { rpc, calls } = fixture();
  const result = await prepareCreateOperation(input, rpc, async () => idl);
  assert.equal(result.plan.review.phase, 'CREATE');
  assert.equal(result.plan.review.feePayer, input.creator);
  assert.equal(result.plan.review.tokenMint, DEVNET_MANIFEST.token_mint);
  assert.equal(result.simulation.stage, 'SIMULATED');
  assert.equal(result.simulation.feeLamports, 5_000);
  assert.equal(result.simulation.rentLamports, 1_835_975);
  assert.equal(result.simulation.messageSha256, result.plan.messageSha256);
  assert.equal(result.simulation.approvalSha256, result.plan.approvalSha256);
  assert.ok(calls.includes('simulateTransaction'));
  assert.ok(!calls.includes('sendTransaction'));
});

test('CREATE fails before simulation for wrong genesis, changed IDL, config owner or pause', async () => {
  for (const change of [{ genesis: 'wrong' }, { configOwner: loader }, { paused: true }]) {
    const { rpc, calls } = fixture(change);
    await assert.rejects(prepareCreateOperation(input, rpc, async () => idl));
    assert.ok(!calls.includes('simulateTransaction'));
  }
  const { rpc, calls } = fixture();
  await assert.rejects(prepareCreateOperation(input, rpc, async () => idl + ' '));
  assert.ok(!calls.includes('simulateTransaction'));
});

test('CREATE rejects existing order, changed economic terms, failed simulation and excess fee', async () => {
  for (const [change, data] of [
    [{ orderExists: true }, input],
    [{}, { ...input, amountBaseUnits: '10000001' }],
    [{ simulationError: 'AccountNotFound' }, input],
    [{ fee: 20_001 }, input],
  ] as const) {
    const { rpc, calls } = fixture(change);
    await assert.rejects(prepareCreateOperation(data, rpc, async () => idl));
    assert.ok(!calls.includes('sendTransaction'));
  }
});

test('local full-marketplace signature proof checks the exact CREATE bytes and never broadcasts', async () => {
  const key = Keypair.generate();
  const { rpc, calls } = fixture();
  const prepared = await prepareCreateOperation({ ...input,
    creator: key.publicKey.toBase58() }, rpc, async () => idl);
  const account = { address: key.publicKey.toBase58(), chains: ['solana:devnet'] };
  let requestedChain = '';
  const wallet = { features: { 'solana:signTransaction': {
    version: '1.0.0', signTransaction: async ({ transaction, chain }:
      { transaction: Uint8Array; chain: string }) => {
      requestedChain = chain;
      const signed = Transaction.from(Buffer.from(transaction));
      signed.sign(key);
      return [{ signedTransaction: Uint8Array.from(signed.serialize()) }];
    },
  } } };
  const session = { connectedWalletAccount: () => ({ wallet, account,
    address: account.address, generation: 1 }),
    sameConnectedWallet: () => true } as unknown as WalletIdentitySession;
  assert.equal(await signCreateThenDiscard(session, prepared, rpc),
    'EXACT_SIGNATURE_VERIFIED_AND_DISCARDED');
  assert.equal(requestedChain, 'solana:devnet');
  assert.ok(!calls.includes('sendTransaction'));
  assert.ok(!calls.includes('sendRawTransaction'));
});

test('local signature proof fails closed on wallet change and altered signed message', async () => {
  const key = Keypair.generate();
  const prepared = await prepareCreateOperation({ ...input,
    creator: key.publicKey.toBase58() }, fixture().rpc, async () => idl);
  const account = { address: key.publicKey.toBase58(), chains: ['solana:devnet'] };
  let current = true;
  const wallet = { features: { 'solana:signTransaction': {
    version: '1.0.0', signTransaction: async ({ transaction }:
      { transaction: Uint8Array }) => {
      const signed = Transaction.from(Buffer.from(transaction));
      signed.recentBlockhash = new PublicKey(new Uint8Array(32).fill(7)).toBase58();
      signed.sign(key);
      return [{ signedTransaction: Uint8Array.from(signed.serialize()) }];
    },
  } } };
  const session = { connectedWalletAccount: () => ({ wallet, account,
    address: account.address, generation: 1 }),
    sameConnectedWallet: () => current } as unknown as WalletIdentitySession;
  await assert.rejects(signCreateThenDiscard(session, prepared, fixture().rpc),
    /different or invalid message/);
  current = false;
  await assert.rejects(signCreateThenDiscard(session, prepared, fixture().rpc),
    /WALLET_CHANGED_BEFORE_SIGNATURE/);
});
