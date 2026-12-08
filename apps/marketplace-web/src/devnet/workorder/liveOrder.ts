import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import type { Rpc } from '../../config/verify.ts';
import type { VerifiedWorkOrder, WorkOrderStatus } from '../catalog.ts';

const PROGRAM = new PublicKey(DEVNET_MANIFEST.program_id);
const CONFIG = PublicKey.findProgramAddressSync([Buffer.from('protocol_config')], PROGRAM)[0];
const MINT = new PublicKey(DEVNET_MANIFEST.token_mint);
const TOKEN = new PublicKey(DEVNET_MANIFEST.token_program);
const ZERO = new PublicKey(new Uint8Array(32)).toBase58();
const STATUS: WorkOrderStatus[] = ['Draft', 'Open', 'Claimed', 'Submitted',
  'Verified', 'Settled', 'Cancelled', 'Expired'];
const U64_MAX = (1n << 64n) - 1n;

type RpcAccount = { data: [string, string]; owner: string; executable: boolean };
type RpcResponse = { context: { slot: number }; value: RpcAccount | null };
export type LiveWorkOrder = {
  provenance: 'LIVE_RPC_READ_ONLY'; slot: number; status: WorkOrderStatus;
  workOrderPda: string; escrowPda: string | null; escrowBalanceBaseUnits: string | null;
  totalAmountBaseUnits: string; verifier: string; claimedAgent: string | null;
  beneficiary: string | null; paymentModel: 'Fixed' | 'Proportional';
  completionBps: number | null; expectedPayoutBaseUnits: string | null;
  expectedRefundBaseUnits: string | null;
  evidenceRequirements: string; executionDeadlineUnix: string;
  verificationDeadlineUnix: string; claimedAtUnix: string | null;
  executionEndedAtUnix: string | null; executionReceiptHashHex: string | null;
  evidenceManifestHashHex: string | null; verificationStatus: 'Accepted' | 'Rejected' | null;
  verificationAttestationHashHex: string | null;
};

function account(value: unknown, label: string): { slot: number; value: RpcAccount | null } {
  const body = value as Partial<RpcResponse> | null;
  if (!body || !Number.isSafeInteger(body.context?.slot) || body.context!.slot < 0 ||
    !('value' in body)) throw Error(`${label}_RPC_INCOMPLETE`);
  if (body.value === null) return { slot: body.context!.slot, value: null };
  const row = body.value;
  if (!row || typeof row.owner !== 'string' || typeof row.executable !== 'boolean' ||
    !Array.isArray(row.data) || row.data.length !== 2 ||
    typeof row.data[0] !== 'string' || row.data[1] !== 'base64')
    throw Error(`${label}_RPC_INCOMPLETE`);
  return { slot: body.context!.slot, value: row };
}

function decode(value: RpcAccount, size: number, label: string): Buffer {
  const bytes = Buffer.from(value.data[0], 'base64');
  if (bytes.length !== size || bytes.toString('base64') !== value.data[0])
    throw Error(`${label}_LAYOUT_MISMATCH`);
  return bytes;
}

function pub(bytes: Buffer, start: number): string {
  return new PublicKey(bytes.subarray(start, start + 32)).toBase58();
}

function payout(total: bigint, model: 'Fixed' | 'Proportional',
  verification: number, bps: number): bigint {
  if (bps > 10_000 || (verification === 1 && bps !== 0) || verification > 1)
    throw Error('VERIFICATION_TERMS_INVALID');
  if (verification === 1) return 0n;
  if (model === 'Fixed') return bps === 10_000 ? total : 0n;
  return (total * BigInt(bps)) / 10_000n;
}

