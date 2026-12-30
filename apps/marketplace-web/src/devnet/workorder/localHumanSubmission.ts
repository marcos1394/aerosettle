import { Buffer } from 'buffer';
import { PublicKey, Transaction } from '@solana/web3.js';
// @ts-expect-error bs58 v4 has no declarations in this workspace.
import bs58 from 'bs58';
import { verifyWalletSignedWorkOrder,
  type AgentRegistrationPlan, type WorkOrderInstructionPlan,
  type WorkOrderSimulation } from '@aerosettle/transaction-sdk';
import { DEVNET_CHAIN, type WalletIdentitySession } from '../wallet/standard.ts';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import type { Rpc } from '../../config/verify.ts';

type Plan = AgentRegistrationPlan | WorkOrderInstructionPlan;
type SignFeature = { version: string; signTransaction(input: {
  transaction: Uint8Array; account: object; chain: string;
}): Promise<readonly { signedTransaction: Uint8Array }[]> };
export type SubmittedAttempt = { phase: Plan['review']['phase'];
  messageSha256: string; approvalSha256: string; signature: string;
  genesisHash: string; programId: string; lastValidBlockHeight: number;
  stage: 'BROADCAST_UNKNOWN' | 'SUBMITTED' | 'CONFIRMED' | 'FINALIZED'; slot: number | null };
export type AttemptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const KEY = 'con56:devnet:pending-signature';
const inFlight = new Set<string>();

function statusOf(value: unknown): { confirmationStatus?: string; err?: unknown; slot?: number } | null {
  if (!value || typeof value !== 'object' ||
      !Array.isArray((value as { value?: unknown }).value))
    throw Error('SIGNATURE_STATUS_RPC_INCOMPLETE');
  const rows = (value as { value: unknown[] }).value;
  if (rows.length !== 1) throw Error('SIGNATURE_STATUS_RPC_INCOMPLETE');
  if (rows[0] === null) return null;
  if (!rows[0] || typeof rows[0] !== 'object')
    throw Error('SIGNATURE_STATUS_RPC_INCOMPLETE');
  return rows[0] as { confirmationStatus?: string; err?: unknown; slot?: number };
}

/** A status journal only: no signed transaction bytes or wallet permission are persisted. */
export function pendingAttempt(storage: AttemptStorage): SubmittedAttempt | null {
  const encoded = storage.getItem(KEY);
  if (!encoded) return null;
  try {
    const value = JSON.parse(encoded) as SubmittedAttempt;
    if (!['REGISTER_AGENT', 'CREATE', 'FUND', 'CLAIM', 'SUBMIT', 'VERIFY', 'SETTLE']
      .includes(value.phase) || !/^[a-f0-9]{64}$/.test(value.messageSha256) ||
      !/^[a-f0-9]{64}$/.test(value.approvalSha256) ||
      typeof value.signature !== 'string' || value.signature.length > 88 ||
      bs58.decode(value.signature).length !== 64 ||
      value.genesisHash !== DEVNET_MANIFEST.genesis_hash ||
      value.programId !== DEVNET_MANIFEST.program_id ||
      !Number.isSafeInteger(value.lastValidBlockHeight) ||
      value.lastValidBlockHeight <= 0 ||
      !['BROADCAST_UNKNOWN', 'SUBMITTED', 'CONFIRMED', 'FINALIZED'].includes(value.stage))
      throw Error('CORRUPT_ATTEMPT');
    return value;
  } catch { throw Error('CORRUPT_ATTEMPT_REQUIRES_REVIEW'); }
}

