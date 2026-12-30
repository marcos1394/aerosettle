'use strict';

// CON-56 test-wallet setup. prepare/simulate are read-only; submit requires the
// exact public plan ID and a separate environment gate after human approval.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {createRequire} = require('node:module');
const repo = path.resolve(__dirname, '../../..');
const fromBootstrap = createRequire(path.join(repo, 'tools/bootstrap/package.json'));
const {Connection, Keypair, PublicKey, SystemProgram, Transaction,
  VersionedTransaction} = fromBootstrap('@solana/web3.js');
const {getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction,
  createMintToCheckedInstruction, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID,
  getAccount, getMint} = fromBootstrap('@solana/spl-token');
const bs58 = fromBootstrap('bs58');

const RPC = 'https://api.devnet.solana.com';
const GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const PROGRAM = 'CeA1P1NSuPLUH31KsT4j3pZeBsknQZ3NSC6GUAqcsCLy';
const CONFIG = 'C8HiYzxKjRcDFHoWSZ84smUsxnMQ7ipxPnQ96GK5qZVn';
const MINT = 'HpfaV9oRuTN1b3ktDKvJoWqUWFZ1o9VFmhejxxqQ1vyh';
const MINT_AUTHORITY = '4om6LcFXaZ2Wtbn3P2ZvvyqssXFQs1xjNmE2Fnj7mRHa';
const PAYER = 'HRwPNBPzArvdCULMH1EFuUpxGw31CbRjyf1cGBz2zE2x';
const PHANTOM = 'Cb6bzg8x8CeJUQmMQ42UvqGuvcXG4iLxvcqApfh51scv';
const SOLFLARE = 'GdkPB1etGQZUFTseDJz1Z3ErowbR7iWzGijCBFSyJtLS';
const FUNDING_EACH = 50_000_000;
const TOKEN_AMOUNT = 1_100_000n;
const MAX_FEE = 20_000;
const connection = new Connection(RPC, 'finalized');
const pub = value => new PublicKey(value);
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const required = (okay, message) => { if (!okay) throw Error(message); };
const canonical = object => JSON.stringify(object, Object.keys(object).sort());
const ata = owner => getAssociatedTokenAddressSync(pub(MINT), pub(owner), false,
  TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID);

async function observe() {
  required(await connection.getGenesisHash() === GENESIS, 'Wrong RPC genesis');
  const mint = await getMint(connection, pub(MINT), 'finalized', TOKEN_PROGRAM_ID);
  required(mint.decimals === 6 && mint.mintAuthority?.toBase58() === MINT_AUTHORITY &&
    mint.freezeAuthority === null, 'Approved test mint identity changed');
  const program = await connection.getAccountInfo(pub(PROGRAM), 'finalized');
  required(program?.executable && program.owner.toBase58() ===
    'BPFLoaderUpgradeab1e11111111111111111111111', 'Approved program missing');
  const config = await connection.getAccountInfo(pub(CONFIG), 'finalized');
  required(config?.owner.toBase58() === PROGRAM && config.data.length === 155 &&
    config.data[146] === 0 &&
    config.data.subarray(41, 73).equals(pub(GENESIS).toBuffer()),
  'Approved ProtocolConfig missing, changed or paused');
  const payerBalance = await connection.getBalance(pub(PAYER), 'finalized');
  const phantomBalance = await connection.getBalance(pub(PHANTOM), 'finalized');
  const solflareBalance = await connection.getBalance(pub(SOLFLARE), 'finalized');
  const phantomAta = await connection.getAccountInfo(ata(PHANTOM), 'finalized');
  const solflareAta = await connection.getAccountInfo(ata(SOLFLARE), 'finalized');
  const ataRent = await connection.getMinimumBalanceForRentExemption(165, 'finalized');
  return {payerBalance, phantomBalance, solflareBalance,
    phantomAta: !!phantomAta, solflareAta: !!solflareAta,
    ataRent, mintSupply: mint.supply.toString()};
}

