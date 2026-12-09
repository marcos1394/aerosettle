import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import { buildApprovedAgentRegistration,
  simulateApprovedWorkOrderInstruction,
  type AgentRegistrationPlan, type WorkOrderSimulation } from '@aerosettle/transaction-sdk';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import { verifyDevnetManifest } from '../../config/verify-devnet-manifest.ts';
import { createRpc, verifyEnvironmentCore, type Rpc } from '../../config/verify.ts';

const PROGRAM = new PublicKey(DEVNET_MANIFEST.program_id);
const CONFIG = PublicKey.findProgramAddressSync([Buffer.from('protocol_config')], PROGRAM)[0];

export type PreparedAgentRegistration = {
  plan: AgentRegistrationPlan; simulation: WorkOrderSimulation;
  agentIdHex: string; metadataSha256: string; owner: string;
  capabilities: string; protocolConfigSlot: number;
};

/** Prepares Solflare-owned test AgentAccount on the actual marketplace route. */
export async function prepareAgentRegistration(input: {
  owner: string; agentIdHex: string; metadata: string; capabilities: string;
}, rpc: Rpc = createRpc(DEVNET_MANIFEST.rpc_endpoint),
readIdl: () => Promise<string> = async () => {
  const response = await fetch('/idl/devnet-idl.json', { cache: 'no-store' });
  if (!response.ok) throw Error('APPROVED_IDL_UNAVAILABLE');
  return response.text();
}): Promise<PreparedAgentRegistration> {
  if (!/^[a-f0-9]{64}$/.test(input.agentIdHex) ||
      input.agentIdHex === '0'.repeat(64) ||
      !input.metadata.trim() || input.metadata.length > 2_000 ||
      !/^[1-9][0-9]*$/.test(input.capabilities))
    throw Error('TEST_AGENT_INPUT_INVALID');
  const capabilities = BigInt(input.capabilities);
  if (capabilities > 65_535n) throw Error('TEST_AGENT_CAPABILITY_CAP_EXCEEDED');
  const owner = new PublicKey(input.owner);
  const idlText = await readIdl();
  const identity = await verifyEnvironmentCore(DEVNET_MANIFEST, idlText,
    rpc, undefined, undefined, verifyDevnetManifest);
  if (identity.status !== 'DEGRADED_READ_ONLY' ||
      identity.provenance !== 'LIVE_DEVNET_READ_ONLY' ||
      identity.genesis !== DEVNET_MANIFEST.genesis_hash)
    throw Error(`APPROVED_DEVNET_UNVERIFIED:${identity.reason}`);
  const config = await rpc('getAccountInfo', [CONFIG.toBase58(),
    { encoding: 'base64', commitment: 'finalized' }]) as {
    context?: { slot?: number }; value?: {
      owner?: string; executable?: boolean; data?: [string, string] } | null } | null;
  if (!config?.value || !Number.isSafeInteger(config.context?.slot) ||
      config.value.owner !== PROGRAM.toBase58() || config.value.executable ||
      !Array.isArray(config.value.data) || config.value.data[1] !== 'base64')
    throw Error('PROTOCOL_CONFIG_UNVERIFIED');
  const configBytes = Buffer.from(config.value.data[0], 'base64');
  if (configBytes.length !== 155 ||
      configBytes.toString('base64') !== config.value.data[0] ||
      configBytes[146] !== 0 ||
      !configBytes.subarray(41, 73).equals(new PublicKey(DEVNET_MANIFEST.genesis_hash).toBuffer()))
    throw Error('PROTOCOL_CONFIG_IDENTITY_OR_PAUSE_MISMATCH');
  const metadataHash = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(input.metadata.trim())));
  const block = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]) as {
    context?: { slot?: number }; value?: { blockhash?: string; lastValidBlockHeight?: number } };
  if (!Number.isSafeInteger(block?.context?.slot) ||
      typeof block?.value?.blockhash !== 'string' ||
      !Number.isSafeInteger(block?.value?.lastValidBlockHeight))
    throw Error('BLOCKHASH_RPC_INCOMPLETE');
  const plan = await buildApprovedAgentRegistration({
    genesisHash: DEVNET_MANIFEST.genesis_hash, idlText, owner,
    signingAuthority: owner, agentId: Buffer.from(input.agentIdHex, 'hex'),
    agentType: 'Drone', capabilities, metadataHash,
    recentBlockhash: block.value.blockhash,
    lastValidBlockHeight: block.value.lastValidBlockHeight!,
  });
  const existing = await rpc('getAccountInfo', [plan.review.agentAccount,
    { encoding: 'base64', commitment: 'finalized' }]) as { value?: unknown } | null;
  if (!existing || !('value' in existing) || existing.value !== null)
    throw Error('AGENT_ALREADY_REGISTERED_OR_RPC_INCOMPLETE');
  const simulation = await simulateApprovedWorkOrderInstruction(plan, rpc,
    { maxFeeLamports: 20_000, maxRentLamports: 1_000_000 });
  const balance = await rpc('getBalance', [owner.toBase58(),
    { commitment: 'finalized' }]) as { value?: unknown };
  if (!Number.isSafeInteger(balance?.value) ||
      Number(balance.value) < simulation.maxPayerDebitLamports)
    throw Error('TEST_AGENT_SOL_BALANCE_INSUFFICIENT');
  return { plan, simulation, agentIdHex: input.agentIdHex,
    metadataSha256: metadataHash.toString('hex'), owner: owner.toBase58(),
    capabilities: capabilities.toString(), protocolConfigSlot: config.context!.slot! };
}
