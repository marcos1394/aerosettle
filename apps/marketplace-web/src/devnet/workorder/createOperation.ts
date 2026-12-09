import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import { buildApprovedWorkOrderInstruction,
  simulateApprovedWorkOrderInstruction,
  type WorkOrderInstructionPlan, type WorkOrderSimulation } from '@aerosettle/transaction-sdk';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import { verifyDevnetManifest } from '../../config/verify-devnet-manifest.ts';
import { createRpc, verifyEnvironmentCore, type Rpc } from '../../config/verify.ts';

const PROGRAM = new PublicKey(DEVNET_MANIFEST.program_id);
const MINT = new PublicKey(DEVNET_MANIFEST.token_mint);
const CONFIG = PublicKey.findProgramAddressSync([Buffer.from('protocol_config')], PROGRAM)[0];
const CLOCK = 'SysvarC1ock11111111111111111111111111111111';
const U64_MAX = (1n << 64n) - 1n;

export type CreateOperationInput = {
  creator: string; verifier: string; workOrderIdHex: string;
  workManifest: string; amountBaseUnits: string;
  requiredCapabilities: string; evidenceRequirements: string;
  executionDeadlineUnix: string; verificationDeadlineUnix: string;
};
export type PreparedCreateOperation = {
  plan: WorkOrderInstructionPlan; simulation: WorkOrderSimulation;
  manifestSha256: string; amountBaseUnits: string; verifier: string;
  chainTimeUnix: number; protocolConfigSlot: number;
};

function exactU64(value: string, label: string): bigint {
  if (!/^[1-9][0-9]*$/.test(value)) throw Error(`${label}_INVALID`);
  const number = BigInt(value);
  if (number > U64_MAX) throw Error(`${label}_OVERFLOW`);
  return number;
}
function exactI64(value: string, label: string): bigint {
  if (!/^[1-9][0-9]*$/.test(value)) throw Error(`${label}_INVALID`);
  const number = BigInt(value);
  if (number > (1n << 63n) - 1n) throw Error(`${label}_OVERFLOW`);
  return number;
}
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

/** Builds and simulates CREATE from the actual Devnet marketplace. No signature or submission. */
export async function prepareCreateOperation(input: CreateOperationInput,
  rpc: Rpc = createRpc(DEVNET_MANIFEST.rpc_endpoint),
  readIdl: () => Promise<string> = async () => {
    const response = await fetch('/idl/devnet-idl.json', { cache: 'no-store' });
    if (!response.ok) throw Error('APPROVED_IDL_UNAVAILABLE');
    return response.text();
  }): Promise<PreparedCreateOperation> {
  const idlText = await readIdl();
  const identity = await verifyEnvironmentCore(DEVNET_MANIFEST, idlText,
    rpc, undefined, undefined, verifyDevnetManifest);
  if (identity.status !== 'DEGRADED_READ_ONLY' ||
      identity.provenance !== 'LIVE_DEVNET_READ_ONLY' ||
      identity.genesis !== DEVNET_MANIFEST.genesis_hash)
    throw Error(`APPROVED_DEVNET_UNVERIFIED:${identity.reason}`);
  const config = account(await rpc('getAccountInfo', [CONFIG.toBase58(),
    { encoding: 'base64', commitment: 'finalized' }]), 'PROTOCOL_CONFIG');
  if (config.owner !== PROGRAM.toBase58() || config.executable ||
      config.data.length !== 155 || config.data[146] !== 0 ||
      !config.data.subarray(41, 73).equals(new PublicKey(DEVNET_MANIFEST.genesis_hash).toBuffer()))
    throw Error('PROTOCOL_CONFIG_IDENTITY_OR_PAUSE_MISMATCH');
  const clock = account(await rpc('getAccountInfo', [CLOCK,
    { encoding: 'base64', commitment: 'finalized' }]), 'CLOCK');
  if (clock.data.length < 40) throw Error('CLOCK_DATA_INCOMPLETE');
  const chainTime = Number(clock.data.readBigInt64LE(32));
  if (!Number.isSafeInteger(chainTime) || chainTime <= 0) throw Error('CLOCK_TIME_INVALID');
  const execution = exactI64(input.executionDeadlineUnix, 'EXECUTION_DEADLINE');
  const verification = exactI64(input.verificationDeadlineUnix, 'VERIFICATION_DEADLINE');
  if (execution <= BigInt(chainTime) || execution >= verification ||
      verification - BigInt(chainTime) > 30n * 86_400n)
    throw Error('WORKORDER_DEADLINES_OUT_OF_BOUNDS');
  const creator = new PublicKey(input.creator);
  const verifier = new PublicKey(input.verifier);
  if (!/^[a-f0-9]{64}$/.test(input.workOrderIdHex) ||
      !input.workManifest.trim() || input.workManifest.length > 2_000)
    throw Error('WORKORDER_ID_OR_MANIFEST_INVALID');
  const amount = exactU64(input.amountBaseUnits, 'AMOUNT');
  // Explicitly bounded test operation; no Mainnet or production asset.
  if (amount > 10_000_000n) throw Error('TEST_AMOUNT_CAP_EXCEEDED');
  const capabilities = exactU64(input.requiredCapabilities, 'CAPABILITIES');
  const evidence = exactU64(input.evidenceRequirements, 'EVIDENCE');
  const manifest = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(input.workManifest.trim())));
  const block = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]) as {
    context?: { slot?: number }; value?: { blockhash?: string; lastValidBlockHeight?: number } };
  if (!Number.isSafeInteger(block?.context?.slot) ||
      typeof block?.value?.blockhash !== 'string' ||
      !Number.isSafeInteger(block?.value?.lastValidBlockHeight))
    throw Error('BLOCKHASH_RPC_INCOMPLETE');
  const plan = await buildApprovedWorkOrderInstruction({
    network: 'devnet', genesisHash: DEVNET_MANIFEST.genesis_hash, idlText,
    phase: 'CREATE', observedStatus: null, creator,
    verifier, workOrderId: Buffer.from(input.workOrderIdHex, 'hex'),
    tokenMint: MINT, feePayer: creator,
    recentBlockhash: block.value.blockhash,
    lastValidBlockHeight: block.value.lastValidBlockHeight!,
    args: { args: {
      work_order_id: Buffer.from(input.workOrderIdHex, 'hex'),
      work_type: 'Inspection', required_capabilities: capabilities,
      evidence_requirements: evidence, manifest_hash: manifest,
      settlement: { token_mint: MINT, total_amount: amount,
        payment_model: 'Fixed', verifier },
      execution_deadline: execution, verification_deadline: verification,
    } },
  });
  const existing = await rpc('getAccountInfo', [plan.review.workOrder,
    { encoding: 'base64', commitment: 'finalized' }]) as { value?: unknown };
  if (!existing || !('value' in existing) || existing.value !== null)
    throw Error('WORKORDER_ALREADY_EXISTS_OR_RPC_INCOMPLETE');
  const simulation = await simulateApprovedWorkOrderInstruction(plan, rpc,
    { maxFeeLamports: 20_000, maxRentLamports: 5_000_000 });
  return { plan, simulation, manifestSha256: manifest.toString('hex'),
    amountBaseUnits: amount.toString(), verifier: verifier.toBase58(),
    chainTimeUnix: chainTime, protocolConfigSlot: config.slot };
}
