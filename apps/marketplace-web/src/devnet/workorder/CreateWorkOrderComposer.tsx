import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useCopy } from '../i18n.tsx';
import { useWalletIdentity } from '../wallet/WalletIdentity.tsx';
import { prepareCreateOperation, type CreateOperationInput,
  type PreparedCreateOperation } from './createOperation.ts';

function freshId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),
    (byte) => byte.toString(16).padStart(2, '0')).join('');
}
function initial(): CreateOperationInput {
  const now = Math.floor(Date.now() / 1000);
  return { creator: '', verifier: '', workOrderIdHex: freshId(),
    workManifest: '', amountBaseUnits: '1000000', requiredCapabilities: '33',
    evidenceRequirements: '71', executionDeadlineUnix: String(now + 7 * 86_400),
    verificationDeadlineUnix: String(now + 8 * 86_400) };
}

export function CreateWorkOrderComposer() {
  const c = useCopy();
  const { session, snapshot } = useWalletIdentity();
  const [form, setForm] = useState(initial);
  const [prepared, setPrepared] = useState<PreparedCreateOperation>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [signatureApproved, setSignatureApproved] = useState(false);
  const [signatureStatus, setSignatureStatus] = useState('');
  const [signatureBusy, setSignatureBusy] = useState(false);
  const locked = useRef(false);
  const signatureLock = useRef(false);
  const epoch = useRef(0);
  const address = snapshot.status === 'CONNECTED' ? snapshot.address : null;
  useEffect(() => {
    epoch.current++;
    setPrepared(undefined);
    setError('');
    setSignatureApproved(false); setSignatureStatus('');
  }, [address, snapshot.networkStatus, snapshot.walletId]);
  function edit<K extends keyof CreateOperationInput>(key: K, value: CreateOperationInput[K]) {
    epoch.current++;
    setPrepared(undefined);
    setError('');
    setSignatureApproved(false); setSignatureStatus('');
    setForm((current) => ({ ...current, [key]: value }));
  }
  async function simulate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current || !address || snapshot.networkStatus === 'WRONG_NETWORK') return;
    locked.current = true;
    const currentEpoch = ++epoch.current;
    setBusy(true); setPrepared(undefined); setError('');
    setSignatureApproved(false); setSignatureStatus('');
    try {
      const result = await prepareCreateOperation({ ...form,
        creator: address, verifier: form.verifier.trim() || address });
      if (currentEpoch !== epoch.current) return;
      setPrepared(result);
    } catch (cause) {
      if (currentEpoch === epoch.current)
        setError(cause instanceof Error ? cause.message : 'DEVNET_SIMULATION_UNAVAILABLE');
    } finally { locked.current = false; setBusy(false); }
  }
  async function proveLocalSignature() {
    if (!import.meta.env.DEV || signatureLock.current || !signatureApproved ||
        !prepared || !address || snapshot.networkStatus === 'WRONG_NETWORK') return;
    signatureLock.current = true;
    const currentEpoch = epoch.current;
    setSignatureBusy(true); setSignatureStatus('');
    try {
      const { signCreateThenDiscard } = await import('./localCreateSignature.ts');
      const outcome = await signCreateThenDiscard(session, prepared);
      if (currentEpoch === epoch.current) setSignatureStatus(outcome);
    } catch (cause) {
      if (currentEpoch === epoch.current)
        setSignatureStatus(`NO_SEND: ${cause instanceof Error ? cause.message : 'SIGNATURE_REJECTED'}`);
    } finally {
      signatureLock.current = false;
      setSignatureBusy(false);
      setSignatureApproved(false);
    }
  }
  const fields: [keyof CreateOperationInput, string, string][] = [
    ['verifier', 'Verifier public key (blank = connected account)', 'text'],
    ['amountBaseUnits', 'Test token amount in base units (6 decimals)', 'text'],
    ['requiredCapabilities', 'Required capability bitmask', 'text'],
    ['evidenceRequirements', 'Evidence requirement bitmask', 'text'],
    ['executionDeadlineUnix', 'Execution deadline, Unix seconds', 'text'],
    ['verificationDeadlineUnix', 'Verification deadline, Unix seconds', 'text'],
  ];
  return <section className="panel con56-review" aria-label="Create WorkOrder on Devnet">
    <p className="eyebrow">CON-56 / LIVE DEVNET PREPARATION</p>
    <h2>{c('Construct and simulate CREATE', 'Construir y simular CREATE')}</h2>
    <p>{c('This is the actual marketplace flow. It verifies the approved program, mint, ProtocolConfig and IDL against Devnet before building the exact unsigned Anchor message. No wallet signature or transaction is requested at this stage.',
      'Este es el flujo real del mercado. Verifica programa, mint, ProtocolConfig e IDL aprobados contra Devnet antes de construir el mensaje Anchor exacto sin firma. Esta etapa no solicita firma ni envía transacciones.')}</p>
    <form className="con56-create-form" onSubmit={(event) => void simulate(event)}>
      <label>WorkOrder ID (hex, 32 bytes)<input value={form.workOrderIdHex} readOnly /></label>
      <button type="button" onClick={() => edit('workOrderIdHex', freshId())} disabled={busy}>
        {c('New WorkOrder ID', 'Nuevo ID de WorkOrder')}</button>
      <label>{c('Work manifest description', 'Descripción del manifiesto de trabajo')}
        <textarea required maxLength={2000} value={form.workManifest}
          onChange={(event) => edit('workManifest', event.target.value)} /></label>
      {fields.map(([key, label, type]) => <label key={key}>{label}
        <input type={type} value={form[key]}
          onChange={(event) => edit(key, event.target.value)} /></label>)}
      <p>{c('Creator and fee payer', 'Creador y pagador')}: <code>{address ?? 'WALLET_DISCONNECTED'}</code></p>
      <button type="submit" disabled={!address || busy || snapshot.networkStatus === 'WRONG_NETWORK'}>
        {busy ? c('Verifying and simulating…', 'Verificando y simulando…') :
          c('Build and simulate on Devnet', 'Construir y simular en Devnet')}</button>
    </form>
    {error && <p className="con56-gate" role="alert">{c('Preparation failed closed', 'Preparación bloqueada')}: <code>{error}</code></p>}
    {prepared && <div role="status" className="con56-simulation">
      <h3>{c('Exact unsigned transaction simulated', 'Transacción exacta sin firma simulada')}</h3>
      <dl className="con56-review-grid">
        {Object.entries({
          network: 'solana:devnet', programId: prepared.plan.review.programId,
          instruction: 'CREATE', creator: prepared.plan.review.feePayer,
          verifier: prepared.verifier, workOrderPda: prepared.plan.review.workOrder,
          escrowPda: prepared.plan.review.escrow, mint: prepared.plan.review.tokenMint,
          tokenProgram: prepared.plan.review.tokenProgram,
          amountBaseUnits: prepared.amountBaseUnits,
          manifestSha256: prepared.manifestSha256,
          blockhash: prepared.plan.review.blockhash,
          lastValidBlockHeight: prepared.simulation.lastValidBlockHeight,
          feeLamports: prepared.simulation.feeLamports,
          rentLamports: prepared.simulation.rentLamports,
          simulationSlot: prepared.simulation.simulationSlot,
          messageSha256: prepared.plan.messageSha256,
          approvalSha256: prepared.plan.approvalSha256,
        }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <h4>{c('Exact instruction accounts', 'Cuentas exactas de la instrucción')}</h4>
      <dl className="con56-review-grid">{prepared.plan.review.accounts.map((account, index) =>
        <div key={`${account.pubkey}:${index}`}><dt>{index + 1} · {account.isSigner ? 'SIGNER' : 'NON_SIGNER'} · {account.isWritable ? 'WRITABLE' : 'READ'}</dt>
          <dd>{account.pubkey}</dd></div>)}</dl>
      <p className="con56-no-sign">{c('SIMULATED only. This blockhash expires. No signature, submission, finalized state or economic reconciliation is implied.',
        'Solo SIMULATED. Este blockhash caduca. No implica firma, envío, finalización ni conciliación económica.')}</p>
      {import.meta.env.DEV && <div className="con56-local-signature">
        <p>{c('Local marketplace test only: request one wallet signature for this exact CREATE message, verify it and discard it. There is no broadcast path. The public Devnet build excludes this control.',
          'Prueba local del marketplace: solicita una firma para este mensaje CREATE exacto, la verifica y la descarta. No existe ruta de envío. El build público Devnet excluye este control.')}</p>
        <label><input type="checkbox" checked={signatureApproved}
          onChange={(event) => setSignatureApproved(event.target.checked)} />
          {c('I approve only the exact message SHA-256 shown above for a signature without submission.',
            'Apruebo solo el mensaje SHA-256 exacto mostrado arriba para firmar sin enviar.')}</label>
        <button type="button" disabled={!signatureApproved || signatureBusy ||
          snapshot.status !== 'CONNECTED' || address !== prepared.plan.review.feePayer}
          onClick={() => void proveLocalSignature()}>
          {signatureBusy ? c('Checking wallet response…', 'Comprobando respuesta de wallet…') :
            c('Sign exact message, then discard', 'Firmar mensaje exacto y descartar')}</button>
        {signatureStatus && <p role="status"><code>{signatureStatus}</code></p>}
      </div>}
    </div>}
  </section>;
}