function instructions() {
  return [
    SystemProgram.transfer({fromPubkey: pub(PAYER), toPubkey: pub(PHANTOM),
      lamports: FUNDING_EACH}),
    SystemProgram.transfer({fromPubkey: pub(PAYER), toPubkey: pub(SOLFLARE),
      lamports: FUNDING_EACH}),
    createAssociatedTokenAccountIdempotentInstruction(pub(PAYER), ata(PHANTOM),
      pub(PHANTOM), pub(MINT), TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID),
    createAssociatedTokenAccountIdempotentInstruction(pub(PAYER), ata(SOLFLARE),
      pub(SOLFLARE), pub(MINT), TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID),
    createMintToCheckedInstruction(pub(MINT), ata(PHANTOM), pub(MINT_AUTHORITY),
      TOKEN_AMOUNT, 6, [], TOKEN_PROGRAM_ID),
  ];
}
function instructionDigest() {
  return sha(Buffer.from(JSON.stringify(instructions().map(ix => ({
    programId: ix.programId.toBase58(),
    accounts: ix.keys.map(key => ({pubkey: key.pubkey.toBase58(),
      isSigner: key.isSigner, isWritable: key.isWritable})),
    dataHex: ix.data.toString('hex'),
  })))));
}
function plan(observed) {
  const body = {schema_version: 1, issue: 'CON-56',
    status: 'PREPARED_NOT_AUTHORIZED', network: 'solana:devnet',
    rpc_url: RPC, genesis_hash: GENESIS, program_id: PROGRAM,
    mint: MINT, mint_authority: MINT_AUTHORITY, mint_decimals: 6,
    token_program: TOKEN_PROGRAM_ID.toBase58(), fee_payer: PAYER,
    phantom_creator_verifier: PHANTOM, solflare_agent_owner_signer: SOLFLARE,
    phantom_ata: ata(PHANTOM).toBase58(), solflare_ata: ata(SOLFLARE).toBase58(),
    funding_lamports_each: FUNDING_EACH, test_token_base_units: TOKEN_AMOUNT.toString(),
    ata_rent_lamports_each: observed.ataRent, max_fee_lamports: MAX_FEE,
    max_payer_debit_lamports: FUNDING_EACH * 2 + observed.ataRent * 2 + MAX_FEE,
    observed_mint_supply_base_units: observed.mintSupply,
    instruction_count: 5, instruction_sha256: instructionDigest(),
    transaction_submitted: false};
  return {...body, approval_id: sha(Buffer.from(canonical(body)))};
}
function validate(prepared, observed) {
  required(canonical(prepared) === canonical(plan(observed)), 'Setup plan changed');
  required(observed.phantomBalance === 0 && observed.solflareBalance === 0 &&
    !observed.phantomAta && !observed.solflareAta,
  'Test accounts no longer match the approved empty pre-state');
  required(observed.payerBalance >= prepared.max_payer_debit_lamports,
    'Test fee payer lacks bounded Devnet SOL');
}
function protectedKey(filename, expected) {
  const localDir = path.join(repo, 'target/deploy/con35-private');
  const backupDir = path.join(process.env.HOME,
    'Library/Application Support/CONATUS/con35-devnet-wallet-backup');
  const local = path.join(localDir, filename);
  const backup = path.join(backupDir, filename);
  required((fs.statSync(localDir).mode & 0o077) === 0 &&
    (fs.statSync(backupDir).mode & 0o077) === 0 &&
    (fs.statSync(local).mode & 0o077) === 0 &&
    (fs.statSync(backup).mode & 0o077) === 0 &&
    fs.readFileSync(local).equals(fs.readFileSync(backup)),
  'Protected signer or backup missing or inconsistent');
  const wallet = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(local))));
  required(wallet.publicKey.toBase58() === expected, 'Protected signer public key mismatch');
  return wallet;
}
async function simulate(prepared, observed, approvedBlock) {
  validate(prepared, observed);
  const payer = protectedKey('fee-payer.json', PAYER);
  const authority = protectedKey('test-mint-authority.json', MINT_AUTHORITY);
  const {blockhash, lastValidBlockHeight} = approvedBlock ||
    await connection.getLatestBlockhash('finalized');
  required((await connection.isBlockhashValid(blockhash, 'finalized')).value === true &&
    await connection.getBlockHeight('finalized') <= lastValidBlockHeight,
  'Approved setup blockhash expired or invalid');
  const tx = new Transaction({feePayer: payer.publicKey, recentBlockhash: blockhash})
    .add(...instructions());
  const fee = await connection.getFeeForMessage(tx.compileMessage(), 'finalized');
  required(Number.isSafeInteger(fee.value) && fee.value <= MAX_FEE,
    'Exact test setup fee unavailable or above cap');
  const signed = new VersionedTransaction(tx.compileMessage());
  signed.sign([payer, authority]);
  const result = await connection.simulateTransaction(signed,
    {sigVerify: true, commitment: 'finalized'});
  required(result.value.err === null,
    `Exact test setup simulation failed: ${JSON.stringify(result.value.err)}`);
  const report = {plan_id: prepared.approval_id, instruction_sha256: instructionDigest(),
    message_sha256: sha(tx.serializeMessage()), blockhash, last_valid_block_height: lastValidBlockHeight,
    fee_quote_lamports: fee.value, simulation_slot: result.context.slot,
    units_consumed: result.value.unitsConsumed ?? null,
    max_payer_debit_lamports: prepared.max_payer_debit_lamports,
    transaction_submitted: false};
  return {report, tx, payer, authority};
}

