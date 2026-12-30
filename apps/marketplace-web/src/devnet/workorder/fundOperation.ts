import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import { buildApprovedWorkOrderInstruction,
  simulateApprovedWorkOrderInstruction,
  type WorkOrderInstructionPlan, type WorkOrderSimulation } from '@aerosettle/transaction-sdk';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import { verifyDevnetManifest } from '../../config/verify-devnet-manifest.ts';
import { createRpc, verifyEnvironmentCore, type Rpc } from '../../config/verify.ts';
import { fetchDirectWorkOrder } from './liveOrder.ts';

const PROGRAM = new PublicKey(DEVNET_MANIFEST.program_id);
const MINT = new PublicKey(DEVNET_MANIFEST.token_mint);
const TOKEN = new PublicKey(DEVNET_MANIFEST.token_program);
const CONFIG = PublicKey.findProgramAddressSync([Buffer.from('protocol_config')], PROGRAM)[0];
const ASSOCIATED_TOKEN = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const CLOCK = 'SysvarC1ock11111111111111111111111111111111';

export type PreparedFundOperation = {
  plan: WorkOrderInstructionPlan; simulation: WorkOrderSimulation;
  amountBaseUnits: string; creatorTokenAccount: string;
  sourceBalanceBaseUnits: string; workOrderSlot: number;
};

function account(value: unknown, label: string): { slot: number; owner: string;
  executable: boolean; data: Buffer } {
  const body = value as { context?: { slot?: number }; value?: {
    owner?: string; executable?: boolean; data?: [string, string] } | null } | null;
  if (!body || !Number.isSafeInteger(body.context?.slot) || !body.value ||
      typeof body.value.owner !== 'string' || typeof body.value.executable !== 'boolean' ||
      !Array.isArray(body.value.data) || body.value.data[1] !== 'base64')
    throw Error(`${label}_RPC_INCOMPLETE`);
  const bytes = Buffer.from(body.value.data[0], 'base64');
  if (bytes.toString('base64') !== body.value.data[0]) throw Error(`${label}_RPC_INVALID`);
  return { slot: body.context!.slot!, owner: body.value.owner,
    executable: body.value.executable, data: bytes };
}

