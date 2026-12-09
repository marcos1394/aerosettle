import {
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import { Buffer } from 'buffer';

export const PROGRAM_ID = new PublicKey(
  'CeA1P1NSuPLUH31KsT4j3pZeBsknQZ3NSC6GUAqcsCLy'
);

export const LOCALNET_GENESIS =
  'HP9XKTusRPGC78EFDpR9xdEq6simL2vqyDdrMvn6Vacg';

export const DEVNET_GENESIS =
  'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
export const DEVNET_TEST_MINT = new PublicKey(
  'HpfaV9oRuTN1b3ktDKvJoWqUWFZ1o9VFmhejxxqQ1vyh'
);
export const SPL_TOKEN_PROGRAM_ID = new PublicKey(
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
);
const APPROVED_IDL_SHA256 = {
  localnet: '73d2f8b0e5184229deae81d08ba5742765f4bc2ba21f325d0da223f765fa5c98',
  devnet: 'a6e436aa1c6468b4f518b742e40a2664e38dcdf7bc1419e53e1624444888e15d',
} as const;

const U64_MAX = (1n << 64n) - 1n;
const I64_MAX = (1n << 63n) - 1n;

type AccountMetaDefinition = {
  name: string;
  signer?: boolean;
  isSigner?: boolean;
  writable?: boolean;
  isMut?: boolean;
  address?: string;
};

type IdlField = {
  name: string;
  type: unknown;
};

type IdlDefinition = {
  name: string;
  type: {
    kind: string;
    fields?: IdlField[];
    variants?: Array<{
      name: string;
      fields?: unknown[];
    }>;
  };
};

type IdlInstruction = {
  name: string;
  discriminator: number[];
  accounts: AccountMetaDefinition[];
  args: IdlField[];
};

export type TransactionIdl = {
  address: string;
  instructions: IdlInstruction[];
  types: IdlDefinition[];
};

export interface CreateInspectionInput {
  idl: TransactionIdl;
  genesisHash: string;
  creator: PublicKey;
  tokenMint: PublicKey;
  verifier: PublicKey;
  workOrderId: Uint8Array;
  manifestHash: Uint8Array;
  requiredCapabilities: bigint;
  evidenceRequirements: bigint;
  totalAmount: bigint;
  chainNow: bigint;
  executionDeadline: bigint;
  verificationDeadline: bigint;
  recentBlockhash: string;
}

export interface CreateInspectionReview {
  network: 'localnet';
  programId: string;
  creator: string;
  protocolConfig: string;
  workOrder: string;
  workOrderIdHex: string;
  manifestHashHex: string;
  tokenMint: string;
  verifier: string;
  workType: 'Inspection';
  paymentModel: 'Fixed';
  requiredCapabilities: string;
  evidenceRequirements: string;
  totalAmountBaseUnits: string;
  executionDeadline: string;
  verificationDeadline: string;
  blockhash: string;
}

export interface CreateInspectionPlan {
  transaction: Transaction;
  unsignedBase64: string;
  review: CreateInspectionReview;
}

export interface ExternalWallet {
  publicKey: PublicKey;
  signTransaction(transaction: Transaction): Promise<Transaction>;
}

const normalize = (name: string): string =>
  name.split('::').at(-1)!
    .replace(/[^a-zA-Z0-9]/g, '')
    .toLowerCase();

function unique<T extends { name: string }>(
  items: T[],
  name: string
): T {
  if (!Array.isArray(items)) {
    throw new Error(`Missing IDL collection: ${name}`);
  }

  const matches = items.filter(
    item => normalize(item.name) === normalize(name)
  );

  if (matches.length !== 1) {
    throw new Error(`Invalid or ambiguous IDL entry: ${name}`);
  }

  return matches[0]!;
}

function checkFields(
  fields: IdlField[],
  expected: string[]
): void {
  const actual = fields.map(
    field => normalize(field.name)
  );

  if (
    actual.length !== expected.length ||
    new Set(actual).size !== expected.length ||
    expected.some(
      name => !actual.includes(normalize(name))
    )
  ) {
    throw new Error(
      `Unexpected IDL fields: ${actual.join(',')}`
    );
  }
}

function bytes32(value: Uint8Array, label: string): Buffer {
  if (!(value instanceof Uint8Array) || value.length !== 32) {
    throw new Error(`${label} must be 32 bytes`);
  }

  const result = Buffer.from(value);

  if (result.every(byte => byte === 0)) {
    throw new Error(`${label} cannot be zero`);
  }

  return result;
}

function u64(value: bigint): Buffer {
  if (typeof value !== 'bigint' ||
      value < 0n || value > U64_MAX) {
    throw new RangeError('Invalid u64');
  }

  const result = Buffer.alloc(8);
  result.writeBigUInt64LE(value);
  return result;
}

function i64(value: bigint): Buffer {
  if (
    typeof value !== 'bigint' ||
    value < -I64_MAX - 1n ||
    value > I64_MAX
  ) {
    throw new RangeError('Invalid i64');
  }

  const result = Buffer.alloc(8);
  result.writeBigInt64LE(value);
  return result;
}

function discriminator(entry: IdlInstruction): Buffer {
  const values = entry.discriminator;

  if (
    !Array.isArray(values) ||
    values.length !== 8 ||
    values.some(
      byte =>
        !Number.isInteger(byte) ||
        byte < 0 ||
        byte > 255
    )
  ) {
    throw new Error('Invalid Anchor instruction discriminator');
  }

  return Buffer.from(values);
}

function encodeValue(
  idl: TransactionIdl,
  type: unknown,
  value: unknown
): Buffer {
  if (type === 'u64') return u64(value as bigint);
  if (type === 'i64') return i64(value as bigint);
  if (type === 'u16') {
    if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > 65535)
      throw new RangeError('Invalid u16');
    const result = Buffer.alloc(2);
    result.writeUInt16LE(Number(value));
    return result;
  }

  if (type === 'pubkey' || type === 'publicKey') {
    const key = canonicalPublicKey(value);
    if (!key) throw new Error('Expected PublicKey');
    return key.toBuffer();
  }

  if (!type || typeof type !== 'object') {
    throw new Error('Unsupported Borsh type');
  }

  const definition = type as {
    array?: unknown[];
    defined?: string | { name: string };
  };

  if (definition.array !== undefined) {
    if (
      !Array.isArray(definition.array) ||
      definition.array[0] !== 'u8' ||
      definition.array[1] !== 32
    ) {
      throw new Error('Unsupported Borsh array');
    }

    return bytes32(value as Uint8Array, 'IDL bytes32');
  }

  const typeName =
    typeof definition.defined === 'string'
      ? definition.defined
      : definition.defined?.name;

  if (!typeName) {
    throw new Error('Unsupported defined type');
  }

  const schema = unique(idl.types, typeName).type;

  if (schema.kind === 'enum') {
    if (
      !Array.isArray(schema.variants) ||
      schema.variants.length > 255 ||
      schema.variants.some(v => (v.fields?.length ?? 0) > 0)
    ) {
      throw new Error(`Unsupported enum: ${typeName}`);
    }

    const index = schema.variants.findIndex(
      variant =>
        normalize(variant.name) === normalize(String(value))
    );

    if (index < 0) {
      throw new Error(`Unknown enum variant: ${String(value)}`);
    }

    return Buffer.from([index]);
  }

  if (schema.kind === 'struct') {
    if (
      !Array.isArray(schema.fields) ||
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value)
    ) {
      throw new Error(`Invalid struct: ${typeName}`);
    }

    const values = value as Record<string, unknown>;

    checkFields(
      schema.fields,
      Object.keys(values)
    );

    return Buffer.concat(
      schema.fields.map(field => {
        const name = Object.keys(values).find(
          key => normalize(key) === normalize(field.name)
        );

        if (!name) {
          throw new Error(`Missing field: ${field.name}`);
        }

        return encodeValue(
          idl,
          field.type,
          values[name]
        );
      })
    );
  }

  throw new Error(`Unsupported IDL type: ${typeName}`);
}