async function verifyFinalized(prepared, signature, expectedMessageSha256) {
  required(canonical(prepared) === canonical(plan({
    ataRent: prepared.ata_rent_lamports_each,
    mintSupply: prepared.observed_mint_supply_base_units,
  })), 'Public setup plan integrity mismatch');
  required(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(signature) &&
    /^[a-f0-9]{64}$/.test(expectedMessageSha256),
  'Finalized transaction signature or message digest missing');
  required(await connection.getGenesisHash() === GENESIS, 'Verification RPC genesis mismatch');
  const status = (await connection.getSignatureStatuses([signature],
    {searchTransactionHistory: true})).value[0];
  required(status?.confirmationStatus === 'finalized' && status.err === null,
    'Test setup transaction is not finalized');
  const tx = await connection.getTransaction(signature,
    {commitment: 'finalized', maxSupportedTransactionVersion: 0});
  required(tx && tx.slot === status.slot && tx.meta?.err === null &&
    tx.transaction.signatures[0] === signature &&
    sha(tx.transaction.message.serialize()) === expectedMessageSha256 &&
    tx.meta.fee <= prepared.max_fee_lamports,
  'Finalized transaction evidence differs from approved message');
  const keys = tx.transaction.message.accountKeys.map(key => key.toBase58());
  required(keys[0] === PAYER && tx.transaction.message.instructions.length === 5,
    'Finalized payer or instruction count mismatch');
  tx.transaction.message.instructions.forEach((ix, index) => {
    const expected = instructions()[index];
    required(keys[ix.programIdIndex] === expected.programId.toBase58() &&
      ix.accounts.map(i => keys[i]).join(',') ===
      expected.keys.map(key => key.pubkey.toBase58()).join(',') &&
      Buffer.from(bs58.decode(ix.data)).equals(expected.data),
    `Finalized setup instruction ${index} changed`);
  });
  const pair = address => {
    const index = keys.indexOf(address);
    required(index >= 0, `Finalized setup account missing: ${address}`);
    return [tx.meta.preBalances[index], tx.meta.postBalances[index]];
  };
  const payer = pair(PAYER), phantom = pair(PHANTOM), solflare = pair(SOLFLARE);
  const phantomAta = pair(prepared.phantom_ata), solflareAta = pair(prepared.solflare_ata);
  required(payer[0] - payer[1] === FUNDING_EACH * 2 +
    prepared.ata_rent_lamports_each * 2 + tx.meta.fee &&
    payer[0] - payer[1] <= prepared.max_payer_debit_lamports &&
    phantom[0] === 0 && phantom[1] === FUNDING_EACH &&
    solflare[0] === 0 && solflare[1] === FUNDING_EACH &&
    phantomAta[0] === 0 && phantomAta[1] === prepared.ata_rent_lamports_each &&
    solflareAta[0] === 0 && solflareAta[1] === prepared.ata_rent_lamports_each,
  'Finalized SOL or rent movements differ from approved setup');
  const tokenAmount = (balances, address) => balances?.find(item =>
    keys[item.accountIndex] === address)?.uiTokenAmount?.amount;
  required(tokenAmount(tx.meta.preTokenBalances, prepared.phantom_ata) === undefined &&
    tokenAmount(tx.meta.postTokenBalances, prepared.phantom_ata) === TOKEN_AMOUNT.toString() &&
    tokenAmount(tx.meta.postTokenBalances, prepared.solflare_ata) === '0',
  'Finalized SPL token movements differ from approved setup');
  const [source, destination] = await Promise.all([
    getAccount(connection, ata(PHANTOM), 'finalized', TOKEN_PROGRAM_ID),
    getAccount(connection, ata(SOLFLARE), 'finalized', TOKEN_PROGRAM_ID),
  ]);
  required(source.owner.toBase58() === PHANTOM &&
    destination.owner.toBase58() === SOLFLARE &&
    source.mint.toBase58() === MINT && destination.mint.toBase58() === MINT,
  'Current test SPL account identities changed');
  return {approval_id: prepared.approval_id, signature, slot: status.slot,
    message_sha256: expectedMessageSha256,
    fee_lamports: tx.meta.fee,
    payer_debit_lamports: payer[0] - payer[1],
    phantom_funding_lamports: FUNDING_EACH,
    solflare_funding_lamports: FUNDING_EACH,
    minted_test_token_base_units: TOKEN_AMOUNT.toString(),
    phantom_ata: prepared.phantom_ata, solflare_ata: prepared.solflare_ata,
    genesis_hash: GENESIS, status: 'FINALIZED_RPC_AND_SPL_STATE_VERIFIED'};
}