/** Fetches finalized terms for display only; the result is never a signing authorization. */
export async function fetchLiveWorkOrder(order: VerifiedWorkOrder, rpc: Rpc,
  signal?: AbortSignal): Promise<LiveWorkOrder> {
  const genesis = await rpc('getGenesisHash', [], signal);
  if (genesis !== DEVNET_MANIFEST.genesis_hash) throw Error('GENESIS_MISMATCH');
  const expectedOrder = PublicKey.findProgramAddressSync([
    Buffer.from('work_order'), CONFIG.toBuffer(), new PublicKey(order.creator).toBuffer(),
    Buffer.from(order.work_order_id, 'hex'),
  ], PROGRAM)[0];
  if (order.work_order_id.length !== 64 ||
    expectedOrder.toBase58() !== order.work_order_account ||
    CONFIG.toBase58() !== order.protocol_config)
    throw Error('WORKORDER_PDA_MISMATCH');
  const result = account(await rpc('getAccountInfo', [order.work_order_account,
    { encoding: 'base64', commitment: 'finalized' }], signal), 'WORKORDER');
  if (!result.value || result.value.owner !== PROGRAM.toBase58() ||
    result.value.executable) throw Error('WORKORDER_OWNER_MISMATCH');
  const bytes = decode(result.value, 585, 'WORKORDER');
  const discriminator = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode('account:WorkOrderAccount'))).subarray(0, 8);
  if (!bytes.subarray(0, 8).equals(discriminator) || bytes[8] !== 1 ||
    pub(bytes, 9) !== CONFIG.toBase58() ||
    bytes.subarray(41, 73).toString('hex') !== order.work_order_id ||
    pub(bytes, 73) !== order.creator || pub(bytes, 154) !== MINT.toBase58())
    throw Error('WORKORDER_IDENTITY_MISMATCH');
  const status = STATUS[bytes[307]!];
  if (!status || status !== order.status ||
    (status === 'Open') !== order.is_open ||
    bytes.readBigUInt64LE(106) !== BigInt(order.required_capabilities))
    throw Error('WORKORDER_STATE_MISMATCH');
  const total = bytes.readBigUInt64LE(186);
  const model = bytes[194] === 0 ? 'Fixed' : bytes[194] === 1 ? 'Proportional' : null;
  if (!model || total === 0n || total > U64_MAX) throw Error('WORKORDER_TERMS_INVALID');
  const verifier = pub(bytes, 195);
  const escrow = pub(bytes, 227);
  const tokenProgram = pub(bytes, 259);
  const claimedAgent = pub(bytes, 308);
  const beneficiary = pub(bytes, 340);
  let escrowBalance: bigint | null = null;
  let escrowPda: string | null = null;
  if (status !== 'Draft') {
    escrowPda = PublicKey.findProgramAddressSync([
      Buffer.from('escrow'), expectedOrder.toBuffer(),
    ], PROGRAM)[0].toBase58();
    if (escrow !== escrowPda || tokenProgram !== TOKEN.toBase58())
      throw Error('ESCROW_IDENTITY_MISMATCH');
    const vault = account(await rpc('getAccountInfo', [escrowPda,
      { encoding: 'base64', commitment: 'finalized' }], signal), 'ESCROW');
    if (vault.slot < result.slot) throw Error('ESCROW_SLOT_BEFORE_WORKORDER');
    if (!vault.value) {
      if (status !== 'Settled') throw Error('ESCROW_MISSING');
    } else {
      if (vault.value.owner !== TOKEN.toBase58() || vault.value.executable)
        throw Error('ESCROW_OWNER_MISMATCH');
      const spl = decode(vault.value, 165, 'ESCROW');
      if (pub(spl, 0) !== MINT.toBase58() || pub(spl, 32) !== escrowPda ||
        spl[108] !== 1)
        throw Error('ESCROW_TOKEN_IDENTITY_MISMATCH');
      escrowBalance = spl.readBigUInt64LE(64);
      if (status !== 'Settled' && escrowBalance < total)
        throw Error('ESCROW_UNDERFUNDED');
      if (status === 'Settled' && escrowBalance !== 0n)
        throw Error('SETTLED_ESCROW_NONZERO');
    }
  } else if (escrow !== ZERO || tokenProgram !== ZERO) {
    throw Error('DRAFT_ESCROW_PRESENT');
  }
  if (status === 'Claimed' || status === 'Submitted' ||
      status === 'Verified' || status === 'Settled') {
    if (claimedAgent === ZERO || beneficiary === ZERO)
      throw Error('CLAIM_IDENTITY_MISSING');
  }
  let completionBps: number | null = null;
  let expectedPayout: bigint | null = null;
  let expectedRefund: bigint | null = null;
  if (status === 'Verified' || status === 'Settled') {
    if (bytes[532] !== 1 || bytes.subarray(500, 532).equals(Buffer.alloc(32)))
      throw Error('VERIFICATION_MISSING');
    completionBps = bytes.readUInt16LE(534);
    expectedPayout = payout(total, model, bytes[533]!, completionBps);
    expectedRefund = total - expectedPayout;
    if (escrowBalance !== null && status === 'Verified')
      expectedRefund += escrowBalance - total;
  }
  if (bytes[532] !== 0 && bytes[532] !== 1) throw Error('VERIFICATION_OPTION_INVALID');
  const completionOffset = bytes[532] === 1 ? 534 : 533;
  const claimedAt = bytes.readBigInt64LE(completionOffset + 18);
  const executionEndedAt = bytes.readBigInt64LE(492);
  const submitted = ['Submitted', 'Verified', 'Settled'].includes(status);
  if ((['Claimed', 'Submitted', 'Verified', 'Settled'].includes(status) && claimedAt <= 0n) ||
      (submitted && executionEndedAt < claimedAt))
    throw Error('WORKORDER_TIMELINE_INVALID');
  if (signal?.aborted) throw Error('REQUEST_ABORTED');
  return { provenance: 'LIVE_RPC_READ_ONLY', slot: result.slot, status,
    workOrderPda: order.work_order_account, escrowPda,
    escrowBalanceBaseUnits: escrowBalance?.toString() ?? null,
    totalAmountBaseUnits: total.toString(), verifier,
    claimedAgent: claimedAgent === ZERO ? null : claimedAgent,
    beneficiary: beneficiary === ZERO ? null : beneficiary,
    paymentModel: model, completionBps,
    expectedPayoutBaseUnits: expectedPayout?.toString() ?? null,
    expectedRefundBaseUnits: expectedRefund?.toString() ?? null,
    evidenceRequirements: bytes.readBigUInt64LE(114).toString(),
    executionDeadlineUnix: bytes.readBigInt64LE(291).toString(),
    verificationDeadlineUnix: bytes.readBigInt64LE(299).toString(),
    claimedAtUnix: claimedAt > 0n ? claimedAt.toString() : null,
    executionEndedAtUnix: submitted ? executionEndedAt.toString() : null,
    executionReceiptHashHex: submitted ? bytes.subarray(372, 404).toString('hex') : null,
    evidenceManifestHashHex: submitted ? bytes.subarray(404, 436).toString('hex') : null,
    verificationAttestationHashHex: bytes[532] === 1 ?
      bytes.subarray(500, 532).toString('hex') : null,
    verificationStatus: bytes[532] === 1 ? bytes[533] === 0 ? 'Accepted' :
      bytes[533] === 1 ? 'Rejected' : null : null };
}

