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
import { prepareClaimOperation, type PreparedClaimOperation } from './claimOperation.ts';
import { prepareSubmitOperation, type PreparedSubmitOperation } from './submitOperation.ts';
import { prepareVerifyOperation, type PreparedVerifyOperation } from './verifyOperation.ts';
import { prepareSettleOperation, type PreparedSettleOperation } from './settleOperation.ts';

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
  const [agentIdHex, setAgentIdHex] = useState('');
  const [preparedClaim, setPreparedClaim] = useState<PreparedClaimOperation>();
  const [claimError, setClaimError] = useState('');
  const [claimBusy, setClaimBusy] = useState(false);
  const [submitFields, setSubmitFields] = useState({ receipt: '', manifest: '',
    evidence: '0', started: '', ended: '' });
  const [preparedSubmit, setPreparedSubmit] = useState<PreparedSubmitOperation>();
  const [submitError, setSubmitError] = useState('');
  const [submitBusy, setSubmitBusy] = useState(false);
  const [verificationStatus, setVerificationStatus] = useState<'Accepted' | 'Rejected'>('Accepted');
  const [completionBps, setCompletionBps] = useState('10000');
  const [preparedVerify, setPreparedVerify] = useState<PreparedVerifyOperation>();
  const [verifyError, setVerifyError] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [preparedSettle, setPreparedSettle] = useState<PreparedSettleOperation>();
  const [settleError, setSettleError] = useState('');
  const [settleBusy, setSettleBusy] = useState(false);
  const fundEpoch = useRef(0);
  const fundLock = useRef(false);
  const claimEpoch = useRef(0);
  const claimLock = useRef(false);
  const submitEpoch = useRef(0);
  const submitLock = useRef(false);
  const verifyEpoch = useRef(0);
  const verifyLock = useRef(false);
  const settleEpoch = useRef(0);
  const settleLock = useRef(false);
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
    claimEpoch.current++;
    setPreparedClaim(undefined); setClaimError('');
    submitEpoch.current++;
    setPreparedSubmit(undefined); setSubmitError('');
    verifyEpoch.current++;
    setPreparedVerify(undefined); setVerifyError('');
    settleEpoch.current++;
    setPreparedSettle(undefined); setSettleError('');
  }, [phase, order?.work_order_account, order?.status, snapshot.address,
    snapshot.walletId, snapshot.networkStatus]);
  useEffect(() => {
    claimEpoch.current++;
    setPreparedClaim(undefined); setClaimError('');
  }, [agentIdHex]);
  useEffect(() => {
    submitEpoch.current++;
    setPreparedSubmit(undefined); setSubmitError('');
  }, [submitFields]);
  useEffect(() => {
    verifyEpoch.current++;
    setPreparedVerify(undefined); setVerifyError('');
  }, [verificationStatus, completionBps]);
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
  async function simulateClaim() {
    if (claimLock.current || phase !== 'CLAIM' || !order || !currentLive ||
        order.status !== 'Open' || snapshot.status !== 'CONNECTED' ||
        !snapshot.address || snapshot.networkStatus === 'WRONG_NETWORK' ||
        !/^[a-f0-9]{64}$/.test(agentIdHex)) return;
    claimLock.current = true;
    const epoch = ++claimEpoch.current;
    setClaimBusy(true); setPreparedClaim(undefined); setClaimError('');
    try {
      const result = await prepareClaimOperation(order.work_order_account,
        agentIdHex, snapshot.address);
      if (epoch === claimEpoch.current) setPreparedClaim(result);
    } catch (cause) {
      if (epoch === claimEpoch.current)
        setClaimError(cause instanceof Error ? cause.message : 'CLAIM_SIMULATION_UNAVAILABLE');
    } finally { claimLock.current = false; setClaimBusy(false); }
  }
  async function simulateSubmit() {
    if (submitLock.current || phase !== 'SUBMIT' || !order || !currentLive ||
        order.status !== 'Claimed' || snapshot.status !== 'CONNECTED' ||
        !snapshot.address || snapshot.networkStatus === 'WRONG_NETWORK' ||
        !/^[a-f0-9]{64}$/.test(agentIdHex)) return;
    submitLock.current = true;
    const epoch = ++submitEpoch.current;
    setSubmitBusy(true); setPreparedSubmit(undefined); setSubmitError('');
    try {
      const result = await prepareSubmitOperation({
        workOrderAddress: order.work_order_account, agentIdHex,
        walletAddress: snapshot.address,
        executionReceipt: submitFields.receipt,
        evidenceManifest: submitFields.manifest,
        providedEvidence: submitFields.evidence,
        executionStartedAtUnix: submitFields.started,
        executionEndedAtUnix: submitFields.ended,
      });
      if (epoch === submitEpoch.current) setPreparedSubmit(result);
    } catch (cause) {
      if (epoch === submitEpoch.current)
        setSubmitError(cause instanceof Error ? cause.message : 'SUBMIT_SIMULATION_UNAVAILABLE');
    } finally { submitLock.current = false; setSubmitBusy(false); }
  }
  async function simulateVerify() {
    if (verifyLock.current || phase !== 'VERIFY' || !order || !currentLive ||
        order.status !== 'Submitted' || snapshot.status !== 'CONNECTED' ||
        !snapshot.address || snapshot.address !== currentLive.verifier ||
        snapshot.networkStatus === 'WRONG_NETWORK') return;
    verifyLock.current = true;
    const epoch = ++verifyEpoch.current;
    setVerifyBusy(true); setPreparedVerify(undefined); setVerifyError('');
    try {
      const result = await prepareVerifyOperation(order.work_order_account,
        snapshot.address, verificationStatus, Number(completionBps));
      if (epoch === verifyEpoch.current) setPreparedVerify(result);
    } catch (cause) {
      if (epoch === verifyEpoch.current)
        setVerifyError(cause instanceof Error ? cause.message : 'VERIFY_SIMULATION_UNAVAILABLE');
    } finally { verifyLock.current = false; setVerifyBusy(false); }
  }
  async function simulateSettle() {
    if (settleLock.current || phase !== 'SETTLE' || !order || !currentLive ||
        order.status !== 'Verified' || snapshot.status !== 'CONNECTED' ||
        !snapshot.address || snapshot.networkStatus === 'WRONG_NETWORK') return;
    settleLock.current = true;
    const epoch = ++settleEpoch.current;
    setSettleBusy(true); setPreparedSettle(undefined); setSettleError('');
    try {
      const result = await prepareSettleOperation(order.work_order_account, snapshot.address);
      if (epoch === settleEpoch.current) setPreparedSettle(result);
    } catch (cause) {
      if (epoch === settleEpoch.current)
        setSettleError(cause instanceof Error ? cause.message : 'SETTLE_SIMULATION_UNAVAILABLE');
    } finally { settleLock.current = false; setSettleBusy(false); }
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
    {phase === 'CLAIM' && order && <div className="con56-simulation">
      <label htmlFor="con56-agent-id">{c('Registered Agent ID (64 hex characters)',
        'ID de agente registrado (64 caracteres hexadecimales)')}</label>
      <input id="con56-agent-id" value={agentIdHex} autoComplete="off" spellCheck={false}
        onChange={(event) => setAgentIdHex(event.target.value.trim().toLowerCase())}
        placeholder="64-character agent ID" maxLength={64} />
      <button type="button" onClick={() => void simulateClaim()}
        disabled={claimBusy || !currentLive || order.status !== 'Open' ||
          snapshot.status !== 'CONNECTED' || snapshot.networkStatus === 'WRONG_NETWORK' ||
          !/^[a-f0-9]{64}$/.test(agentIdHex)}>
        {claimBusy ? c('Verifying and simulating CLAIM…', 'Verificando y simulando CLAIM…') :
          c('Build and simulate CLAIM on Devnet', 'Construir y simular CLAIM en Devnet')}</button>
      {claimError && <p role="alert">{c('CLAIM blocked', 'CLAIM bloqueado')}: <code>{claimError}</code></p>}
      {preparedClaim && <>
        <p role="status">SIMULATED · LIVE_RPC_READ_ONLY · {c('no signature or submission',
          'sin firma ni envío')}</p>
        <dl className="con56-review-grid">{Object.entries({
          agentAccount: preparedClaim.agent.account,
          agentOwnerAndFrozenBeneficiary: preparedClaim.beneficiary,
          signingAuthority: preparedClaim.agent.signingAuthority,
          agentCapabilities: preparedClaim.agent.capabilities.toString(),
          workOrderPda: preparedClaim.plan.review.workOrder,
          escrowPda: preparedClaim.plan.review.escrow,
          feeLamports: preparedClaim.simulation.feeLamports,
          blockhash: preparedClaim.plan.review.blockhash,
          lastValidBlockHeight: preparedClaim.simulation.lastValidBlockHeight,
          simulationSlot: preparedClaim.simulation.simulationSlot,
          messageSha256: preparedClaim.plan.messageSha256,
          approvalSha256: preparedClaim.plan.approvalSha256,
        }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </>}
    </div>}
    {phase === 'SUBMIT' && order && <div className="con56-simulation">
      <p>{c('Execution details must describe real test work; these hashes are commitments, not proof of physical execution.',
        'Los detalles deben describir el trabajo de prueba realizado; los hashes son compromisos, no prueba de ejecución física.')}</p>
      <p>{c('On-chain claim time', 'Hora de reclamo on-chain')}: {currentLive?.claimedAtUnix ?? 'INSUFFICIENT_DATA'}</p>
      <label htmlFor="con56-submit-agent">{c('Registered Agent ID', 'ID de agente registrado')}</label>
      <input id="con56-submit-agent" value={agentIdHex} autoComplete="off" spellCheck={false}
        onChange={(event) => setAgentIdHex(event.target.value.trim().toLowerCase())}
        placeholder="64-character agent ID" maxLength={64} />
      {([
        ['receipt', 'Execution receipt text'], ['manifest', 'Evidence manifest text'],
        ['evidence', 'Provided evidence bitmask'], ['started', 'Execution start Unix seconds'],
        ['ended', 'Execution end Unix seconds'],
      ] as const).map(([key, label]) => <label key={key} htmlFor={`con56-submit-${key}`}>
        {label}<input id={`con56-submit-${key}`} value={submitFields[key]}
          autoComplete="off" spellCheck={false}
          onChange={(event) => setSubmitFields((current) => ({ ...current,
            [key]: event.target.value }))} /></label>)}
      <button type="button" onClick={() => void simulateSubmit()}
        disabled={submitBusy || !currentLive || order.status !== 'Claimed' ||
          snapshot.status !== 'CONNECTED' || snapshot.networkStatus === 'WRONG_NETWORK' ||
          !/^[a-f0-9]{64}$/.test(agentIdHex)}>
        {submitBusy ? c('Verifying and simulating SUBMIT…', 'Verificando y simulando SUBMIT…') :
          c('Build and simulate SUBMIT on Devnet', 'Construir y simular SUBMIT en Devnet')}</button>
      {submitError && <p role="alert">{c('SUBMIT blocked', 'SUBMIT bloqueado')}: <code>{submitError}</code></p>}
      {preparedSubmit && <>
        <p role="status">SIMULATED · {c('no signature or submission', 'sin firma ni envío')}</p>
        <dl className="con56-review-grid">{Object.entries({
          agentAccount: preparedSubmit.agent.account,
          frozenBeneficiary: preparedSubmit.claimedBeneficiary,
          signatureSequence: preparedSubmit.agent.nextSignatureSequence.toString(),
          executionReceiptSha256: preparedSubmit.receiptSha256,
          evidenceManifestSha256: preparedSubmit.evidenceSha256,
          providedEvidence: preparedSubmit.providedEvidence,
          feeLamports: preparedSubmit.simulation.feeLamports,
          blockhash: preparedSubmit.plan.review.blockhash,
          lastValidBlockHeight: preparedSubmit.simulation.lastValidBlockHeight,
          messageSha256: preparedSubmit.plan.messageSha256,
          approvalSha256: preparedSubmit.plan.approvalSha256,
        }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </>}
    </div>}
    {phase === 'VERIFY' && order && <div className="con56-simulation">
      <label htmlFor="con56-verify-status">{c('Verification decision', 'Decisión de verificación')}
        <select id="con56-verify-status" value={verificationStatus}
          onChange={(event) => {
            const value = event.target.value as 'Accepted' | 'Rejected';
            setVerificationStatus(value);
            if (value === 'Rejected') setCompletionBps('0');
          }}>
          <option value="Accepted">Accepted</option><option value="Rejected">Rejected</option>
        </select></label>
      <label htmlFor="con56-completion-bps">{c('Completion basis points', 'Puntos base de cumplimiento')}
        <input id="con56-completion-bps" value={completionBps} inputMode="numeric"
          onChange={(event) => setCompletionBps(event.target.value)} /></label>
      <button type="button" onClick={() => void simulateVerify()}
        disabled={verifyBusy || !currentLive || order.status !== 'Submitted' ||
          snapshot.status !== 'CONNECTED' || snapshot.address !== currentLive.verifier ||
          snapshot.networkStatus === 'WRONG_NETWORK'}>
        {verifyBusy ? c('Verifying and simulating VERIFY…', 'Verificando y simulando VERIFY…') :
          c('Build and simulate VERIFY on Devnet', 'Construir y simular VERIFY en Devnet')}</button>
      {verifyError && <p role="alert">{c('VERIFY blocked', 'VERIFY bloqueado')}: <code>{verifyError}</code></p>}
      {preparedVerify && <>
        <p role="status">SIMULATED · {c('no signature or submission', 'sin firma ni envío')}</p>
        <dl className="con56-review-grid">{Object.entries({
          verificationStatus: preparedVerify.verificationStatus,
          completionBps: preparedVerify.completionBps,
          verificationAttestationSha256: preparedVerify.attestationSha256,
          verifiedAtUnix: preparedVerify.verifiedAtUnix,
          feeLamports: preparedVerify.simulation.feeLamports,
          blockhash: preparedVerify.plan.review.blockhash,
          lastValidBlockHeight: preparedVerify.simulation.lastValidBlockHeight,
          messageSha256: preparedVerify.plan.messageSha256,
          approvalSha256: preparedVerify.plan.approvalSha256,
        }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </>}
    </div>}
    {phase === 'SETTLE' && order && <div className="con56-simulation">
      <button type="button" onClick={() => void simulateSettle()}
        disabled={settleBusy || !currentLive || order.status !== 'Verified' ||
          snapshot.status !== 'CONNECTED' || snapshot.networkStatus === 'WRONG_NETWORK'}>
        {settleBusy ? c('Verifying and simulating SETTLE…', 'Verificando y simulando SETTLE…') :
          c('Build and simulate SETTLE on Devnet', 'Construir y simular SETTLE en Devnet')}</button>
      {settleError && <p role="alert">{c('SETTLE blocked', 'SETTLE bloqueado')}: <code>{settleError}</code></p>}
      {preparedSettle && <>
        <p role="status">SIMULATED · {c('payout is not finalized', 'el pago no está finalizado')}</p>
        <dl className="con56-review-grid">{Object.entries({
          frozenBeneficiary: preparedSettle.frozenBeneficiary,
          operatorTokenAccount: preparedSettle.operatorTokenAccount,
          creatorRefundTokenAccount: preparedSettle.creatorRefundTokenAccount,
          escrowBalanceBaseUnits: preparedSettle.escrowBalanceBaseUnits,
          payoutBaseUnits: preparedSettle.payoutBaseUnits,
          refundBaseUnits: preparedSettle.refundBaseUnits,
          feeLamports: preparedSettle.simulation.feeLamports,
          blockhash: preparedSettle.plan.review.blockhash,
          lastValidBlockHeight: preparedSettle.simulation.lastValidBlockHeight,
          messageSha256: preparedSettle.plan.messageSha256,
          approvalSha256: preparedSettle.plan.approvalSha256,
        }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </>}
    </div>}
    <p className="con56-no-sign">{c('Signing and submission are disabled. A finalized transaction and economic reconciliation require separate live RPC evidence.',
      'La firma y el envío están deshabilitados. Una transacción finalizada y la conciliación económica requieren evidencia RPC en vivo por separado.')}</p>
    {currentLive?.expectedPayoutBaseUnits && <p>{c('Payout and refund above follow on-chain policy terms; they are not observed settlement transfers.',
      'El pago y devolución anteriores siguen los términos on-chain; no son transferencias de liquidación observadas.')}</p>}
  </section>;
}