export function buildUnsignedInspection(
  input: CreateInspectionInput
): CreateInspectionPlan {
  if (input.idl.address !== PROGRAM_ID.toBase58()) {
    throw new Error('Wrong program ID');
  }

  if (input.genesisHash !== LOCALNET_GENESIS) {
    throw new Error('Wrong Localnet genesis');
  }

  if (
    input.creator.equals(SystemProgram.programId) ||
    input.tokenMint.equals(SystemProgram.programId) ||
    input.verifier.equals(SystemProgram.programId)
  ) {
    throw new Error('Invalid default public key');
  }

  const orderId = bytes32(
    input.workOrderId, 'workOrderId'
  );

  const manifest = bytes32(
    input.manifestHash, 'manifestHash'
  );

  for (const value of [
    input.requiredCapabilities,
    input.evidenceRequirements,
    input.totalAmount,
  ]) {
    if (typeof value !== 'bigint' || value <= 0n || value > U64_MAX) {
      throw new RangeError('Invalid economic or capability value');
    }
  }

  for (const value of [
    input.chainNow,
    input.executionDeadline,
    input.verificationDeadline,
  ]) {
    i64(value);
  }

  if (
    input.executionDeadline <= input.chainNow ||
    input.verificationDeadline <= input.executionDeadline
  ) {
    throw new RangeError('Invalid WorkOrder deadlines');
  }

  // Confirm blockhash has the Solana blockhash shape.
  new PublicKey(input.recentBlockhash);

  const create = unique(
    input.idl.instructions,
    'create_work_order'
  );

  checkFields(create.args, ['args']);

  const argType = create.args[0]!.type as {
    defined?: string | { name: string };
  };

  const argName =
    typeof argType?.defined === 'string'
      ? argType.defined
      : argType?.defined?.name;

  if (normalize(argName ?? '') !== 'createworkorderargs') {
    throw new Error('Unexpected CreateWorkOrderArgs');
  }

  const createSchema = unique(
    input.idl.types,
    'CreateWorkOrderArgs'
  ).type;

  const settlementSchema = unique(
    input.idl.types,
    'SettlementTerms'
  ).type;

  if (
    createSchema.kind !== 'struct' ||
    settlementSchema.kind !== 'struct' ||
    !createSchema.fields ||
    !settlementSchema.fields
  ) {
    throw new Error('Unexpected IDL structs');
  }

  checkFields(createSchema.fields, [
    'work_order_id',
    'work_type',
    'required_capabilities',
    'evidence_requirements',
    'manifest_hash',
    'settlement',
    'execution_deadline',
    'verification_deadline',
  ]);

  checkFields(settlementSchema.fields, [
    'token_mint',
    'total_amount',
    'payment_model',
    'verifier',
  ]);

  const [configPda] = PublicKey.findProgramAddressSync(
    [Buffer.from('protocol_config')],
    PROGRAM_ID
  );

  const [workOrderPda] = PublicKey.findProgramAddressSync(
    [
      Buffer.from('work_order'),
      configPda.toBuffer(),
      input.creator.toBuffer(),
      orderId,
    ],
    PROGRAM_ID
  );

  const mapping: Record<string, PublicKey> = {
    protocolconfig: configPda,
    workorder: workOrderPda,
    creator: input.creator,
    systemprogram: SystemProgram.programId,
  };

  if (
    !Array.isArray(create.accounts) ||
    create.accounts.length !== 4 ||
    new Set(
      create.accounts.map(meta => normalize(meta.name))
    ).size !== 4 ||
    Object.keys(mapping).some(
      name => !create.accounts.some(
        meta => normalize(meta.name) === name
      )
    )
  ) {
    throw new Error('Unexpected create_work_order accounts');
  }

  const keys = create.accounts.map(meta => {
    const name = normalize(meta.name);
    const pubkey = mapping[name]!;

    const isSigner = Boolean(
      meta.signer ?? meta.isSigner
    );

    const isWritable = Boolean(
      meta.writable ?? meta.isMut
    );

    if (
      (meta.address && meta.address !== pubkey.toBase58()) ||
      isSigner !== (name === 'creator') ||
      (name === 'workorder' && !isWritable) ||
      (name === 'creator' && !isWritable) ||
      (name === 'systemprogram' && isWritable)
    ) {
      throw new Error(`Unsafe account metadata: ${name}`);
    }

    return { pubkey, isSigner, isWritable };
  });

  const data = Buffer.concat([
    discriminator(create),
    encodeValue(input.idl, create.args[0]!.type, {
      work_order_id: orderId,
      work_type: 'Inspection',
      required_capabilities: input.requiredCapabilities,
      evidence_requirements: input.evidenceRequirements,
      manifest_hash: manifest,
      settlement: {
        token_mint: input.tokenMint,
        total_amount: input.totalAmount,
        payment_model: 'Fixed',
        verifier: input.verifier,
      },
      execution_deadline: input.executionDeadline,
      verification_deadline: input.verificationDeadline,
    }),
  ]);

  const transaction = new Transaction({
    feePayer: input.creator,
    recentBlockhash: input.recentBlockhash,
  }).add(
    new TransactionInstruction({
      programId: PROGRAM_ID,
      keys,
      data,
    })
  );

  const unsignedBase64 = transaction.serialize({
    requireAllSignatures: false,
    verifySignatures: false,
  }).toString('base64');

  return {
    transaction,
    unsignedBase64,
    review: {
      network: 'localnet',
      programId: PROGRAM_ID.toBase58(),
      creator: input.creator.toBase58(),
      protocolConfig: configPda.toBase58(),
      workOrder: workOrderPda.toBase58(),
      workOrderIdHex: orderId.toString('hex'),
      manifestHashHex: manifest.toString('hex'),
      tokenMint: input.tokenMint.toBase58(),
      verifier: input.verifier.toBase58(),
      workType: 'Inspection',
      paymentModel: 'Fixed',
      requiredCapabilities:
        input.requiredCapabilities.toString(),
      evidenceRequirements:
        input.evidenceRequirements.toString(),
      totalAmountBaseUnits:
        input.totalAmount.toString(),
      executionDeadline:
        input.executionDeadline.toString(),
      verificationDeadline:
        input.verificationDeadline.toString(),
      blockhash: input.recentBlockhash,
    },
  };
}