async function main() {
  const action = process.argv[2] || 'inspect';
  required(['inspect', 'prepare', 'simulate', 'submit', 'verify'].includes(action),
    'Usage: con56_test_wallet_setup.cjs inspect|prepare|simulate|submit|verify [plan] [approval_id_or_signature] [message_sha256] [blockhash] [last_valid_block_height]');
  const file = process.argv[3] || path.join(repo, 'evidence/con56/test-wallet-setup-plan.json');
  if (action === 'verify') {
    const prepared = JSON.parse(fs.readFileSync(file));
    console.log(JSON.stringify(await verifyFinalized(prepared,
      process.argv[4] || '', process.argv[5] || ''), null, 2));
    return;
  }
  const observed = await observe();
  if (action === 'inspect') {
    console.log(JSON.stringify({genesis_hash: GENESIS, payer_balance_lamports: observed.payerBalance,
      phantom_balance_lamports: observed.phantomBalance,
      solflare_balance_lamports: observed.solflareBalance,
      phantom_ata_exists: observed.phantomAta, solflare_ata_exists: observed.solflareAta,
      mint_supply_base_units: observed.mintSupply,
      ata_rent_lamports_each: observed.ataRent}, null, 2));
    return;
  }
  if (action === 'prepare') {
    const prepared = plan(observed);
    validate(prepared, observed);
    const output = JSON.stringify(prepared, null, 2) + '\n';
    if (fs.existsSync(file)) required(fs.readFileSync(file, 'utf8') === output,
      'Prepared setup plan already exists but differs');
    else fs.writeFileSync(file, output, {flag: 'wx', mode: 0o644});
    console.log(JSON.stringify({plan_path: file, approval_id: prepared.approval_id,
      transaction_submitted: false}, null, 2));
    return;
  }
  const prepared = JSON.parse(fs.readFileSync(file));
  validate(prepared, observed);
  const approvedBlock = action === 'submit' ? {
    blockhash: process.argv[6], lastValidBlockHeight: Number(process.argv[7]),
  } : undefined;
  if (action === 'submit') required(typeof approvedBlock.blockhash === 'string' &&
    Number.isSafeInteger(approvedBlock.lastValidBlockHeight) &&
    approvedBlock.lastValidBlockHeight > 0, 'Approved blockhash context missing');
  const checked = await simulate(prepared, observed, approvedBlock);
  if (action === 'simulate') { console.log(JSON.stringify(checked.report, null, 2)); return; }
  required(process.argv[4] === prepared.approval_id &&
    process.env.CON56_APPROVED_SETUP_ID === prepared.approval_id &&
    process.argv[5] === checked.report.message_sha256 &&
    process.env.CON56_APPROVED_MESSAGE_SHA256 === checked.report.message_sha256,
  'Exact CON-56 setup plan and simulated message approval required');
  required(await connection.getBlockHeight('finalized') <= checked.report.last_valid_block_height,
    'Approved setup blockhash expired; prepare a new exact message approval');
  checked.tx.sign(checked.payer, checked.authority);
  required(sha(checked.tx.serializeMessage()) === checked.report.message_sha256,
    'Signed setup message differs from approved simulation');
  const signature = await connection.sendRawTransaction(checked.tx.serialize(),
    {skipPreflight: false, preflightCommitment: 'finalized'});
  const confirmation = await connection.confirmTransaction({signature,
    blockhash: checked.report.blockhash,
    lastValidBlockHeight: checked.report.last_valid_block_height}, 'finalized');
  required(confirmation.value.err === null,
    'Setup transaction was rejected or expired before finalization');
  console.log(JSON.stringify(await verifyFinalized(prepared, signature,
    checked.report.message_sha256), null, 2));
}
if (require.main === module) main().catch(error => {
  console.error(error.message); process.exitCode = 1;
});
