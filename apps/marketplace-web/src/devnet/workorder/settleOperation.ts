import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import { buildApprovedWorkOrderInstruction,
  simulateApprovedWorkOrderInstruction,
  type WorkOrderInstructionPlan, type WorkOrderSimulation } from '@aerosettle/transaction-sdk';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import { verifyDevnetManifest } from '../../config/verify-devnet-manifest.ts';
import { createRpc, verifyEnvironmentCore, type Rpc } from '../../config/verify.ts';
import { fetchDirectWorkOrder } from './liveOrder.ts';

const MINT = new PublicKey(DEVNET_MANIFEST.token_mint);
const TOKEN = new PublicKey(DEVNET_MANIFEST.token_program);
const ASSOCIATED_TOKEN = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const U64_MAX = (1n << 64n) - 1n;

export type PreparedSettleOperation = {
  plan: WorkOrderInstructionPlan; simulation: WorkOrderSimulation;
  frozenBeneficiary: string; operatorTokenAccount: string;
  creatorRefundTokenAccount: string; payoutBaseUnits: string;
  refundBaseUnits: string; escrowBalanceBaseUnits: string;
  workOrderSlot: number;
};

function ata(owner: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([
    owner.toBuffer(), TOKEN.toBuffer(), MINT.toBuffer(),
  ], ASSOCIATED_TOKEN)[0];
}

async function tokenAccount(rpc: Rpc, address: PublicKey, owner: PublicKey): Promise<bigint> {
  const response = await rpc('getAccountInfo', [address.toBase58(),
    { encoding: 'base64', commitment: 'finalized' }]) as {
    value?: { owner?: string; executable?: boolean; data?: [string, string] } | null } | null;
  if (!response?.value || response.value.owner !== TOKEN.toBase58() ||
      response.value.executable || !Array.isArray(response.value.data) ||
      response.value.data[1] !== 'base64') throw Error('SETTLEMENT_DESTINATION_UNVERIFIED');
  const bytes = Buffer.from(response.value.data[0], 'base64');
  if (bytes.length !== 165 || bytes.toString('base64') !== response.value.data[0] ||
      !bytes.subarray(0, 32).equals(MINT.toBuffer()) ||
      !bytes.subarray(32, 64).equals(owner.toBuffer()) || bytes[108] !== 1)
    throw Error('SETTLEMENT_DESTINATION_IDENTITY_MISMATCH');
  return bytes.readBigUInt64LE(64);
}

/** Simulates SETTLE against live frozen beneficiary and authenticated SPL ATAs. */
export async function prepareSettleOperation(workOrderAddress: string,
  walletAddress: string,
  rpc: Rpc = createRpc(DEVNET_MANIFEST.rpc_endpoint),
  readIdl: () => Promise<string> = async () => {
    const response = await fetch('/idl/devnet-idl.json', { cache: 'no-store' });
    if (!response.ok) throw Error('APPROVED_IDL_UNAVAILABLE');
    return response.text();
  }): Promise<PreparedSettleOperation> {
  const payer = new PublicKey(walletAddress);
  const idlText = await readIdl();
  const identity = await verifyEnvironmentCore(DEVNET_MANIFEST, idlText,
    rpc, undefined, undefined, verifyDevnetManifest);
  if (identity.status !== 'DEGRADED_READ_ONLY' ||
      identity.provenance !== 'LIVE_DEVNET_READ_ONLY' ||
      identity.genesis !== DEVNET_MANIFEST.genesis_hash)
    throw Error(`APPROVED_DEVNET_UNVERIFIED:${identity.reason}`);
  const { order, live } = await fetchDirectWorkOrder(workOrderAddress, rpc);
  if (order.status !== 'Verified' || live.status !== 'Verified' ||
      !live.escrowPda || !live.beneficiary ||
      !live.verificationAttestationHashHex ||
      live.escrowBalanceBaseUnits === null ||
      live.expectedPayoutBaseUnits === null ||
      live.expectedRefundBaseUnits === null)
    throw Error('SETTLEMENT_PRESTATE_OR_ATTESTATION_INVALID');
  const beneficiary = new PublicKey(live.beneficiary);
  const creator = new PublicKey(order.creator);
  const operator = ata(beneficiary);
  const refund = ata(creator);
  if (operator.equals(refund) && !beneficiary.equals(creator))
    throw Error('SETTLEMENT_SHARED_DESTINATION_INVALID');
  const [operatorBefore, refundBefore] = await Promise.all([
    tokenAccount(rpc, operator, beneficiary),
    operator.equals(refund) ? tokenAccount(rpc, operator, creator) :
      tokenAccount(rpc, refund, creator),
  ]);
  const payout = BigInt(live.expectedPayoutBaseUnits);
  const refunded = BigInt(live.expectedRefundBaseUnits);
  const balance = BigInt(live.escrowBalanceBaseUnits);
  if (payout + refunded !== balance || balance < BigInt(live.totalAmountBaseUnits) ||
      operatorBefore + (operator.equals(refund) ? balance : payout) > U64_MAX ||
      (!operator.equals(refund) && refundBefore + refunded > U64_MAX))
    throw Error('SETTLEMENT_VALUE_CONSERVATION_FAILED');
  const block = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]) as {
    context?: { slot?: number }; value?: { blockhash?: string; lastValidBlockHeight?: number } };
  if (!Number.isSafeInteger(block?.context?.slot) ||
      typeof block?.value?.blockhash !== 'string' ||
      !Number.isSafeInteger(block?.value?.lastValidBlockHeight))
    throw Error('BLOCKHASH_RPC_INCOMPLETE');
  const plan = await buildApprovedWorkOrderInstruction({
    network: 'devnet', genesisHash: DEVNET_MANIFEST.genesis_hash, idlText,
    phase: 'SETTLE', observedStatus: 'Verified', creator,
    workOrderId: Buffer.from(order.work_order_id, 'hex'), tokenMint: MINT,
    feePayer: payer, recentBlockhash: block.value.blockhash,
    lastValidBlockHeight: block.value.lastValidBlockHeight!,
    beneficiary, operatorTokenAccount: operator,
    operatorTokenOwner: beneficiary, creatorRefundTokenAccount: refund,
    creatorRefundOwner: creator,
  });
  if (plan.review.workOrder !== workOrderAddress ||
      plan.review.escrow !== live.escrowPda)
    throw Error('SETTLEMENT_DERIVED_ACCOUNTS_CHANGED');
  const simulation = await simulateApprovedWorkOrderInstruction(plan, rpc,
    { maxFeeLamports: 20_000, maxRentLamports: 0 });
  return { plan, simulation, frozenBeneficiary: beneficiary.toBase58(),
    operatorTokenAccount: operator.toBase58(),
    creatorRefundTokenAccount: refund.toBase58(),
    payoutBaseUnits: payout.toString(), refundBaseUnits: refunded.toString(),
    escrowBalanceBaseUnits: balance.toString(), workOrderSlot: live.slot };
}