/** Uses a live finalized account as its own index source for newly created orders. */
export async function fetchDirectWorkOrder(address: string, rpc: Rpc,
  signal?: AbortSignal): Promise<{ order: VerifiedWorkOrder; live: LiveWorkOrder }> {
  const key = new PublicKey(address);
  if (await rpc('getGenesisHash', [], signal) !== DEVNET_MANIFEST.genesis_hash)
    throw Error('GENESIS_MISMATCH');
  const first = account(await rpc('getAccountInfo', [key.toBase58(),
    { encoding: 'base64', commitment: 'finalized' }], signal), 'WORKORDER');
  if (!first.value || first.value.owner !== PROGRAM.toBase58() ||
      first.value.executable) throw Error('WORKORDER_OWNER_MISMATCH');
  const bytes = decode(first.value, 585, 'WORKORDER');
  const discriminator = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode('account:WorkOrderAccount'))).subarray(0, 8);
  if (!bytes.subarray(0, 8).equals(discriminator) || bytes[8] !== 1 ||
      pub(bytes, 9) !== CONFIG.toBase58() ||
      pub(bytes, 154) !== MINT.toBase58()) throw Error('WORKORDER_IDENTITY_MISMATCH');
  const creator = pub(bytes, 73);
  const workOrderId = bytes.subarray(41, 73).toString('hex');
  const derived = PublicKey.findProgramAddressSync([
    Buffer.from('work_order'), CONFIG.toBuffer(),
    new PublicKey(creator).toBuffer(), Buffer.from(workOrderId, 'hex'),
  ], PROGRAM)[0];
  const status = STATUS[bytes[307]!];
  const capabilities = bytes.readBigUInt64LE(106);
  const deadline = bytes.readBigInt64LE(291);
  if (!derived.equals(key) || !status || capabilities > 65_535n ||
      deadline <= 0n || deadline > BigInt(Number.MAX_SAFE_INTEGER))
    throw Error('WORKORDER_PDA_OR_TERMS_INVALID');
  const order: VerifiedWorkOrder = {
    work_order_account: address, work_order_id: workOrderId, creator,
    protocol_config: CONFIG.toBase58(), token_mint: MINT.toBase58(),
    token_program: TOKEN.toBase58(),
    required_capabilities: Number(capabilities),
    execution_deadline: Number(deadline), is_open: status === 'Open',
    status, provenance: 'ONCHAIN_VERIFIED',
  };
  const live = await fetchLiveWorkOrder(order, rpc, signal);
  if (live.slot < first.slot) throw Error('WORKORDER_STATE_MOVED_BACKWARD');
  return { order, live };
}
