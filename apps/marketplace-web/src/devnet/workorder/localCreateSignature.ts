import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import { verifyWalletSignedWorkOrder } from '@aerosettle/transaction-sdk';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import { createRpc, type Rpc } from '../../config/verify.ts';
import { DEVNET_CHAIN, type WalletIdentitySession } from '../wallet/standard.ts';
import type { PreparedCreateOperation } from './createOperation.ts';

type SignFeature = { version: string; signTransaction(input: {
  transaction: Uint8Array; account: object; chain: string;
}): Promise<readonly { signedTransaction: Uint8Array }[]> };

/** Local marketplace proof only. This module is dead-code-eliminated from the public build. */
export async function signCreateThenDiscard(session: WalletIdentitySession,
  prepared: PreparedCreateOperation,
  rpc: Rpc = createRpc(DEVNET_MANIFEST.rpc_endpoint)):
  Promise<'EXACT_SIGNATURE_VERIFIED_AND_DISCARDED'> {
  const connected = session.connectedWalletAccount();
  if (!connected || connected.address !== prepared.plan.review.feePayer ||
      !connected.account.chains.includes(DEVNET_CHAIN))
    throw Error('CONNECTED_CREATOR_CHANGED');
  const feature = connected.wallet.features['solana:signTransaction'] as SignFeature | undefined;
  if (!feature || feature.version !== '1.0.0' ||
      typeof feature.signTransaction !== 'function')
    throw Error('WALLET_EXACT_SIGNING_UNSUPPORTED');
  if (await rpc('getGenesisHash', []) !== prepared.plan.review.genesisHash)
    throw Error('SIGNING_RPC_GENESIS_CHANGED');
  const height = await rpc('getBlockHeight', [{ commitment: 'confirmed' }]);
  const valid = await rpc('isBlockhashValid', [prepared.plan.review.blockhash,
    { commitment: 'confirmed' }]) as { value?: boolean };
  if (!Number.isSafeInteger(height) || Number(height) > prepared.simulation.lastValidBlockHeight ||
      valid?.value !== true) throw Error('REVIEWED_BLOCKHASH_EXPIRED');
  const account = await rpc('getAccountInfo', [prepared.plan.review.workOrder,
    { encoding: 'base64', commitment: 'finalized' }]) as { value?: unknown };
  if (!account || !('value' in account) || account.value !== null)
    throw Error('WORKORDER_CREATED_SINCE_REVIEW');
  if (!session.sameConnectedWallet(connected.wallet, connected.address, connected.generation))
    throw Error('WALLET_CHANGED_BEFORE_SIGNATURE');
  const response = await feature.signTransaction({
    transaction: Uint8Array.from(Buffer.from(prepared.plan.unsignedBase64, 'base64')),
    account: connected.account, chain: DEVNET_CHAIN,
  });
  if (!session.sameConnectedWallet(connected.wallet, connected.address, connected.generation))
    throw Error('WALLET_CHANGED_DURING_SIGNATURE');
  if (!Array.isArray(response) || response.length !== 1 ||
      !(response[0]?.signedTransaction instanceof Uint8Array))
    throw Error('WALLET_SIGNATURE_RESPONSE_INVALID');
  await verifyWalletSignedWorkOrder(prepared.plan, prepared.simulation,
    response[0].signedTransaction, new PublicKey(connected.address));
  // No send path, no persisted signature, no logging of bytes.
  return 'EXACT_SIGNATURE_VERIFIED_AND_DISCARDED';
}
