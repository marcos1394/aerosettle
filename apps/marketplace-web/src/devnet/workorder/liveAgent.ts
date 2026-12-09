import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import type { Rpc } from '../../config/verify.ts';

const PROGRAM = new PublicKey(DEVNET_MANIFEST.program_id);
const CONFIG = PublicKey.findProgramAddressSync([Buffer.from('protocol_config')], PROGRAM)[0];
const ZERO = new PublicKey(new Uint8Array(32)).toBase58();

export type LiveAgent = {
  provenance: 'LIVE_RPC_READ_ONLY'; slot: number; account: string;
  agentIdHex: string; owner: string; signingAuthority: string;
  capabilities: bigint; status: 'Active'; nextSignatureSequence: bigint;
};

/** Reads and authenticates the current AgentAccount before an agent operation. */
export async function fetchLiveAgent(agentIdHex: string, rpc: Rpc,
  signal?: AbortSignal): Promise<LiveAgent> {
  if (!/^[a-f0-9]{64}$/.test(agentIdHex)) throw Error('AGENT_ID_INVALID');
  if (await rpc('getGenesisHash', [], signal) !== DEVNET_MANIFEST.genesis_hash)
    throw Error('GENESIS_MISMATCH');
  const id = Buffer.from(agentIdHex, 'hex');
  const [address, bump] = PublicKey.findProgramAddressSync([
    Buffer.from('agent'), CONFIG.toBuffer(), id,
  ], PROGRAM);
  const response = await rpc('getAccountInfo', [address.toBase58(),
    { encoding: 'base64', commitment: 'finalized' }], signal) as {
    context?: { slot?: number }; value?: {
      owner?: string; executable?: boolean; data?: [string, string] } | null } | null;
  if (!response || !Number.isSafeInteger(response.context?.slot) ||
      !response.value || response.value.owner !== PROGRAM.toBase58() ||
      response.value.executable || !Array.isArray(response.value.data) ||
      response.value.data[1] !== 'base64') throw Error('AGENT_ACCOUNT_UNVERIFIED');
  const bytes = Buffer.from(response.value.data[0], 'base64');
  const discriminator = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode('account:AgentAccount'))).subarray(0, 8);
  if (bytes.length !== 196 || bytes.toString('base64') !== response.value.data[0] ||
      !bytes.subarray(0, 8).equals(discriminator) || bytes[8] !== 1 ||
      !bytes.subarray(9, 41).equals(CONFIG.toBuffer()) ||
      !bytes.subarray(41, 73).equals(id) || bytes[137] > 9 ||
      bytes[187] !== bump) throw Error('AGENT_IDENTITY_MISMATCH');
  const owner = new PublicKey(bytes.subarray(73, 105)).toBase58();
  const signingAuthority = new PublicKey(bytes.subarray(105, 137)).toBase58();
  if (owner === ZERO || signingAuthority === ZERO || bytes[178] !== 0)
    throw Error('AGENT_NOT_ACTIVE_OR_AUTHORITY_INVALID');
  if (signal?.aborted) throw Error('REQUEST_ABORTED');
  return { provenance: 'LIVE_RPC_READ_ONLY', slot: response.context!.slot!,
    account: address.toBase58(), agentIdHex, owner, signingAuthority,
    capabilities: bytes.readBigUInt64LE(138), status: 'Active',
    nextSignatureSequence: bytes.readBigUInt64LE(179) };
}
