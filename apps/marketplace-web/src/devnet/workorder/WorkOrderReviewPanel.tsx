import { useEffect, useRef, useState } from 'react';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import { createRpc } from '../../config/verify.ts';
import { useCopy } from '../i18n.tsx';
import { useDevnetData } from '../DevnetDataProvider.tsx';
import type { VerifiedWorkOrder } from '../catalog.ts';
import { useWalletIdentity } from '../wallet/WalletIdentity.tsx';
import { reviewWorkOrderPhase, WORKORDER_PHASES, type WorkOrderPhase } from './lifecycle.ts';
import { fetchLiveWorkOrder, type LiveWorkOrder } from './liveOrder.ts';
import { prepareFundOperation, type PreparedFundOperation } from './fundOperation.ts';

const RPC = createRpc(DEVNET_MANIFEST.rpc_endpoint);
function displayAmount(value: string, decimals: number): string {
  const amount = BigInt(value);
  const scale = 10n ** BigInt(decimals);
  const whole = amount / scale;
  const fraction = (amount % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

const labels: Record<WorkOrderPhase, [string, string]> = {
  CREATE: ['Create', 'Crear'], FUND: ['Fund', 'Depositar'],
  CLAIM: ['Claim', 'Reclamar'], SUBMIT: ['Submit', 'Presentar'],
  VERIFY: ['Verify', 'Verificar'], SETTLE: ['Settle', 'Liquidar'],
};

export function WorkOrderReviewPanel({ order, createOnly = false, preverifiedLive }:
  { order?: VerifiedWorkOrder; createOnly?: boolean; preverifiedLive?: LiveWorkOrder }) {
  const c = useCopy();
  const { snapshot } = useWalletIdentity();
  const { catalog, verification } = useDevnetData();
  const [phase, setPhase] = useState<WorkOrderPhase>(createOnly ? 'CREATE' : 'FUND');
  const [live, setLive] = useState<LiveWorkOrder>();
  const [liveError, setLiveError] = useState('');
  const [preparedFund, setPreparedFund] = useState<PreparedFundOperation>();
  const [fundError, setFundError] = useState('');
  const [fundBusy, setFundBusy] = useState(false);
  const fundEpoch = useRef(0);
  const fundLock = useRef(false);
  useEffect(() => {
    setLive(undefined); setLiveError('');
    if (!order || preverifiedLive || !catalog || verification.status !== 'VERIFIED') return;
    const controller = new AbortController();
    void fetchLiveWorkOrder(order, RPC, controller.signal)
      .then((value) => { if (!controller.signal.aborted) setLive(value); })
      .catch((cause) => { if (!controller.signal.aborted)
        setLiveError(cause instanceof Error ? cause.message : 'LIVE_RPC_UNAVAILABLE'); });
    return () => controller.abort();
  }, [order, preverifiedLive, catalog, verification.status]);
  const observed = preverifiedLive ?? live;
  const currentLive = observed && order &&
    observed.workOrderPda === order.work_order_account && observed.status === order.status ? observed : undefined;
  useEffect(() => {
    fundEpoch.current++;
    setPreparedFund(undefined); setFundError('');
  }, [phase, order?.work_order_account, order?.status, snapshot.address,
    snapshot.walletId, snapshot.networkStatus]);
  async function simulateFund() {
    if (fundLock.current || phase !== 'FUND' || !order || !currentLive ||
        order.status !== 'Draft' || snapshot.status !== 'CONNECTED' ||
        snapshot.address !== order.creator || snapshot.networkStatus === 'WRONG_NETWORK') return;
    fundLock.current = true;
    const epoch = ++fundEpoch.current;
    setFundBusy(true); setPreparedFund(undefined); setFundError('');
    try {
      const result = await prepareFundOperation(order.work_order_account, snapshot.address);
      if (epoch === fundEpoch.current) setPreparedFund(result);
    } catch (cause) {
      if (epoch === fundEpoch.current)
        setFundError(cause instanceof Error ? cause.message : 'FUND_SIMULATION_UNAVAILABLE');
    } finally { fundLock.current = false; setFundBusy(false); }
  }
  const review = reviewWorkOrderPhase({ phase, order, catalog, live: currentLive, wallet: snapshot,
    rpcIdentityVerified: verification.status === 'VERIFIED' });
  const rows: [string, string | null][] = [
    ['Network', review.network], ['Genesis', review.genesisHash],
    ['Program ID', review.programId], ['Approved IDL SHA-256', review.idlSha256],
    ['Instruction', review.phase], ['Signer', review.signer],
    ['Required authority', review.requiredAuthority], ['WorkOrder PDA', review.workOrderPda],
    ['Escrow account', currentLive?.escrowPda ?? review.escrowAccount], ['Mint', review.tokenMint],
    ['Token Program', review.tokenProgram],
    ['Amount (base units)', currentLive?.totalAmountBaseUnits ?? review.amountBaseUnits],
    ['Amount (display units)', currentLive ? displayAmount(currentLive.totalAmountBaseUnits,
      DEVNET_MANIFEST.token_decimals) : review.amountDisplayUnits],
    ['Estimated transaction fee', review.estimatedFeeLamports],
    ['Expected payout', currentLive?.expectedPayoutBaseUnits ?? review.expectedPayoutBaseUnits],
    ['Expected refund', currentLive?.expectedRefundBaseUnits ?? review.expectedRefundBaseUnits],
    ['Simulation result', review.simulationResult],
    ['Transaction integrity digest', review.transactionDigest],
  ];
  return <section className="panel con56-review" aria-label={c('WorkOrder operation review', 'Revisión de operación WorkOrder')}>
    <p className="eyebrow">CON-56 / SOLANA DEVNET</p>
    <h2>{c('WorkOrder lifecycle', 'Ciclo de WorkOrder')}</h2>
    <p>{c('Review the required role and evidence for each step. This preview cannot request a signature while the active wallet network and live economic terms remain unverified.',
      'Revisa el rol y la evidencia requerida para cada paso. Esta vista no puede pedir una firma mientras la red activa de la wallet y los términos económicos en vivo no estén verificados.')}</p>
    <p className="con56-test-notice">{c('Devnet only · test tokens with no real monetary value',
      'Solo Devnet · tokens de prueba sin valor monetario real')}</p>
    <div className="con56-phases" role="group" aria-label={c('WorkOrder steps', 'Pasos de WorkOrder')}>
      {(createOnly ? WORKORDER_PHASES.slice(0, 1) : WORKORDER_PHASES.slice(1)).map((step) =>
        <button type="button" key={step} aria-pressed={phase === step}
          onClick={() => setPhase(step)}>{c(...labels[step])}</button>)}
    </div>
    <p className="con56-gate" role="status">{c('Transaction state', 'Estado de transacción')}: <strong>{review.stage}</strong>
      {' · '}{c('Wallet network', 'Red de wallet')}: <strong>{snapshot.networkStatus}</strong></p>
    {order && <p>{c('Published WorkOrder state', 'Estado publicado de la orden')}: <strong>{order.status}</strong>
      {' · '}{c('Snapshot is advisory, not authorization', 'La instantánea es informativa, no autorización')}</p>}
    {order && <p role="status">{currentLive ? `LIVE_RPC_READ_ONLY · finalized slot ${currentLive.slot} · ${c('escrow balance', 'saldo escrow')}: ${currentLive.escrowBalanceBaseUnits ?? 'INSUFFICIENT_DATA'} base units` :
      liveError ? `${c('Live account unavailable', 'Cuenta en vivo no disponible')}: ${liveError}` :
        c('Checking finalized account terms…', 'Comprobando términos finalizados de la cuenta…')}</p>}
    <dl className="con56-review-grid">{rows.map(([label, value]) => <div key={label}>
      <dt>{label}</dt><dd>{value ?? 'INSUFFICIENT_DATA'}</dd>
    </div>)}</dl>
    <p><strong>{c('Blocking checks', 'Comprobaciones bloqueantes')}:</strong> {review.blockers.join(' · ')}</p>
    {phase === 'FUND' && order && <div className="con56-simulation">
      <button type="button" onClick={() => void simulateFund()}
        disabled={fundBusy || !currentLive || order.status !== 'Draft' ||
          snapshot.status !== 'CONNECTED' || snapshot.address !== order.creator ||
          snapshot.networkStatus === 'WRONG_NETWORK'}>
        {fundBusy ? c('Verifying and simulating FUND…', 'Verificando y simulando FUND…') :
          c('Build and simulate FUND on Devnet', 'Construir y simular FUND en Devnet')}</button>
      {fundError && <p role="alert">{c('FUND blocked', 'FUND bloqueado')}: <code>{fundError}</code></p>}
      {preparedFund && <>
        <p role="status">SIMULATED · {c('no signature or submission', 'sin firma ni envío')}</p>
        <dl className="con56-review-grid">{Object.entries({
          workOrderPda: preparedFund.plan.review.workOrder,
          escrowPda: preparedFund.plan.review.escrow,
          creatorTokenAccount: preparedFund.creatorTokenAccount,
          amountBaseUnits: preparedFund.amountBaseUnits,
          sourceBalanceBaseUnits: preparedFund.sourceBalanceBaseUnits,
          feeLamports: preparedFund.simulation.feeLamports,
          rentLamports: preparedFund.simulation.rentLamports,
          blockhash: preparedFund.plan.review.blockhash,
          lastValidBlockHeight: preparedFund.simulation.lastValidBlockHeight,
          simulationSlot: preparedFund.simulation.simulationSlot,
          messageSha256: preparedFund.plan.messageSha256,
          approvalSha256: preparedFund.plan.approvalSha256,
        }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <h4>{c('Exact instruction accounts', 'Cuentas exactas de la instrucción')}</h4>
        <dl className="con56-review-grid">{preparedFund.plan.review.accounts.map((account, index) =>
          <div key={`${account.pubkey}:${index}`}><dt>{index + 1} · {account.isSigner ? 'SIGNER' : 'NON_SIGNER'} · {account.isWritable ? 'WRITABLE' : 'READ'}</dt>
            <dd>{account.pubkey}</dd></div>)}</dl>
      </>}
    </div>}
    <p className="con56-no-sign">{c('Signing and submission are disabled. A finalized transaction and economic reconciliation require separate live RPC evidence.',
      'La firma y el envío están deshabilitados. Una transacción finalizada y la conciliación económica requieren evidencia RPC en vivo por separado.')}</p>
    {currentLive?.expectedPayoutBaseUnits && <p>{c('Payout and refund above follow on-chain policy terms; they are not observed settlement transfers.',
      'El pago y devolución anteriores siguen los términos on-chain; no son transferencias de liquidación observadas.')}</p>}
  </section>;
}