/**
 * Wallet integration boundary:
 * signs an EXACT copy of the reviewed transaction.
 * Does not broadcast, confirm, or persist a transaction.
 */
export async function signReviewedTransaction(
  plan: CreateInspectionPlan,
  wallet: ExternalWallet
): Promise<Transaction> {
  if (
    !wallet.publicKey.equals(plan.transaction.feePayer!) ||
    !wallet.signTransaction
  ) {
    throw new Error('Connected wallet is not the creator');
  }

  const originalMessage = Buffer.from(
    plan.transaction.serializeMessage()
  );

  const copy = Transaction.from(
    Buffer.from(plan.unsignedBase64, 'base64')
  );

  if (!Buffer.from(copy.serializeMessage()).equals(originalMessage)) {
    throw new Error('Unsigned transaction was modified');
  }

  const signed = await wallet.signTransaction(copy);

  if (
    !(signed instanceof Transaction) ||
    !Buffer.from(signed.serializeMessage()).equals(originalMessage) ||
    !signed.verifySignatures(true)
  ) {
    throw new Error('Wallet changed the message or signature is invalid');
  }

  return signed;
}

export type WorkOrderPhase = 'CREATE' | 'FUND' | 'CLAIM' | 'SUBMIT' |
  'VERIFY' | 'SETTLE';
