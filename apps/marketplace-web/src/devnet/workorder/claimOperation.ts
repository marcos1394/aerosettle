import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import { buildApprovedWorkOrderInstruction,
  simulateApprovedWorkOrderInstruction,
  type WorkOrderInstructionPlan, type WorkOrderSimulation } from '@aerosettle/transaction-sdk';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import { verifyDevnetManifest } from '../../config/verify-devnet-manifest.ts';
import { createRpc, verifyEnvironmentCore, type Rpc } from '../../config/verify.ts';
import { fetchLiveAgent, type LiveAgent } from './liveAgent.ts';
import { fetchDirectWorkOrder } from './liveOrder.ts';

const PROGRAM = new PublicKey(DEVNET_MANIFEST.program_id);
const CONFIG = PublicKey.findProgramAddressSync([Buffer.from('protocol_config')], PROGRAM)[0];
const CLOCK = 'SysvarC1ock11111111111111111111111111111111';

export type PreparedClaimOperation = {
  plan: WorkOrderInstructionPlan; simulation: WorkOrderSimulation;
  agent: LiveAgent; beneficiary: string; workOrderSlot: number;
};

/** Builds and simulates CLAIM only after authenticating the current agent and order. */
export async function prepareClaimOperation(workOrderAddress: string,
  agentIdHex: string, walletAddress: string,
  rpc: Rpc = createRpc(DEVNET_MANIFEST.rpc_endpoint),
  readIdl: () => Promise<string> = async () => {
    const response = await fetch('/idl/devnet-idl.json', { cache: 'no-store' });
    if (!response.ok) throw Error('APPROVED_IDL_UNAVAILABLE');
    return response.text();
  }): Promise<PreparedClaimOperation> {
  const signer = new PublicKey(walletAddress);
  const idlText = await readIdl();
  const identity = await verifyEnvironmentCore(DEVNET_MANIFEST, idlText,
    rpc, undefined, undefined, verifyDevnetManifest);
  if (identity.status !== 'DEGRADED_READ_ONLY' ||
      identity.provenance !== 'LIVE_DEVNET_READ_ONLY' ||
      identity.genesis !== DEVNET_MANIFEST.genesis_hash)
    throw Error(`APPROVED_DEVNET_UNVERIFIED:${identity.reason}`);
  const { order, live } = await fetchDirectWorkOrder(workOrderAddress, rpc);
  if (order.status !== 'Open' || live.status !== 'Open' ||
      live.escrowPda === null || live.escrowBalanceBaseUnits === null ||
      BigInt(live.escrowBalanceBaseUnits) < BigInt(live.totalAmountBaseUnits))
    throw Error('CLAIM_PRESTATE_OR_ESCROW_INVALID');
  const agent = await fetchLiveAgent(agentIdHex, rpc);
  if (agent.signingAuthority !== signer.toBase58() ||
      (agent.capabilities & BigInt(order.required_capabilities)) !==
        BigInt(order.required_capabilities)) throw Error('CLAIM_AGENT_UNAUTHORIZED');
  const clock = await rpc('getAccountInfo', [CLOCK,
    { encoding: 'base64', commitment: 'finalized' }]) as {
    value?: { data?: [string, string] } | null } | null;
  if (!clock?.value || !Array.isArray(clock.value.data) ||
      clock.value.data[1] !== 'base64') throw Error('CLOCK_UNAVAILABLE');
  const clockBytes = Buffer.from(clock.value.data[0], 'base64');
  if (clockBytes.length < 40 ||
      clockBytes.toString('base64') !== clock.value.data[0] ||
      clockBytes.readBigInt64LE(32) > BigInt(live.executionDeadlineUnix))
    throw Error('CLAIM_DEADLINE_ELAPSED_OR_CLOCK_INVALID');
  const block = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]) as {
    context?: { slot?: number }; value?: { blockhash?: string; lastValidBlockHeight?: number } };
  if (!Number.isSafeInteger(block?.context?.slot) ||
      typeof block?.value?.blockhash !== 'string' ||
      !Number.isSafeInteger(block?.value?.lastValidBlockHeight))
    throw Error('BLOCKHASH_RPC_INCOMPLETE');
  const plan = await buildApprovedWorkOrderInstruction({
    network: 'devnet', genesisHash: DEVNET_MANIFEST.genesis_hash, idlText,
    phase: 'CLAIM', observedStatus: 'Open',
    creator: new PublicKey(order.creator),
    workOrderId: Buffer.from(order.work_order_id, 'hex'),
    tokenMint: new PublicKey(DEVNET_MANIFEST.token_mint),
    agentId: Buffer.from(agentIdHex, 'hex'), agentSigner: signer,
    feePayer: signer, recentBlockhash: block.value.blockhash,
    lastValidBlockHeight: block.value.lastValidBlockHeight!,
  });
  if (plan.review.protocolConfig !== CONFIG.toBase58() ||
      plan.review.workOrder !== workOrderAddress ||
      !plan.review.accounts.some((account) => account.pubkey === agent.account))
    throw Error('CLAIM_DERIVED_ACCOUNTS_CHANGED');
  const simulation = await simulateApprovedWorkOrderInstruction(plan, rpc,
    { maxFeeLamports: 20_000, maxRentLamports: 0 });
  return { plan, simulation, agent, beneficiary: agent.owner,
    workOrderSlot: live.slot };
}
