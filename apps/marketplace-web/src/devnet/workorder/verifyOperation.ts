import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import { buildApprovedWorkOrderInstruction,
  simulateApprovedWorkOrderInstruction,
  type WorkOrderInstructionPlan, type WorkOrderSimulation } from '@aerosettle/transaction-sdk';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import { verifyDevnetManifest } from '../../config/verify-devnet-manifest.ts';
import { createRpc, verifyEnvironmentCore, type Rpc } from '../../config/verify.ts';
import { fetchDirectWorkOrder } from './liveOrder.ts';

const CLOCK = 'SysvarC1ock11111111111111111111111111111111';
const DOMAIN = Buffer.from('AEROSETTLE:VERIFICATION_ATTESTATION:V1\0');
export type PreparedVerifyOperation = {
  plan: WorkOrderInstructionPlan; simulation: WorkOrderSimulation;
  attestationSha256: string; verificationStatus: 'Accepted' | 'Rejected';
  completionBps: number; verifiedAtUnix: string; workOrderSlot: number;
};

export async function verificationAttestationHash(workOrderIdHex: string,
  receiptHashHex: string, evidenceHashHex: string, verifier: PublicKey,
  status: 'Accepted' | 'Rejected', bps: number, verifiedAt: bigint): Promise<Buffer> {
  if (![workOrderIdHex, receiptHashHex, evidenceHashHex]
    .every((value) => /^[a-f0-9]{64}$/.test(value)) ||
      !Number.isInteger(bps) || bps < 0 || bps > 10_000 ||
      verifiedAt <= 0n || verifiedAt > (1n << 63n) - 1n)
    throw Error('ATTESTATION_INPUT_INVALID');
  const amount = Buffer.alloc(2); amount.writeUInt16LE(bps);
  const at = Buffer.alloc(8); at.writeBigInt64LE(verifiedAt);
  return Buffer.from(await crypto.subtle.digest('SHA-256',
    Buffer.concat([DOMAIN, Buffer.from([1]), Buffer.from(workOrderIdHex, 'hex'),
      Buffer.from(receiptHashHex, 'hex'), Buffer.from(evidenceHashHex, 'hex'),
      verifier.toBuffer(), Buffer.from([status === 'Accepted' ? 0 : 1]),
      amount, at])));
}

/** Constructs Anchor's canonical attestation over actual submitted hashes. */
export async function prepareVerifyOperation(workOrderAddress: string,
  walletAddress: string, status: 'Accepted' | 'Rejected', bps: number,
  rpc: Rpc = createRpc(DEVNET_MANIFEST.rpc_endpoint),
  readIdl: () => Promise<string> = async () => {
    const response = await fetch('/idl/devnet-idl.json', { cache: 'no-store' });
    if (!response.ok) throw Error('APPROVED_IDL_UNAVAILABLE');
    return response.text();
  }): Promise<PreparedVerifyOperation> {
  if ((status !== 'Accepted' && status !== 'Rejected') ||
      !Number.isInteger(bps) || bps < 0 || bps > 10_000 ||
      (status === 'Rejected' && bps !== 0))
    throw Error('VERIFICATION_COMPLETION_INVALID');
  const signer = new PublicKey(walletAddress);
  const idlText = await readIdl();
  const identity = await verifyEnvironmentCore(DEVNET_MANIFEST, idlText,
    rpc, undefined, undefined, verifyDevnetManifest);
  if (identity.status !== 'DEGRADED_READ_ONLY' ||
      identity.provenance !== 'LIVE_DEVNET_READ_ONLY' ||
      identity.genesis !== DEVNET_MANIFEST.genesis_hash)
    throw Error(`APPROVED_DEVNET_UNVERIFIED:${identity.reason}`);
  const { order, live } = await fetchDirectWorkOrder(workOrderAddress, rpc);
  if (order.status !== 'Submitted' || live.status !== 'Submitted' ||
      live.verifier !== signer.toBase58() ||
      !live.executionReceiptHashHex || !live.evidenceManifestHashHex ||
      !live.executionEndedAtUnix || !live.escrowPda ||
      live.escrowBalanceBaseUnits === null ||
      BigInt(live.escrowBalanceBaseUnits) < BigInt(live.totalAmountBaseUnits))
    throw Error('VERIFY_ROLE_OR_PRESTATE_INVALID');
  const clock = await rpc('getAccountInfo', [CLOCK,
    { encoding: 'base64', commitment: 'finalized' }]) as {
    value?: { data?: [string, string] } | null } | null;
  if (!clock?.value || !Array.isArray(clock.value.data) ||
      clock.value.data[1] !== 'base64') throw Error('CLOCK_UNAVAILABLE');
  const clockBytes = Buffer.from(clock.value.data[0], 'base64');
  if (clockBytes.length < 40 ||
      clockBytes.toString('base64') !== clock.value.data[0])
    throw Error('CLOCK_INVALID');
  const verifiedAt = clockBytes.readBigInt64LE(32);
  if (verifiedAt < BigInt(live.executionEndedAtUnix) ||
      verifiedAt > BigInt(live.verificationDeadlineUnix))
    throw Error('VERIFICATION_DEADLINE_OR_TIMELINE_INVALID');
  const attestation = await verificationAttestationHash(order.work_order_id,
    live.executionReceiptHashHex, live.evidenceManifestHashHex,
    signer, status, bps, verifiedAt);
  const block = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]) as {
    context?: { slot?: number }; value?: { blockhash?: string; lastValidBlockHeight?: number } };
  if (!Number.isSafeInteger(block?.context?.slot) ||
      typeof block?.value?.blockhash !== 'string' ||
      !Number.isSafeInteger(block?.value?.lastValidBlockHeight))
    throw Error('BLOCKHASH_RPC_INCOMPLETE');
  const plan = await buildApprovedWorkOrderInstruction({
    network: 'devnet', genesisHash: DEVNET_MANIFEST.genesis_hash, idlText,
    phase: 'VERIFY', observedStatus: 'Submitted',
    creator: new PublicKey(order.creator),
    workOrderId: Buffer.from(order.work_order_id, 'hex'),
    tokenMint: new PublicKey(DEVNET_MANIFEST.token_mint),
    verifier: signer, feePayer: signer,
    recentBlockhash: block.value.blockhash,
    lastValidBlockHeight: block.value.lastValidBlockHeight!,
    args: { args: { verification_attestation_hash: attestation,
      status, completion_bps: bps, verified_at: verifiedAt } },
  });
  if (plan.review.workOrder !== workOrderAddress)
    throw Error('VERIFY_DERIVED_ACCOUNTS_CHANGED');
  const simulation = await simulateApprovedWorkOrderInstruction(plan, rpc,
    { maxFeeLamports: 20_000, maxRentLamports: 0 });
  return { plan, simulation, attestationSha256: attestation.toString('hex'),
    verificationStatus: status, completionBps: bps,
    verifiedAtUnix: verifiedAt.toString(), workOrderSlot: live.slot };
}
