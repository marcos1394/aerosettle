import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import type { Catalog, VerifiedWorkOrder } from '../catalog.ts';
import type { IdentitySnapshot } from '../wallet/standard.ts';
import type { LiveWorkOrder } from './liveOrder.ts';

export const WORKORDER_PHASES = ['CREATE', 'FUND', 'CLAIM', 'SUBMIT', 'VERIFY', 'SETTLE'] as const;
export type WorkOrderPhase = typeof WORKORDER_PHASES[number];
export type TransactionStage = 'DRAFT' | 'VALIDATING' | 'READY_TO_SIMULATE' |
  'SIMULATED' | 'AWAITING_HUMAN_APPROVAL' | 'AWAITING_WALLET_SIGNATURE' |
  'SUBMITTED' | 'CONFIRMED' | 'FINALIZED' | 'RECONCILED' | 'FAILED' |
  'EXPIRED' | 'INSUFFICIENT_DATA';
export type ReviewBlocker = 'WALLET_DISCONNECTED' | 'WALLET_NETWORK_UNVERIFIED' |
  'WRONG_NETWORK' | 'RPC_IDENTITY_UNVERIFIED' | 'SNAPSHOT_UNAVAILABLE' |
  'SNAPSHOT_EXPIRED' | 'ORDER_OUT_OF_SEQUENCE' | 'ROLE_NOT_AUTHORIZED' |
  'ROLE_NOT_PROVEN' | 'APPROVED_CONTEXT_MISMATCH' | 'LIVE_ACCOUNT_REQUIRED' | 'ECONOMIC_TERMS_REQUIRED' |
  'SIMULATION_REQUIRED';
export type WorkOrderReview = {
  phase: WorkOrderPhase;
  stage: 'INSUFFICIENT_DATA';
  network: 'solana:devnet';
  genesisHash: string;
  programId: string;
  idlSha256: string;
  tokenMint: string;
  tokenProgram: string;
  signer: string | null;
  requiredAuthority: 'CREATOR' | 'AGENT_SIGNER' | 'VERIFIER' | 'HUMAN_FEE_PAYER';
  workOrderPda: string | null;
  escrowAccount: null;
  amountBaseUnits: null;
  amountDisplayUnits: null;
  estimatedFeeLamports: null;
  expectedPayoutBaseUnits: null;
  expectedRefundBaseUnits: null;
  simulationResult: null;
  transactionDigest: null;
  mayRequestSignature: false;
  blockers: ReviewBlocker[];
};

const preStatus: Record<Exclude<WorkOrderPhase, 'CREATE'>, VerifiedWorkOrder['status']> = {
  FUND: 'Draft', CLAIM: 'Open', SUBMIT: 'Claimed',
  VERIFY: 'Submitted', SETTLE: 'Verified',
};
const authority: Record<WorkOrderPhase, WorkOrderReview['requiredAuthority']> = {
  CREATE: 'CREATOR', FUND: 'CREATOR', CLAIM: 'AGENT_SIGNER',
  SUBMIT: 'AGENT_SIGNER', VERIFY: 'VERIFIER', SETTLE: 'HUMAN_FEE_PAYER',
};