type WorkOrderState = 'Draft' | 'Open' | 'Claimed' | 'Submitted' | 'Verified';
export type WorkOrderBuildInput = {
  network: 'localnet' | 'devnet';
  genesisHash: string;
  /** Exact bytes of the independently approved IDL, including whitespace. */
  idlText: string;
  phase: WorkOrderPhase;
  observedStatus: WorkOrderState | null;
  creator: PublicKey;
  workOrderId: Uint8Array;
  tokenMint: PublicKey;
  feePayer: PublicKey;
  recentBlockhash: string;
  lastValidBlockHeight: number;
  agentId?: Uint8Array;
  agentSigner?: PublicKey;
  verifier?: PublicKey;
  beneficiary?: PublicKey;
  creatorTokenAccount?: PublicKey;
  creatorTokenOwner?: PublicKey;
  creatorTokenMint?: PublicKey;
  operatorTokenAccount?: PublicKey;
  operatorTokenOwner?: PublicKey;
  creatorRefundTokenAccount?: PublicKey;
  creatorRefundOwner?: PublicKey;
  /** Complete IDL argument map. No value is inferred from a catalog snapshot. */
  args?: Record<string, unknown>;
};
export type WorkOrderInstructionPlan = {
  transaction: Transaction;
  unsignedBase64: string;
  messageSha256: string;
  approvalSha256: string;
  instructionDataHex: string;
  review: {
    network: 'localnet' | 'devnet'; genesisHash: string; phase: WorkOrderPhase;
    programId: string; idlSha256: string; protocolConfig: string;
    workOrder: string; escrow: string; tokenMint: string;
    tokenProgram: string; feePayer: string; blockhash: string;
    lastValidBlockHeight: number;
    accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  };
};

export type AgentRegistrationInput = {
  genesisHash: string; idlText: string; owner: PublicKey;
  signingAuthority: PublicKey; agentId: Uint8Array;
  agentType: 'Drone'; capabilities: bigint; metadataHash: Uint8Array;
  recentBlockhash: string; lastValidBlockHeight: number;
};
export type AgentRegistrationPlan = {
  transaction: Transaction; unsignedBase64: string; messageSha256: string;
  approvalSha256: string; instructionDataHex: string;
  review: {
    network: 'devnet'; genesisHash: string; phase: 'REGISTER_AGENT';
    programId: string; idlSha256: string; protocolConfig: string;
    agentAccount: string; owner: string; signingAuthority: string;
    capabilities: string; metadataHashHex: string;
    feePayer: string; blockhash: string; lastValidBlockHeight: number;
    accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  };
};

const WORKORDER_PHASES: Record<WorkOrderPhase, {
  instruction: string; discriminatorHex: string; before: WorkOrderState | null;
  accounts: readonly [string, boolean, boolean][];
}> = {
  CREATE: { instruction: 'create_work_order', discriminatorHex: '8f11f8c8d9550aaf',
    before: null, accounts: [['protocol_config', false, false], ['work_order', false, true],
      ['creator', true, true], ['system_program', false, false]] },
  FUND: { instruction: 'fund_work_order', discriminatorHex: '78737931fa111259',
    before: 'Draft', accounts: [['protocol_config', false, false], ['work_order', false, true],
      ['creator', true, true], ['mint', false, false], ['creator_token_account', false, true],
      ['escrow_vault', false, true], ['token_program', false, false],
      ['system_program', false, false]] },
  CLAIM: { instruction: 'claim_work_order', discriminatorHex: 'ee8e4930b2056fc3',
    before: 'Open', accounts: [['protocol_config', false, false], ['work_order', false, true],
      ['agent_account', false, false], ['agent_signer', true, false]] },
  SUBMIT: { instruction: 'submit_execution', discriminatorHex: '0b91bcdf0a5043a1',
    before: 'Claimed', accounts: [['protocol_config', false, false], ['work_order', false, true],
      ['agent_account', false, true], ['agent_signer', true, false]] },
  VERIFY: { instruction: 'verify_execution', discriminatorHex: 'dd482ed4ecc8af8a',
    before: 'Submitted', accounts: [['protocol_config', false, false], ['work_order', false, true],
      ['verifier', true, false]] },
  SETTLE: { instruction: 'settle_work_order', discriminatorHex: 'a2462d3deabc0c76',
    before: 'Verified', accounts: [['protocol_config', false, false], ['work_order', false, true],
      ['escrow_vault', false, true], ['mint', false, false],
      ['operator_token_account', false, true], ['creator_refund_token_account', false, true],
      ['token_program', false, false]] },
};

function canonicalPublicKey(value: unknown): PublicKey | null {
  // File-linked SDK consumers can have a second copy of web3.js. Validate bytes
  // and the canonical address instead of relying on a cross-package instanceof.
  if (!value || typeof value !== 'object' ||
      typeof (value as PublicKey).toBytes !== 'function' ||
      typeof (value as PublicKey).toBase58 !== 'function') return null;
  try {
    const bytes = (value as PublicKey).toBytes();
    if (!(bytes instanceof Uint8Array) || bytes.length !== 32) return null;
    const key = new PublicKey(bytes);
    return key.toBase58() === (value as PublicKey).toBase58() ? key : null;
  } catch { return null; }
}

