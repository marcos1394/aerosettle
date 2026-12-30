import { useEffect, useRef, useState, type FormEvent } from 'react';
import { WalletConnect } from '../wallet/WalletConnect.tsx';
import { CAPABILITY_NAMES, shortAddress } from '../catalog.ts';
import { localDate, tokenUnits, unixDate } from './missionFields.ts';
import { useCopy } from '../i18n.tsx';
import { useWalletIdentity } from '../wallet/WalletIdentity.tsx';
import { prepareCreateOperation, type CreateOperationInput,
  type PreparedCreateOperation } from './createOperation.ts';

function freshId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),
    (byte) => byte.toString(16).padStart(2, '0')).join('');
}
function initial(): CreateOperationInput {
  const now = Math.floor(Date.now() / 60_000) * 60;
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
  const [reward, setReward] = useState('1');
  const evidence = [
    ['Telemetry', 'Telemetría'], ['GPS track', 'Ruta GPS'], ['Images', 'Imágenes'],
    ['Video', 'Video'], ['Sensors', 'Sensores'], ['AI result', 'Resultado de IA'],
    ['Device signature', 'Firma del dispositivo'], ['Start time', 'Hora de inicio'], ['End time', 'Hora de fin'],
  ] as const;
  function options(field: 'requiredCapabilities' | 'evidenceRequirements',
    names: readonly (readonly [string, string])[]) {
    return <div className="choice-tags">{names.map(([en, es], index) => {
      const mask = Number(form[field]);
      const bit = 1 << index;
      return <button type="button" key={en} aria-pressed={Boolean(mask & bit)}
        onClick={() => edit(field, String(mask ^ bit))}>{mask & bit ? '✓ ' : ''}{c(en, es)}</button>;
    })}</div>;
  }
  const datesValid = Number(form.executionDeadlineUnix) > 0 &&
    Number(form.executionDeadlineUnix) < Number(form.verificationDeadlineUnix);
  return <section className="panel con56-review" aria-label={c('Mission details', 'Detalles de misión')}>
    <form className="con56-create-form" onSubmit={(event) => void simulate(event)}>
      <label>{c('What should the agent deliver?', '¿Qué debe entregar el agente?')}
        <textarea required maxLength={2000} value={form.workManifest}
          placeholder={c('Inspect the site and deliver geotagged images and a GPS track.',
            'Inspeccionar el terreno y entregar imágenes geolocalizadas y una ruta GPS.')}
          onChange={(event) => edit('workManifest', event.target.value)} /></label>
      <label>{c('Fixed reward · SPL', 'Recompensa fija · SPL')}
        <input required inputMode="decimal" maxLength={9} value={reward}
          aria-invalid={!form.amountBaseUnits}
          onChange={event => { setReward(event.target.value); edit('amountBaseUnits', tokenUnits(event.target.value)); }} />
        {!form.amountBaseUnits && <span role="alert">{c('Enter 0.000001 to 10 SPL.', 'Ingresa entre 0,000001 y 10 SPL.')}</span>}
      </label>
      <div className="split-controls">
        <label>{c('Delivery by', 'Entrega hasta')}
          <input type="datetime-local" required value={localDate(form.executionDeadlineUnix)}
            onChange={event => edit('executionDeadlineUnix', unixDate(event.target.value))} /></label>
        <label>{c('Review by', 'Revisión hasta')}
          <input type="datetime-local" required value={localDate(form.verificationDeadlineUnix)}
            onChange={event => edit('verificationDeadlineUnix', unixDate(event.target.value))} /></label>
      </div>
      {!datesValid && <span role="alert">{c('Review must follow delivery.', 'La revisión debe ser posterior a la entrega.')}</span>}
      <details><summary>{c('Required skills', 'Capacidades requeridas')} · {CAPABILITY_NAMES.filter((_, i) => Number(form.requiredCapabilities) & (1 << i)).map(pair => c(pair[0], pair[1])).join(', ')}</summary>
        {options('requiredCapabilities', CAPABILITY_NAMES)}</details>
      <details><summary>{c('Delivery evidence', 'Evidencia de entrega')} · {evidence.filter((_, i) => Number(form.evidenceRequirements) & (1 << i)).map(pair => c(pair[0], pair[1])).join(', ')}</summary>
        {options('evidenceRequirements', evidence)}</details>
      <details><summary>{c('Verifier and mission ID', 'Verificador e identificador')}</summary>
        <label>{c('Verifier address', 'Dirección del verificador')}
          <input value={form.verifier} placeholder={c('Use my wallet', 'Usar mi wallet')}
            onChange={event => edit('verifier', event.target.value)} /></label>
        <label>{c('Mission ID', 'ID de misión')}<input value={form.workOrderIdHex} readOnly /></label>
        <button type="button" onClick={() => edit('workOrderIdHex', freshId())} disabled={busy}>
          {c('Generate new ID', 'Generar otro ID')}</button>
      </details>
      <div className="wallet-helper">
        <p>{address ? c('Creator', 'Creador') + ' · ' + shortAddress(address) :
          c('Connect your wallet to check the cost.', 'Conecta tu wallet para consultar el coste.')}</p>
        {!address && <WalletConnect />}
      </div>
      {address && <button className="market-cta" type="submit"
        disabled={busy || snapshot.networkStatus === 'WRONG_NETWORK' || !form.amountBaseUnits || !datesValid ||
          !Number(form.requiredCapabilities) || !Number(form.evidenceRequirements)}>
        {busy ? c('Checking costs…', 'Calculando costes…') : c('Review mission', 'Revisar misión')}</button>}
      <small>{c('Review only. No funds move and the mission is not published.', 'Solo revisión. No se mueven fondos ni se publica la misión.')}</small>
    </form>
    {error && <p className="con56-gate" role="alert">{c('Unable to prepare mission', 'No se pudo preparar la misión')}: <code>{error}</code></p>}
    {prepared && <div role="status" className="con56-simulation">
      <h3>{c('Mission summary', 'Resumen de la misión')}</h3>
      <p>{c('Reward', 'Recompensa')} · {reward} SPL</p>
      <p>{c('Estimated fee', 'Comisión estimada')} · {prepared.simulation.feeLamports} lamports</p>
      <p>{c('Account rent', 'Reserva de cuenta')} · {prepared.simulation.rentLamports} lamports</p>
      <p>{c('Simulation passed. Nothing has been sent.', 'Simulación correcta. No se ha enviado nada.')}</p>
      <details className="data-sheet"><summary>{c('Transaction details', 'Detalles de la transacción')}</summary>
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
      </details>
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
