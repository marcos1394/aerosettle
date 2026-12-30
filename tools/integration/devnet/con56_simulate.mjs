/** CON-56 read-only simulation probe. This file has no signing or send path. */
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { buildApprovedWorkOrderInstruction, simulateApprovedWorkOrderInstruction,
  DEVNET_GENESIS, DEVNET_TEST_MINT, PROGRAM_ID, SPL_TOKEN_PROGRAM_ID,
} from '../../../packages/transaction-sdk/dist/index.js';

const fromSdk = createRequire(new URL('../../../packages/transaction-sdk/package.json', import.meta.url));
const { Connection, PublicKey } = fromSdk('@solana/web3.js');
const endpoint = 'https://api.devnet.solana.com';
const connection = new Connection(endpoint, 'confirmed');
const creator = new PublicKey('E9oJS2xuREA3QPsc1GM1Q2vtPQ5nFWTM9tFep1WtjeU1');
const verifier = new PublicKey('8gqVrDQPa4F3dtVSMX1ofdKR93THAFpu6F7eNBvzFkMP');
const idlText = readFileSync(new URL('../../../evidence/con35/artifacts/aerosettle-idl.json', import.meta.url), 'utf8');
const requireCondition = (condition, message) => { if (!condition) throw Error(message); };
const sha = value => createHash('sha256').update(value).digest();

const genesisHash = await connection.getGenesisHash();
requireCondition(genesisHash === DEVNET_GENESIS, 'Approved Devnet genesis mismatch');
const program = await connection.getAccountInfo(PROGRAM_ID, 'finalized');
requireCondition(program?.executable, 'Approved Devnet program unavailable');
const mint = await connection.getParsedAccountInfo(DEVNET_TEST_MINT, 'finalized');
requireCondition(mint.value?.owner.equals(SPL_TOKEN_PROGRAM_ID) &&
  mint.value.data.parsed?.info?.decimals === 6 &&
  mint.value.data.parsed?.info?.mintAuthority ===
    '4om6LcFXaZ2Wtbn3P2ZvvyqssXFQs1xjNmE2Fnj7mRHa',
  'Approved Devnet test mint mismatch');
const orderId = sha(Buffer.concat([Buffer.from('CON56:SIMULATION_ONLY:'), randomBytes(32)]));
const now = BigInt(Math.floor(Date.now() / 1000));
const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
const input = { network: 'devnet', genesisHash, idlText, phase: 'CREATE',
  observedStatus: null, creator, workOrderId: orderId,
  tokenMint: DEVNET_TEST_MINT, feePayer: creator,
  recentBlockhash: blockhash, lastValidBlockHeight, verifier,
  args: { args: { work_order_id: orderId, work_type: 'Inspection',
    required_capabilities: 33n, evidence_requirements: 71n,
    manifest_hash: sha(Buffer.concat([Buffer.from('CON56:SIMULATION_ONLY:MANIFEST:'), orderId])),
    settlement: { token_mint: DEVNET_TEST_MINT, total_amount: 1_000_000n,
      payment_model: 'Fixed', verifier },
    execution_deadline: now + 3600n, verification_deadline: now + 7200n } } };
const plan = await buildApprovedWorkOrderInstruction(input);
requireCondition((await connection.getAccountInfo(new PublicKey(plan.review.workOrder),
  'finalized')) === null, 'Simulation WorkOrder already exists');
const rpc = async (method, params) => {
  const response = await fetch(endpoint, { method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  if (!response.ok) throw Error(`Devnet RPC HTTP ${response.status}`);
  const body = await response.json();
  if (body.error) throw Error(`Devnet RPC ${method}: ${body.error.message}`);
  return body.result;
};
const quote = await simulateApprovedWorkOrderInstruction(plan, rpc,
  { maxFeeLamports: 20_000, maxRentLamports: 10_000_000 });
requireCondition((await connection.getAccountInfo(new PublicKey(plan.review.workOrder),
  'finalized')) === null, 'Simulation unexpectedly created an account');
console.log(JSON.stringify({ schema_version: 1, issue: 'CON-56',
  observed_at_utc: new Date().toISOString(), environment: 'solana:devnet',
  endpoint, provenance: 'LIVE_RPC_SIMULATION_ONLY',
  genesis_hash: genesisHash, program_id: PROGRAM_ID.toBase58(),
  test_mint: DEVNET_TEST_MINT.toBase58(), idl_sha256: plan.review.idlSha256,
  phase: plan.review.phase, work_order_id_hex: orderId.toString('hex'),
  work_order_pda: plan.review.workOrder, escrow_pda: plan.review.escrow,
  creator: creator.toBase58(), verifier: verifier.toBase58(),
  amount_base_units: '1000000', payment_model: 'Fixed',
  message_sha256: plan.messageSha256, approval_sha256: plan.approvalSha256,
  blockhash, last_valid_block_height: lastValidBlockHeight,
  fee_lamports: quote.feeLamports, rent_lamports: quote.rentLamports,
  max_payer_debit_lamports: quote.maxPayerDebitLamports,
  simulation_slot: quote.simulationSlot,
  units_consumed: quote.unitsConsumed, simulation_result: quote.stage,
  human_approval: false, transaction_signed: false, transaction_sent: false,
  post_simulation_work_order_absent: true,
  transaction_finalized: false, economic_reconciliation: false }, null, 2));