/** Read-only recovery after refresh or RPC failure. Never broadcasts a saved attempt. */
export async function recoverSubmittedAttempt(storage: AttemptStorage,
  rpc: Rpc): Promise<SubmittedAttempt | null> {
  const attempt = pendingAttempt(storage);
  if (!attempt) return null;
  if (await rpc('getGenesisHash', []) !== attempt.genesisHash)
    throw Error('RECOVERY_RPC_GENESIS_MISMATCH');
  const status = statusOf(await rpc('getSignatureStatuses', [[attempt.signature],
    { searchTransactionHistory: true }]));
  if (!status) {
    // Local storage alone cannot establish acceptance, finality or absence.
    const height = await rpc('getBlockHeight', [{ commitment: 'finalized' }]);
    if (Number.isSafeInteger(height) && Number(height) > attempt.lastValidBlockHeight)
      throw Error('EXPIRED_WITHOUT_STATUS_REVIEW_ACCOUNT_BEFORE_RETRY');
    return { ...attempt, stage: 'BROADCAST_UNKNOWN', slot: null };
  }
  if (status.err !== null) throw Error('SUBMITTED_TRANSACTION_FAILED');
  if (!Number.isSafeInteger(status.slot) || Number(status.slot) <= 0)
    throw Error('SIGNATURE_STATUS_RPC_INCOMPLETE');
  const stage: SubmittedAttempt['stage'] = status.confirmationStatus === 'finalized' ? 'FINALIZED' :
    status.confirmationStatus === 'confirmed' ? 'CONFIRMED' : 'SUBMITTED';
  if (stage === 'FINALIZED') {
    const result = await rpc('getTransaction', [attempt.signature,
      { encoding: 'base64', commitment: 'finalized', maxSupportedTransactionVersion: 0 }]) as {
      slot?: number; meta?: { err?: unknown }; transaction?: [string, string] } | null;
    if (!result || result.slot !== status.slot || result.meta?.err !== null ||
        !Array.isArray(result.transaction) || result.transaction[1] !== 'base64')
      throw Error('FINALIZED_TRANSACTION_EVIDENCE_INCOMPLETE');
    const transaction = Transaction.from(Buffer.from(result.transaction[0], 'base64'));
    const digest = Buffer.from(await crypto.subtle.digest('SHA-256',
      transaction.serializeMessage())).toString('hex');
    if (digest !== attempt.messageSha256 ||
        transaction.instructions.length !== 1 ||
        transaction.instructions[0]?.programId.toBase58() !== attempt.programId ||
        !transaction.verifySignatures(true) ||
        !transaction.signature ||
        bs58.encode(transaction.signature) !== attempt.signature)
      throw Error('FINALIZED_TRANSACTION_MESSAGE_MISMATCH');
  }
  const recovered = { ...attempt, stage, slot: Number(status.slot) };
  storage.setItem(KEY, JSON.stringify(recovered));
  return recovered;
}

export function clearFinalizedAttempt(storage: AttemptStorage): void {
  if (pendingAttempt(storage)?.stage !== 'FINALIZED')
    throw Error('ONLY_FINALIZED_ATTEMPT_MAY_BE_CLEARED');
  storage.removeItem(KEY);
}

function assertUnexpired(height: unknown, lastValidBlockHeight: number): void {
  if (!Number.isSafeInteger(height) || Number(height) < 0 ||
      Number(height) > lastValidBlockHeight) throw Error('REVIEWED_BLOCKHASH_EXPIRED');
}