function requirePublicKey(value: PublicKey | undefined, label: string): PublicKey {
  const key = canonicalPublicKey(value);
  if (!key || key.equals(SystemProgram.programId))
    throw new Error(`Missing or invalid ${label}`);
  return key;
}

function matchingKey(a: PublicKey | undefined, b: PublicKey): boolean {
  return canonicalPublicKey(a)?.equals(b) ?? false;
}

/** Builds one reviewed, unsigned instruction. Account observations and simulation are separate gates. */
export async function buildApprovedWorkOrderInstruction(
  input: WorkOrderBuildInput
): Promise<WorkOrderInstructionPlan> {
  const expectedGenesis = input.network === 'devnet' ? DEVNET_GENESIS : LOCALNET_GENESIS;
  if (input.genesisHash !== expectedGenesis ||
    (input.network === 'devnet' && !input.tokenMint.equals(DEVNET_TEST_MINT)))
    throw new Error('Approved network or test mint mismatch');
  const idlSha256 = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(input.idlText))).toString('hex');
  if (idlSha256 !== APPROVED_IDL_SHA256[input.network])
    throw new Error('Approved IDL bytes mismatch');
  const idl = JSON.parse(input.idlText) as TransactionIdl;
  if (idl.address !== PROGRAM_ID.toBase58()) throw new Error('Approved Program ID mismatch');
  const spec = WORKORDER_PHASES[input.phase];
  if (!spec || input.observedStatus !== spec.before)
    throw new Error('WorkOrder out of sequence');
  const creator = requirePublicKey(input.creator, 'creator');
  const mint = requirePublicKey(input.tokenMint, 'mint');
  const payer = requirePublicKey(input.feePayer, 'fee payer');
  const orderId = bytes32(input.workOrderId, 'workOrderId');
  const config = PublicKey.findProgramAddressSync([Buffer.from('protocol_config')], PROGRAM_ID)[0];
  const order = PublicKey.findProgramAddressSync([
    Buffer.from('work_order'), config.toBuffer(), creator.toBuffer(), orderId,
  ], PROGRAM_ID)[0];
  const escrow = PublicKey.findProgramAddressSync([
    Buffer.from('escrow'), order.toBuffer(),
  ], PROGRAM_ID)[0];
  const mapping: Record<string, PublicKey | undefined> = {
    protocolconfig: config, workorder: order, creator,
    systemprogram: SystemProgram.programId, mint,
    escrowvault: escrow, tokenprogram: SPL_TOKEN_PROGRAM_ID,
    creatortokenaccount: input.creatorTokenAccount,
    agentaccount: input.agentId && PublicKey.findProgramAddressSync([
      Buffer.from('agent'), config.toBuffer(), bytes32(input.agentId, 'agentId'),
    ], PROGRAM_ID)[0],
    agentsigner: input.agentSigner, verifier: input.verifier,
    operatortokenaccount: input.operatorTokenAccount,
    creatorrefundtokenaccount: input.creatorRefundTokenAccount,
  };
  if ((input.phase === 'CREATE' || input.phase === 'FUND') && !payer.equals(creator))
    throw new Error('Creator must be human fee payer');
  if ((input.phase === 'CLAIM' || input.phase === 'SUBMIT') &&
    !matchingKey(input.agentSigner, payer))
    throw new Error('Agent signer must be human fee payer');
  if (input.phase === 'VERIFY' && !matchingKey(input.verifier, payer))
    throw new Error('Verifier must be human fee payer');
  if (input.phase === 'FUND' &&
    (!matchingKey(input.creatorTokenOwner, creator) ||
      !matchingKey(input.creatorTokenMint, mint)))
    throw new Error('Creator token source identity mismatch');
  if (input.phase === 'SETTLE') {
    const beneficiary = requirePublicKey(input.beneficiary, 'beneficiary');
    const operator = requirePublicKey(input.operatorTokenAccount, 'operator token account');
    const refund = requirePublicKey(input.creatorRefundTokenAccount, 'creator refund account');
    if (!matchingKey(input.operatorTokenOwner, beneficiary) ||
      !matchingKey(input.creatorRefundOwner, creator) ||
      operator.equals(escrow) || refund.equals(escrow) ||
      (operator.equals(refund) && !creator.equals(beneficiary)))
      throw new Error('Settlement destination identity mismatch');
  }
  const definition = unique(idl.instructions, spec.instruction);
  if (Buffer.from(definition.discriminator).toString('hex') !== spec.discriminatorHex ||
    definition.accounts.length !== spec.accounts.length ||
    definition.accounts.some((meta, index) => {
      const [name, signer, writable] = spec.accounts[index]!;
      return normalize(meta.name) !== normalize(name) ||
        Boolean(meta.signer ?? meta.isSigner) !== signer ||
        Boolean(meta.writable ?? meta.isMut) !== writable;
    })) throw new Error('Approved instruction layout mismatch');
  const args = input.args ?? {};
  checkFields(definition.args, Object.keys(args));
  if (input.phase === 'CREATE') {
    const createArgs = args.args as Record<string, unknown> | undefined;
    const terms = createArgs?.settlement as Record<string, unknown> | undefined;
    if (!createArgs || !terms ||
      !Buffer.from(createArgs.work_order_id as Uint8Array ?? []).equals(orderId) ||
      !matchingKey(terms.token_mint as PublicKey, mint) ||
      !matchingKey(terms.verifier as PublicKey, requirePublicKey(input.verifier, 'verifier')))
      throw new Error('Create terms mismatch');
  }
  const accounts = definition.accounts.map((meta, index) => {
    const pubkey = normalize(meta.name) === 'systemprogram' ? SystemProgram.programId :
      requirePublicKey(mapping[normalize(meta.name)], meta.name);
    if (meta.address && meta.address !== pubkey.toBase58())
      throw new Error('Approved fixed address mismatch');
    const [, isSigner, isWritable] = spec.accounts[index]!;
    return { pubkey, isSigner, isWritable };
  });
  const data = Buffer.concat([discriminator(definition), ...definition.args.map(field => {
    const key = Object.keys(args).find(k => normalize(k) === normalize(field.name));
    if (!key) throw new Error(`Missing argument ${field.name}`);
    return encodeValue(idl, field.type, args[key]);
  })]);
  new PublicKey(input.recentBlockhash);
  if (!Number.isSafeInteger(input.lastValidBlockHeight) || input.lastValidBlockHeight <= 0)
    throw new Error('Invalid last valid block height');
  const transaction = new Transaction({ feePayer: payer,
    recentBlockhash: input.recentBlockhash }).add(new TransactionInstruction({
      programId: PROGRAM_ID, keys: accounts, data,
    }));
  // The compiled Solana message upgrades its fee payer to writable even when
  // Anchor declares that instruction account as read-only. Display and bind
  // the effective message metas; IDL metas were validated above.
  const compiled = Transaction.from(transaction.serialize({
    requireAllSignatures: false, verifySignatures: false,
  }));
  const messageSha256 = Buffer.from(await crypto.subtle.digest('SHA-256',
    transaction.serializeMessage())).toString('hex');
  const review = { network: input.network, genesisHash: input.genesisHash,
      phase: input.phase, programId: PROGRAM_ID.toBase58(), idlSha256,
      protocolConfig: config.toBase58(), workOrder: order.toBase58(),
      escrow: escrow.toBase58(), tokenMint: mint.toBase58(),
      tokenProgram: SPL_TOKEN_PROGRAM_ID.toBase58(),
      feePayer: payer.toBase58(), blockhash: input.recentBlockhash,
      lastValidBlockHeight: input.lastValidBlockHeight,
      accounts: compiled.instructions[0]!.keys.map(({ pubkey, isSigner, isWritable }) => ({
        pubkey: pubkey.toBase58(), isSigner, isWritable,
      })) };
  const approvalSha256 = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(`${messageSha256}:${JSON.stringify(review)}`))).toString('hex');
  return { transaction,
    unsignedBase64: transaction.serialize({ requireAllSignatures: false,
      verifySignatures: false }).toString('base64'),
    messageSha256, approvalSha256, instructionDataHex: data.toString('hex'), review };
}

