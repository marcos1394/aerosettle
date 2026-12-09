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

const CLOCK = 'SysvarC1ock11111111111111111111111111111111';
const U64_MAX = (1n << 64n) - 1n;

export type SubmitOperationInput = {
  workOrderAddress: string; agentIdHex: string; walletAddress: string;
  executionReceipt: string; evidenceManifest: string;
  providedEvidence: string; executionStartedAtUnix: string;
  executionEndedAtUnix: string;
};
export type PreparedSubmitOperation = {
  plan: WorkOrderInstructionPlan; simulation: WorkOrderSimulation;
  agent: LiveAgent; receiptSha256: string; evidenceSha256: string;
  providedEvidence: string; claimedBeneficiary: string; workOrderSlot: number;
};

function unsigned(value: string, label: string): bigint {
  if (!/^(0|[1-9][0-9]*)$/.test(value)) throw Error(`${label}_INVALID`);
  const number = BigInt(value);
  if (number > U64_MAX) throw Error(`${label}_OVERFLOW`);
  return number;
}
function timestamp(value: string, label: string): bigint {
  const number = unsigned(value, label);
  if (number === 0n || number > (1n << 63n) - 1n)
    throw Error(`${label}_OUT_OF_RANGE`);
  return number;
}

/** Prepares SUBMIT from supplied test evidence; hashes never certify physical execution. */
export async function prepareSubmitOperation(input: SubmitOperationInput,
  rpc: Rpc = createRpc(DEVNET_MANIFEST.rpc_endpoint),
  readIdl: () => Promise<string> = async () => {
    const response = await fetch('/idl/devnet-idl.json', { cache: 'no-store' });
    if (!response.ok) throw Error('APPROVED_IDL_UNAVAILABLE');
    return response.text();
  }): Promise<PreparedSubmitOperation> {
  if (!input.executionReceipt.trim() || !input.evidenceManifest.trim() ||
      input.executionReceipt.length > 2_000 || input.evidenceManifest.length > 2_000)
    throw Error('TEST_EXECUTION_EVIDENCE_REQUIRED');
  const evidence = unsigned(input.providedEvidence, 'PROVIDED_EVIDENCE');
  const started = timestamp(input.executionStartedAtUnix, 'EXECUTION_START');
  const ended = timestamp(input.executionEndedAtUnix, 'EXECUTION_END');
  const signer = new PublicKey(input.walletAddress);
  const idlText = await readIdl();
  const identity = await verifyEnvironmentCore(DEVNET_MANIFEST, idlText,
    rpc, undefined, undefined, verifyDevnetManifest);
  if (identity.status !== 'DEGRADED_READ_ONLY' ||
      identity.provenance !== 'LIVE_DEVNET_READ_ONLY' ||
      identity.genesis !== DEVNET_MANIFEST.genesis_hash)
    throw Error(`APPROVED_DEVNET_UNVERIFIED:${identity.reason}`);
  const { order, live } = await fetchDirectWorkOrder(input.workOrderAddress, rpc);
  if (order.status !== 'Claimed' || live.status !== 'Claimed' ||
      !live.claimedAgent || !live.beneficiary || !live.claimedAtUnix ||
      !live.escrowPda || live.escrowBalanceBaseUnits === null ||
      BigInt(live.escrowBalanceBaseUnits) < BigInt(live.totalAmountBaseUnits))
    throw Error('SUBMIT_PRESTATE_OR_ESCROW_INVALID');
  const agent = await fetchLiveAgent(input.agentIdHex, rpc);
  if (agent.account !== live.claimedAgent ||
      agent.signingAuthority !== signer.toBase58() ||
      agent.owner !== live.beneficiary ||
      (agent.capabilities & BigInt(order.required_capabilities)) !==
        BigInt(order.required_capabilities))
    throw Error('SUBMIT_AGENT_IDENTITY_CHANGED');
  const clock = await rpc('getAccountInfo', [CLOCK,
    { encoding: 'base64', commitment: 'finalized' }]) as {
    value?: { data?: [string, string] } | null } | null;
  if (!clock?.value || !Array.isArray(clock.value.data) ||
      clock.value.data[1] !== 'base64') throw Error('CLOCK_UNAVAILABLE');
  const clockBytes = Buffer.from(clock.value.data[0], 'base64');
  if (clockBytes.length < 40 ||
      clockBytes.toString('base64') !== clock.value.data[0])
    throw Error('CLOCK_INVALID');
  const now = clockBytes.readBigInt64LE(32);
  if (started < BigInt(live.claimedAtUnix) || ended < started ||
      ended > now || ended > BigInt(live.executionDeadlineUnix) ||
      now > BigInt(live.verificationDeadlineUnix) ||
      (evidence & BigInt(live.evidenceRequirements)) !==
        BigInt(live.evidenceRequirements))
    throw Error('SUBMIT_EVIDENCE_OR_TIMELINE_INVALID');
  const receipt = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(input.executionReceipt.trim())));
  const manifest = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(input.evidenceManifest.trim())));
  const block = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]) as {
    context?: { slot?: number }; value?: { blockhash?: string; lastValidBlockHeight?: number } };
  if (!Number.isSafeInteger(block?.context?.slot) ||
      typeof block?.value?.blockhash !== 'string' ||
      !Number.isSafeInteger(block?.value?.lastValidBlockHeight))
    throw Error('BLOCKHASH_RPC_INCOMPLETE');
  const plan = await buildApprovedWorkOrderInstruction({
    network: 'devnet', genesisHash: DEVNET_MANIFEST.genesis_hash, idlText,
    phase: 'SUBMIT', observedStatus: 'Claimed',
    creator: new PublicKey(order.creator),
    workOrderId: Buffer.from(order.work_order_id, 'hex'),
    tokenMint: new PublicKey(DEVNET_MANIFEST.token_mint),
    agentId: Buffer.from(input.agentIdHex, 'hex'), agentSigner: signer,
    feePayer: signer, recentBlockhash: block.value.blockhash,
    lastValidBlockHeight: block.value.lastValidBlockHeight!,
    args: { args: { execution_receipt_hash: receipt,
      evidence_manifest_hash: manifest, provided_evidence: evidence,
      execution_started_at: started, execution_ended_at: ended,
      signature_sequence: agent.nextSignatureSequence } },
  });
  if (plan.review.workOrder !== input.workOrderAddress ||
      !plan.review.accounts.some((account) => account.pubkey === agent.account))
    throw Error('SUBMIT_DERIVED_ACCOUNTS_CHANGED');
  const simulation = await simulateApprovedWorkOrderInstruction(plan, rpc,
    { maxFeeLamports: 20_000, maxRentLamports: 0 });
  return { plan, simulation, agent, receiptSha256: receipt.toString('hex'),
    evidenceSha256: manifest.toString('hex'),
    providedEvidence: evidence.toString(),
    claimedBeneficiary: live.beneficiary, workOrderSlot: live.slot };
}