/** Local full-marketplace human-signing path. Import only behind Vite DEV. */
export async function submitHumanApprovedMessage(input: {
  session: WalletIdentitySession; plan: Plan; simulation: WorkOrderSimulation;
  rpc: Rpc; storage: AttemptStorage; approvedIntentId: string;
  requiredIntentId: string; maxPayerDebitLamports: number;
  recheckLiveState: () => Promise<void>;
  onStage?: (stage: SubmittedAttempt['stage'] | 'AWAITING_WALLET_SIGNATURE') => void;
}): Promise<SubmittedAttempt> {
  if (!input.requiredIntentId || input.approvedIntentId !== input.requiredIntentId)
    throw Error('EXACT_INTENT_NOT_APPROVED');
  if (inFlight.has(input.plan.approvalSha256)) throw Error('DUPLICATE_SUBMISSION_IN_FLIGHT');
  inFlight.add(input.plan.approvalSha256);
  try {
  if (pendingAttempt(input.storage)) throw Error('PENDING_SIGNATURE_REQUIRES_RECOVERY');
  const connected = input.session.connectedWalletAccount();
  if (!connected || connected.address !== input.plan.review.feePayer ||
      !connected.account.chains.includes(DEVNET_CHAIN)) throw Error('WALLET_IDENTITY_CHANGED');
  if (input.simulation.stage !== 'SIMULATED' ||
      input.simulation.messageSha256 !== input.plan.messageSha256 ||
      input.simulation.approvalSha256 !== input.plan.approvalSha256 ||
      !Number.isSafeInteger(input.maxPayerDebitLamports) ||
      input.maxPayerDebitLamports < 0 ||
      !Number.isSafeInteger(input.simulation.maxPayerDebitLamports) ||
      input.simulation.maxPayerDebitLamports < 0 ||
      input.simulation.maxPayerDebitLamports > input.maxPayerDebitLamports)
    throw Error('EXACT_SIMULATION_MISMATCH');
  const feature = connected.wallet.features['solana:signTransaction'] as SignFeature | undefined;
  if (feature?.version !== '1.0.0' || typeof feature.signTransaction !== 'function')
    throw Error('WALLET_EXACT_SIGNING_UNSUPPORTED');
  if (await input.rpc('getGenesisHash', []) !== input.plan.review.genesisHash)
    throw Error('SIGNING_RPC_GENESIS_CHANGED');
  assertUnexpired(await input.rpc('getBlockHeight', [{ commitment: 'confirmed' }]),
    input.simulation.lastValidBlockHeight);
  if ((await input.rpc('isBlockhashValid', [input.plan.review.blockhash,
    { commitment: 'confirmed' }]) as { value?: boolean })?.value !== true)
    throw Error('REVIEWED_BLOCKHASH_EXPIRED');
  await input.recheckLiveState();
  if (!input.session.sameConnectedWallet(connected.wallet, connected.address,
    connected.generation)) throw Error('WALLET_CHANGED_BEFORE_SIGNATURE');
  input.onStage?.('AWAITING_WALLET_SIGNATURE');
  const responses = await feature.signTransaction({
    transaction: Uint8Array.from(Buffer.from(input.plan.unsignedBase64, 'base64')),
    account: connected.account, chain: DEVNET_CHAIN,
  });
  if (!input.session.sameConnectedWallet(connected.wallet, connected.address,
    connected.generation)) throw Error('WALLET_CHANGED_DURING_SIGNATURE');
  if (!Array.isArray(responses) || responses.length !== 1 ||
      !(responses[0]?.signedTransaction instanceof Uint8Array))
    throw Error('WALLET_SIGNATURE_RESPONSE_INVALID');
  const signed = responses[0].signedTransaction;
  await verifyWalletSignedWorkOrder(input.plan, input.simulation,
    signed, new PublicKey(connected.address));
  if (await input.rpc('getGenesisHash', []) !== input.plan.review.genesisHash)
    throw Error('SUBMISSION_RPC_GENESIS_CHANGED');
  assertUnexpired(await input.rpc('getBlockHeight', [{ commitment: 'confirmed' }]),
    input.simulation.lastValidBlockHeight);
  await input.recheckLiveState();
  if (!input.session.sameConnectedWallet(connected.wallet, connected.address,
    connected.generation)) throw Error('WALLET_CHANGED_BEFORE_SUBMISSION');
  const signatureBytes = Transaction.from(Buffer.from(signed)).signature;
  if (!signatureBytes || signatureBytes.every((byte) => byte === 0))
    throw Error('SIGNED_SIGNATURE_MISSING');
  const signature = bs58.encode(signatureBytes) as string;
  const attempt: SubmittedAttempt = { phase: input.plan.review.phase,
    messageSha256: input.plan.messageSha256,
    approvalSha256: input.plan.approvalSha256,
    genesisHash: input.plan.review.genesisHash,
    programId: input.plan.review.programId,
    lastValidBlockHeight: input.simulation.lastValidBlockHeight,
    signature, stage: 'BROADCAST_UNKNOWN', slot: null };
  // Record before the one allowed broadcast. An ambiguous 429 must be recovered
  // by signature lookup, never by automatically resending signed bytes.
  if (pendingAttempt(input.storage)) throw Error('PENDING_SIGNATURE_REQUIRES_RECOVERY');
  input.storage.setItem(KEY, JSON.stringify(attempt));
  try {
    const returned = await input.rpc('sendTransaction', [Buffer.from(signed).toString('base64'),
      { encoding: 'base64', skipPreflight: false,
        preflightCommitment: 'confirmed', maxRetries: 0 }]);
    if (returned !== signature) throw Error('RPC_RETURNED_DIFFERENT_SIGNATURE');
  } catch { throw Error('BROADCAST_OUTCOME_UNKNOWN_RECOVER_BY_SIGNATURE'); }
  attempt.stage = 'SUBMITTED';
  input.storage.setItem(KEY, JSON.stringify(attempt));
  input.onStage?.('SUBMITTED');
  return attempt;
  } finally { inFlight.delete(input.plan.approvalSha256); }
}