/** Registers one Devnet-only test agent under the connected human owner. */
export async function buildApprovedAgentRegistration(
  input: AgentRegistrationInput
): Promise<AgentRegistrationPlan> {
  if (input.genesisHash !== DEVNET_GENESIS ||
      input.agentType !== 'Drone' || input.capabilities <= 0n ||
      input.capabilities > (1n << 64n) - 1n)
    throw Error('Approved agent registration context invalid');
  const owner = requirePublicKey(input.owner, 'owner');
  const signingAuthority = requirePublicKey(input.signingAuthority, 'signing authority');
  const agentId = bytes32(input.agentId, 'agentId');
  const metadata = bytes32(input.metadataHash, 'metadataHash');
  if (agentId.every((value) => value === 0) ||
      metadata.every((value) => value === 0))
    throw Error('Agent ID and metadata commitment must be nonzero');
  const idlSha256 = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(input.idlText))).toString('hex');
  if (idlSha256 !== APPROVED_IDL_SHA256.devnet)
    throw Error('Approved IDL bytes mismatch');
  const idl = JSON.parse(input.idlText) as TransactionIdl;
  if (idl.address !== PROGRAM_ID.toBase58()) throw Error('Approved Program ID mismatch');
  const definition = unique(idl.instructions, 'register_agent');
  const expected = [['protocol_config', false, true], ['agent_account', false, true],
    ['owner', true, true], ['system_program', false, false]] as const;
  if (Buffer.from(definition.discriminator).toString('hex') !== '879d42c30271af1e' ||
      definition.accounts.length !== expected.length ||
      definition.accounts.some((meta, index) => {
        const [name, signer, writable] = expected[index]!;
        return normalize(meta.name) !== normalize(name) ||
          Boolean(meta.signer ?? meta.isSigner) !== signer ||
          Boolean(meta.writable ?? meta.isMut) !== writable;
      })) throw Error('Approved agent registration layout mismatch');
  const config = PublicKey.findProgramAddressSync([Buffer.from('protocol_config')], PROGRAM_ID)[0];
  const agent = PublicKey.findProgramAddressSync([
    Buffer.from('agent'), config.toBuffer(), agentId,
  ], PROGRAM_ID)[0];
  const mapping: Record<string, PublicKey> = {
    protocolconfig: config, agentaccount: agent, owner,
    systemprogram: SystemProgram.programId,
  };
  const accounts = definition.accounts.map((meta, index) => {
    const pubkey = mapping[normalize(meta.name)];
    if (!pubkey || (meta.address && meta.address !== pubkey.toBase58()))
      throw Error('Approved agent registration account mismatch');
    const [, isSigner, isWritable] = expected[index]!;
    return { pubkey, isSigner, isWritable };
  });
  const args: Record<string, unknown> = { agent_id: agentId,
    signing_authority: signingAuthority, agent_type: input.agentType,
    capabilities: input.capabilities, metadata_hash: metadata };
  checkFields(definition.args, Object.keys(args));
  const data = Buffer.concat([discriminator(definition), ...definition.args.map((field) => {
    const key = Object.keys(args).find((item) => normalize(item) === normalize(field.name));
    if (!key) throw Error(`Missing argument ${field.name}`);
    return encodeValue(idl, field.type, args[key]);
  })]);
  new PublicKey(input.recentBlockhash);
  if (!Number.isSafeInteger(input.lastValidBlockHeight) || input.lastValidBlockHeight <= 0)
    throw Error('Invalid last valid block height');
  const transaction = new Transaction({ feePayer: owner,
    recentBlockhash: input.recentBlockhash }).add(new TransactionInstruction({
      programId: PROGRAM_ID, keys: accounts, data,
    }));
  const compiled = Transaction.from(transaction.serialize({
    requireAllSignatures: false, verifySignatures: false,
  }));
  const messageSha256 = Buffer.from(await crypto.subtle.digest('SHA-256',
    transaction.serializeMessage())).toString('hex');
  const review = { network: 'devnet' as const, genesisHash: input.genesisHash,
    phase: 'REGISTER_AGENT' as const, programId: PROGRAM_ID.toBase58(), idlSha256,
    protocolConfig: config.toBase58(), agentAccount: agent.toBase58(),
    owner: owner.toBase58(), signingAuthority: signingAuthority.toBase58(),
    capabilities: input.capabilities.toString(), metadataHashHex: metadata.toString('hex'),
    feePayer: owner.toBase58(), blockhash: input.recentBlockhash,
    lastValidBlockHeight: input.lastValidBlockHeight,
    accounts: compiled.instructions[0]!.keys.map(({ pubkey, isSigner, isWritable }) => ({
      pubkey: pubkey.toBase58(), isSigner, isWritable,
    })) };
  const approvalSha256 = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(`${messageSha256}:${JSON.stringify(review)}`))).toString('hex');
  return { transaction, unsignedBase64: transaction.serialize({
    requireAllSignatures: false, verifySignatures: false,
  }).toString('base64'), messageSha256, approvalSha256,
    instructionDataHex: data.toString('hex'), review };
}