/** The public CON-59 snapshot is advisory and never authorizes a transaction. */
export function reviewWorkOrderPhase(input: {
  phase: WorkOrderPhase;
  order?: VerifiedWorkOrder;
  catalog?: Catalog;
  live?: LiveWorkOrder;
  wallet: Pick<IdentitySnapshot, 'status' | 'networkStatus' | 'address'>;
  rpcIdentityVerified: boolean;
  now?: number;
}): WorkOrderReview {
  const { phase, order, catalog, wallet } = input;
  const live = input.live?.workOrderPda === order?.work_order_account &&
    input.live?.status === order?.status ? input.live : undefined;
  const blockers: ReviewBlocker[] = [];
  const signer = wallet.status === 'CONNECTED' ? wallet.address : null;
  if (!signer) blockers.push('WALLET_DISCONNECTED');
  if (wallet.networkStatus === 'WRONG_NETWORK') blockers.push('WRONG_NETWORK');
  else blockers.push('WALLET_NETWORK_UNVERIFIED');
  if (!input.rpcIdentityVerified) blockers.push('RPC_IDENTITY_UNVERIFIED');
  if (!catalog) blockers.push('SNAPSHOT_UNAVAILABLE');
  else if (!Number.isFinite(Date.parse(catalog.expiresAt)) ||
    Date.parse(catalog.expiresAt) <= (input.now ?? Date.now()))
    blockers.push('SNAPSHOT_EXPIRED');
  if (catalog && (catalog.provenance.network !== DEVNET_MANIFEST.network ||
    catalog.provenance.genesis_hash !== DEVNET_MANIFEST.genesis_hash ||
    catalog.provenance.program_id !== DEVNET_MANIFEST.program_id ||
    catalog.provenance.idl_sha256 !== DEVNET_MANIFEST.idl_sha256 ||
    catalog.provenance.mint !== DEVNET_MANIFEST.token_mint ||
    catalog.provenance.token_program !== DEVNET_MANIFEST.token_program))
    blockers.push('APPROVED_CONTEXT_MISMATCH');
  if (phase !== 'CREATE') {
    if (!order || order.status !== preStatus[phase] ||
      !catalog?.workorders.some((listed) =>
        listed.work_order_account === order.work_order_account &&
        listed.work_order_id === order.work_order_id &&
        listed.status === order.status && listed.creator === order.creator))
      blockers.push('ORDER_OUT_OF_SEQUENCE');
    if (order && (order.token_mint !== DEVNET_MANIFEST.token_mint ||
      order.token_program !== DEVNET_MANIFEST.token_program ||
      order.is_open !== (order.status === 'Open')))
      blockers.push('APPROVED_CONTEXT_MISMATCH');
    if (signer && order && catalog) {
      if (phase === 'FUND' && signer !== order.creator) blockers.push('ROLE_NOT_AUTHORIZED');
      if (phase === 'CLAIM' && !catalog.agents.some((agent) =>
        agent.signing_authority === signer && agent.active && agent.status === 'Active' &&
        agent.protocol_config === order.protocol_config &&
        (agent.capabilities & order.required_capabilities) === order.required_capabilities))
        blockers.push('ROLE_NOT_AUTHORIZED');
      // The public index omits claimed_agent and verifier, so these roles
      // cannot be proven from a matching wallet address or a status label.
      if (phase === 'SUBMIT' && (!live?.claimedAgent ||
        !catalog.agents.some((agent) => agent.agent_account === live.claimedAgent &&
          agent.signing_authority === signer && agent.active && agent.status === 'Active')))
        blockers.push('ROLE_NOT_PROVEN');
      if (phase === 'VERIFY' && live?.verifier !== signer)
        blockers.push('ROLE_NOT_PROVEN');
    }
  }
  if (!live) blockers.push('LIVE_ACCOUNT_REQUIRED');
  blockers.push('ECONOMIC_TERMS_REQUIRED', 'SIMULATION_REQUIRED');
  return {
    phase, stage: 'INSUFFICIENT_DATA', network: 'solana:devnet',
    genesisHash: DEVNET_MANIFEST.genesis_hash, programId: DEVNET_MANIFEST.program_id,
    idlSha256: DEVNET_MANIFEST.idl_sha256, tokenMint: DEVNET_MANIFEST.token_mint,
    tokenProgram: DEVNET_MANIFEST.token_program, signer,
    requiredAuthority: authority[phase], workOrderPda: order?.work_order_account ?? null,
    escrowAccount: null, amountBaseUnits: null, amountDisplayUnits: null,
    estimatedFeeLamports: null, expectedPayoutBaseUnits: null,
    expectedRefundBaseUnits: null, simulationResult: null, transactionDigest: null,
    mayRequestSignature: false, blockers,
  };
}