/** Prepares FUND on the real marketplace route; no signature or submission path. */
export async function prepareFundOperation(workOrderAddress: string, walletAddress: string,
  rpc: Rpc = createRpc(DEVNET_MANIFEST.rpc_endpoint),
  readIdl: () => Promise<string> = async () => {
    const response = await fetch('/idl/devnet-idl.json', { cache: 'no-store' });
    if (!response.ok) throw Error('APPROVED_IDL_UNAVAILABLE');
    return response.text();
  }): Promise<PreparedFundOperation> {
  const creator = new PublicKey(walletAddress);
  const idlText = await readIdl();
  const identity = await verifyEnvironmentCore(DEVNET_MANIFEST, idlText,
    rpc, undefined, undefined, verifyDevnetManifest);
  if (identity.status !== 'DEGRADED_READ_ONLY' ||
      identity.provenance !== 'LIVE_DEVNET_READ_ONLY' ||
      identity.genesis !== DEVNET_MANIFEST.genesis_hash)
    throw Error(`APPROVED_DEVNET_UNVERIFIED:${identity.reason}`);
  const { order, live } = await fetchDirectWorkOrder(workOrderAddress, rpc);
  if (order.status !== 'Draft' || live.status !== 'Draft' ||
      order.creator !== creator.toBase58() || live.escrowPda !== null)
    throw Error('FUND_ROLE_OR_PRESTATE_MISMATCH');
  const total = BigInt(live.totalAmountBaseUnits);
  if (total <= 0n || total > 10_000_000n) throw Error('TEST_AMOUNT_CAP_EXCEEDED');
  const config = account(await rpc('getAccountInfo', [CONFIG.toBase58(),
    { encoding: 'base64', commitment: 'finalized' }]), 'PROTOCOL_CONFIG');
  if (config.owner !== PROGRAM.toBase58() || config.executable ||
      config.data.length !== 155 || config.data[146] !== 0 ||
      !config.data.subarray(41, 73).equals(new PublicKey(DEVNET_MANIFEST.genesis_hash).toBuffer()))
    throw Error('PROTOCOL_CONFIG_IDENTITY_OR_PAUSE_MISMATCH');
  const clock = account(await rpc('getAccountInfo', [CLOCK,
    { encoding: 'base64', commitment: 'finalized' }]), 'CLOCK');
  if (clock.data.length < 40 ||
      clock.data.readBigInt64LE(32) >= BigInt(live.executionDeadlineUnix))
    throw Error('FUND_DEADLINE_ELAPSED');
  const source = PublicKey.findProgramAddressSync([
    creator.toBuffer(), TOKEN.toBuffer(), MINT.toBuffer(),
  ], ASSOCIATED_TOKEN)[0];
  const token = account(await rpc('getAccountInfo', [source.toBase58(),
    { encoding: 'base64', commitment: 'finalized' }]), 'CREATOR_TOKEN');
  if (token.owner !== TOKEN.toBase58() || token.executable ||
      token.data.length !== 165 ||
      !token.data.subarray(0, 32).equals(MINT.toBuffer()) ||
      !token.data.subarray(32, 64).equals(creator.toBuffer()) ||
      token.data[108] !== 1)
    throw Error('CREATOR_TOKEN_IDENTITY_MISMATCH');
  const sourceBalance = token.data.readBigUInt64LE(64);
  if (sourceBalance < total) throw Error('CREATOR_TEST_TOKEN_BALANCE_INSUFFICIENT');
  const escrow = PublicKey.findProgramAddressSync([
    Buffer.from('escrow'), new PublicKey(order.work_order_account).toBuffer(),
  ], PROGRAM)[0];
  const existingEscrow = await rpc('getAccountInfo', [escrow.toBase58(),
    { encoding: 'base64', commitment: 'finalized' }]) as { value?: unknown };
  if (!existingEscrow || !('value' in existingEscrow) || existingEscrow.value !== null)
    throw Error('DRAFT_ESCROW_ALREADY_EXISTS_OR_RPC_INCOMPLETE');
  const block = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]) as {
    context?: { slot?: number }; value?: { blockhash?: string; lastValidBlockHeight?: number } };
  if (!Number.isSafeInteger(block?.context?.slot) ||
      typeof block?.value?.blockhash !== 'string' ||
      !Number.isSafeInteger(block?.value?.lastValidBlockHeight))
    throw Error('BLOCKHASH_RPC_INCOMPLETE');
  const plan = await buildApprovedWorkOrderInstruction({
    network: 'devnet', genesisHash: DEVNET_MANIFEST.genesis_hash, idlText,
    phase: 'FUND', observedStatus: 'Draft', creator,
    workOrderId: Buffer.from(order.work_order_id, 'hex'), tokenMint: MINT,
    feePayer: creator, recentBlockhash: block.value.blockhash,
    lastValidBlockHeight: block.value.lastValidBlockHeight!,
    creatorTokenAccount: source, creatorTokenOwner: creator, creatorTokenMint: MINT,
  });
  if (plan.review.workOrder !== order.work_order_account ||
      plan.review.escrow !== escrow.toBase58())
    throw Error('FUND_DERIVED_ACCOUNTS_CHANGED');
  const simulation = await simulateApprovedWorkOrderInstruction(plan, rpc,
    { maxFeeLamports: 20_000, maxRentLamports: 5_000_000 });
  return { plan, simulation, amountBaseUnits: total.toString(),
    creatorTokenAccount: source.toBase58(),
    sourceBalanceBaseUnits: sourceBalance.toString(), workOrderSlot: live.slot };
}