export type WorkOrderRpc = (method: string, params: unknown[]) => Promise<unknown>;
export type WorkOrderSimulation = {
  stage: 'SIMULATED'; messageSha256: string; approvalSha256: string; blockhash: string;
  lastValidBlockHeight: number; observedBlockHeight: number;
  feeLamports: number; rentLamports: number; maxPayerDebitLamports: number;
  simulationSlot: number; unitsConsumed: number | null;
};

function rpcContext(value: unknown, label: string): { slot: number; value: unknown } {
  const result = value as { context?: { slot?: unknown }; value?: unknown } | null;
  if (!result || !Number.isSafeInteger(result.context?.slot) ||
    Number(result.context!.slot) < 0 || !('value' in result))
    throw new Error(`${label} RPC response incomplete`);
  return { slot: Number(result.context!.slot), value: result.value };
}

/** Quotes and simulates the exact unsigned message. It never signs or broadcasts. */
export async function simulateApprovedWorkOrderInstruction(
  plan: WorkOrderInstructionPlan | AgentRegistrationPlan, rpc: WorkOrderRpc,
  limits: { maxFeeLamports: number; maxRentLamports: number }
): Promise<WorkOrderSimulation> {
  if (![limits.maxFeeLamports, limits.maxRentLamports].every(value =>
    Number.isSafeInteger(value) && value >= 0)) throw new Error('Invalid financial caps');
  const parsed = Transaction.from(Buffer.from(plan.unsignedBase64, 'base64'));
  const message = parsed.serializeMessage();
  const digest = Buffer.from(await crypto.subtle.digest('SHA-256', message)).toString('hex');
  const approval = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(`${digest}:${JSON.stringify(plan.review)}`))).toString('hex');
  if (digest !== plan.messageSha256 ||
    approval !== plan.approvalSha256 ||
    !Buffer.from(plan.transaction.serializeMessage()).equals(message) ||
    parsed.signatures.some(item => item.signature !== null) ||
    parsed.instructions.length !== 1 ||
    parsed.instructions[0]!.data.toString('hex') !== plan.instructionDataHex ||
    parsed.instructions[0]!.programId.toBase58() !== plan.review.programId ||
    parsed.feePayer?.toBase58() !== plan.review.feePayer ||
    parsed.recentBlockhash !== plan.review.blockhash ||
    JSON.stringify(parsed.instructions[0]!.keys.map(({ pubkey, isSigner, isWritable }) => ({
      pubkey: pubkey.toBase58(), isSigner, isWritable,
    }))) !== JSON.stringify(plan.review.accounts))
    throw new Error('Reviewed transaction changed');
  if (await rpc('getGenesisHash', []) !== plan.review.genesisHash)
    throw new Error('Simulation RPC genesis mismatch');
  const height = await rpc('getBlockHeight', [{ commitment: 'confirmed' }]);
  if (!Number.isSafeInteger(height) || Number(height) < 0 ||
    Number(height) > plan.review.lastValidBlockHeight)
    throw new Error('Reviewed blockhash expired or height unavailable');
  const validity = rpcContext(await rpc('isBlockhashValid', [plan.review.blockhash,
    { commitment: 'confirmed' }]), 'Blockhash');
  if (validity.value !== true) throw new Error('Reviewed blockhash is not valid');
  const fee = rpcContext(await rpc('getFeeForMessage', [message.toString('base64'),
    { commitment: 'confirmed' }]), 'Fee');
  if (!Number.isSafeInteger(fee.value) || Number(fee.value) < 0 ||
    Number(fee.value) > limits.maxFeeLamports)
    throw new Error('Fee unavailable or exceeds cap');
  const rentSize = plan.review.phase === 'CREATE' ? 585 :
    plan.review.phase === 'FUND' ? 165 :
      plan.review.phase === 'REGISTER_AGENT' ? 196 : 0;
  const rent = rentSize ? await rpc('getMinimumBalanceForRentExemption',
    [rentSize, { commitment: 'confirmed' }]) : 0;
  if (!Number.isSafeInteger(rent) || Number(rent) < 0 ||
    Number(rent) > limits.maxRentLamports)
    throw new Error('Rent unavailable or exceeds cap');
  const simulation = rpcContext(await rpc('simulateTransaction', [plan.unsignedBase64,
    { encoding: 'base64', commitment: 'confirmed', sigVerify: false,
      replaceRecentBlockhash: false }]), 'Simulation');
  const result = simulation.value as { err?: unknown; unitsConsumed?: unknown } | null;
  if (!result || !('err' in result) || result.err !== null)
    throw new Error('Exact unsigned transaction simulation failed');
  if (result.unitsConsumed !== undefined &&
    (!Number.isSafeInteger(result.unitsConsumed) || Number(result.unitsConsumed) < 0))
    throw new Error('Simulation units invalid');
  const maxPayerDebitLamports = Number(fee.value) + Number(rent);
  if (!Number.isSafeInteger(maxPayerDebitLamports)) throw new Error('Debit quote overflow');
  return { stage: 'SIMULATED', messageSha256: digest, approvalSha256: approval,
    blockhash: plan.review.blockhash,
    lastValidBlockHeight: plan.review.lastValidBlockHeight,
    observedBlockHeight: Number(height), feeLamports: Number(fee.value),
    rentLamports: Number(rent), maxPayerDebitLamports,
    simulationSlot: simulation.slot,
    unitsConsumed: result.unitsConsumed === undefined ? null : Number(result.unitsConsumed) };
}

