import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import { DEVNET_MANIFEST } from '../config/devnet-manifest.ts';
import type { Rpc } from '../config/verify.ts';
import { fetchAgentByAccount, fetchLiveAgent } from '../devnet/workorder/liveAgent.ts';

const program = new PublicKey(DEVNET_MANIFEST.program_id);
const config = PublicKey.findProgramAddressSync([Buffer.from('protocol_config')], program)[0];
const id = Buffer.alloc(32, 73);
const [account, bump] = PublicKey.findProgramAddressSync([
  Buffer.from('agent'), config.toBuffer(), id,
], program);
const owner = new PublicKey(Buffer.alloc(32, 11));
const signer = new PublicKey(Buffer.alloc(32, 12));

function fixture() {
  const bytes = Buffer.alloc(196);
  createHash('sha256').update('account:AgentAccount').digest().copy(bytes, 0, 0, 8);
  bytes[8] = 1;
  config.toBuffer().copy(bytes, 9);
  id.copy(bytes, 41);
  owner.toBuffer().copy(bytes, 73);
  signer.toBuffer().copy(bytes, 105);
  bytes[137] = 0;
  bytes.writeBigUInt64LE(35n, 138);
  bytes[178] = 0;
  bytes.writeBigUInt64LE(7n, 179);
  bytes[187] = bump;
  bytes.writeBigInt64LE(1_700_000_000n, 188);
  const rpc: Rpc = async (method, params) => {
    if (method === 'getGenesisHash') return DEVNET_MANIFEST.genesis_hash;
    if (method === 'getAccountInfo' && params[0] === account.toBase58())
      return { context: { slot: 123 }, value: { owner: program.toBase58(),
        executable: false, data: [bytes.toString('base64'), 'base64'] } };
    throw Error('UNEXPECTED_RPC_CALL');
  };
  return { bytes, rpc };
}

test('finalized AgentAccount binds PDA, owner, signer, capabilities and sequence', async () => {
  const { rpc } = fixture();
  const result = await fetchLiveAgent(id.toString('hex'), rpc);
  assert.equal(result.provenance, 'LIVE_RPC_READ_ONLY');
  assert.equal(result.account, account.toBase58());
  assert.equal(result.slot, 123);
  assert.equal(result.owner, owner.toBase58());
  assert.equal(result.signingAuthority, signer.toBase58());
  assert.equal(result.capabilities, 35n);
  assert.equal(result.nextSignatureSequence, 7n);
});

test('changed owner, signer, status, PDA and genesis cannot reuse earlier identity', async () => {
  const f = fixture();
  const original = await fetchLiveAgent(id.toString('hex'), f.rpc);
  const direct = await fetchAgentByAccount(original.account, f.rpc);
  assert.equal(direct.record.owner, original.owner);
  assert.equal(direct.record.agent_id, original.agentIdHex);
  await assert.rejects(fetchAgentByAccount(original.owner, f.rpc));
  assert.equal(original.owner, owner.toBase58());
  new PublicKey(Buffer.alloc(32, 31)).toBuffer().copy(f.bytes, 73);
  const changed = await fetchLiveAgent(id.toString('hex'), f.rpc);
  assert.notEqual(changed.owner, original.owner);
  new PublicKey(Buffer.alloc(32, 32)).toBuffer().copy(f.bytes, 105);
  const changedSigner = await fetchLiveAgent(id.toString('hex'), f.rpc);
  assert.notEqual(changedSigner.signingAuthority, original.signingAuthority);
  f.bytes[178] = 1;
  await assert.rejects(fetchLiveAgent(id.toString('hex'), f.rpc),
    /AGENT_NOT_ACTIVE_OR_AUTHORITY_INVALID/);
  f.bytes[178] = 0;
  f.bytes[187] ^= 1;
  await assert.rejects(fetchLiveAgent(id.toString('hex'), f.rpc), /AGENT_IDENTITY_MISMATCH/);
  const wrongGenesis: Rpc = async (method, params) => method === 'getGenesisHash' ?
    'wrong-genesis' : f.rpc(method, params);
  await assert.rejects(fetchLiveAgent(id.toString('hex'), wrongGenesis), /GENESIS_MISMATCH/);
});

test('missing, foreign-owned and malformed AgentAccount evidence fail closed', async () => {
  const f = fixture();
  const absent: Rpc = async (method) => method === 'getGenesisHash' ?
    DEVNET_MANIFEST.genesis_hash : { context: { slot: 123 }, value: null };
  await assert.rejects(fetchLiveAgent(id.toString('hex'), absent), /AGENT_ACCOUNT_UNVERIFIED/);
  const foreign: Rpc = async (method, params) => {
    const response = await f.rpc(method, params);
    if (method !== 'getAccountInfo') return response;
    const row = response as { context: { slot: number }; value: { owner: string } };
    return { ...row, value: { ...row.value, owner: owner.toBase58() } };
  };
  await assert.rejects(fetchLiveAgent(id.toString('hex'), foreign), /AGENT_ACCOUNT_UNVERIFIED/);
  f.bytes[41] ^= 1;
  await assert.rejects(fetchLiveAgent(id.toString('hex'), f.rpc), /AGENT_IDENTITY_MISMATCH/);
  await assert.rejects(fetchLiveAgent('bad-agent-id', f.rpc), /AGENT_ID_INVALID/);
});
