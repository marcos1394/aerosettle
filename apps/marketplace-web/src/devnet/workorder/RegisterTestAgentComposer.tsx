import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useCopy } from '../i18n.tsx';
import { useWalletIdentity } from '../wallet/WalletIdentity.tsx';
import { prepareAgentRegistration, type PreparedAgentRegistration } from './registerAgentOperation.ts';

const SOLFLARE_TEST_ACCOUNT = 'GdkPB1etGQZUFTseDJz1Z3ErowbR7iWzGijCBFSyJtLS';
const CON56_TEST_AGENT_ID = 'c55fec3473013391160487d36ad6dc5e06aec620b3f5bc8f1541b1120da0b984';
function freshId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),
    (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function RegisterTestAgentComposer() {
  const c = useCopy();
  const { snapshot } = useWalletIdentity();
  const [agentIdHex, setAgentIdHex] = useState(CON56_TEST_AGENT_ID);
  const [metadata, setMetadata] = useState(
    'CON-56 isolated Devnet test agent controlled by the Solflare test wallet');
  const [capabilities, setCapabilities] = useState('33');
  const [prepared, setPrepared] = useState<PreparedAgentRegistration>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const epoch = useRef(0);
  const lock = useRef(false);
  const address = snapshot.status === 'CONNECTED' ? snapshot.address : null;
  useEffect(() => {
    epoch.current++;
    setPrepared(undefined); setError('');
  }, [address, snapshot.walletId, snapshot.networkStatus,
    agentIdHex, metadata, capabilities]);
  async function simulate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || address !== SOLFLARE_TEST_ACCOUNT ||
        snapshot.networkStatus === 'WRONG_NETWORK') return;
    lock.current = true;
    const current = ++epoch.current;
    setBusy(true); setPrepared(undefined); setError('');
    try {
      const result = await prepareAgentRegistration({ owner: address,
        agentIdHex, metadata, capabilities });
      if (current === epoch.current) setPrepared(result);
    } catch (cause) {
      if (current === epoch.current)
        setError(cause instanceof Error ? cause.message : 'AGENT_REGISTRATION_UNAVAILABLE');
    } finally { lock.current = false; setBusy(false); }
  }
  return <section className="panel con56-review" aria-label="Register CON-56 Devnet test agent">
    <p className="eyebrow">CON-56 / TEST AGENT / SOLANA DEVNET</p>
    <h2>{c('Prepare a test agent', 'Preparar un agente de prueba')}</h2>
    <p>{c('The Solflare test account must own and sign for the AgentAccount before it can claim a WorkOrder. This form only builds and simulates registration. No registration transaction is sent.',
      'La cuenta de prueba Solflare debe poseer y firmar el AgentAccount antes de reclamar una WorkOrder. Este formulario solo construye y simula el registro. No se envía ninguna transacción.')}</p>
    <form className="con56-create-form" onSubmit={(event) => void simulate(event)}>
      <label>{c('Agent ID (32 bytes, hex)', 'ID de agente (32 bytes, hex)')}
        <input value={agentIdHex} readOnly /></label>
      <button type="button" onClick={() => setAgentIdHex(freshId())} disabled={busy}>
        {c('New test Agent ID', 'Nuevo ID de agente de prueba')}</button>
      <label>{c('Test agent metadata description', 'Descripción de metadatos del agente de prueba')}
        <textarea required maxLength={2000} value={metadata}
          onChange={(event) => setMetadata(event.target.value)} /></label>
      <label>{c('Capability bitmask', 'Máscara de capacidades')}
        <input value={capabilities} onChange={(event) => setCapabilities(event.target.value)} /></label>
      <p>{c('Approved Solflare test account', 'Cuenta de prueba Solflare aprobada')}: <code>{SOLFLARE_TEST_ACCOUNT}</code></p>
      <p>{c('Connected account', 'Cuenta conectada')}: <code>{address ?? 'WALLET_DISCONNECTED'}</code></p>
      <button type="submit" disabled={busy || address !== SOLFLARE_TEST_ACCOUNT ||
        snapshot.networkStatus === 'WRONG_NETWORK'}>
        {busy ? c('Verifying and simulating…', 'Verificando y simulando…') :
          c('Build and simulate agent registration', 'Construir y simular registro de agente')}</button>
    </form>
    {error && <p role="alert"><code>{error}</code></p>}
    {prepared && <div className="con56-simulation" role="status">
      <p>SIMULATED · {c('no signature or submission', 'sin firma ni envío')}</p>
      <dl className="con56-review-grid">{Object.entries({
        agentAccount: prepared.plan.review.agentAccount,
        agentIdHex: prepared.agentIdHex,
        ownerAndSigningAuthority: prepared.owner,
        capabilities: prepared.capabilities,
        metadataSha256: prepared.metadataSha256,
        feeLamports: prepared.simulation.feeLamports,
        rentLamports: prepared.simulation.rentLamports,
        maximumPayerDebitLamports: prepared.simulation.maxPayerDebitLamports,
        simulationSlot: prepared.simulation.simulationSlot,
        blockhash: prepared.plan.review.blockhash,
        lastValidBlockHeight: prepared.simulation.lastValidBlockHeight,
        messageSha256: prepared.plan.messageSha256,
        approvalSha256: prepared.plan.approvalSha256,
      }).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <h3>{c('Exact instruction accounts', 'Cuentas exactas de la instrucción')}</h3>
      <dl className="con56-review-grid">{prepared.plan.review.accounts.map((account, index) =>
        <div key={`${account.pubkey}:${index}`}><dt>{index + 1} · {account.isSigner ? 'SIGNER' : 'NON_SIGNER'} · {account.isWritable ? 'WRITABLE' : 'READ'}</dt>
          <dd>{account.pubkey}</dd></div>)}</dl>
      <p className="con56-no-sign">{c('The reviewed blockhash expires. This simulation does not authorize registration, signing or submission.',
        'El blockhash revisado caduca. Esta simulación no autoriza registro, firma ni envío.')}</p>
    </div>}
  </section>;
}