/** Verifies a wallet's returned bytes; it neither proves the wallet's active chain nor broadcasts. */
export async function verifyWalletSignedWorkOrder(
  plan: WorkOrderInstructionPlan | AgentRegistrationPlan,
  simulation: WorkOrderSimulation,
  signedTransaction: Uint8Array, walletAccount: PublicKey
): Promise<void> {
  if (!(signedTransaction instanceof Uint8Array) ||
    !canonicalPublicKey(walletAccount) ||
    simulation.stage !== 'SIMULATED' ||
    simulation.messageSha256 !== plan.messageSha256 ||
    simulation.approvalSha256 !== plan.approvalSha256 ||
    simulation.blockhash !== plan.review.blockhash ||
    simulation.lastValidBlockHeight !== plan.review.lastValidBlockHeight ||
    walletAccount.toBase58() !== plan.review.feePayer)
    throw new Error('Signed operation approval context mismatch');
  const parsed = Transaction.from(Buffer.from(signedTransaction));
  const message = parsed.serializeMessage();
  const digest = Buffer.from(await crypto.subtle.digest('SHA-256', message)).toString('hex');
  const approval = Buffer.from(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(`${digest}:${JSON.stringify(plan.review)}`))).toString('hex');
  if (digest !== plan.messageSha256 || approval !== plan.approvalSha256 ||
    !Buffer.from(plan.transaction.serializeMessage()).equals(message) ||
    parsed.recentBlockhash !== plan.review.blockhash ||
    parsed.feePayer?.toBase58() !== walletAccount.toBase58() ||
    parsed.signatures.length !== plan.transaction.signatures.length ||
    !parsed.verifySignatures(true))
    throw new Error('Wallet signed a different or invalid message');
}
