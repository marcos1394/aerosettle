import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useCopy } from '../i18n.tsx';
import { useWalletIdentity } from '../wallet/WalletIdentity.tsx';
import { prepareAgentRegistration, type PreparedAgentRegistration } from './registerAgentOperation.ts';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import { createRpc } from '../../config/verify.ts';
import { fetchLiveAgent } from './liveAgent.ts';

const SOLFLARE_TEST_ACCOUNT = 'GdkPB1etGQZUFTseDJz1Z3ErowbR7iWzGijCBFSyJtLS';
const CON56_TEST_AGENT_ID = 'c55fec3473013391160487d36ad6dc5e06aec620b3f5bc8f1541b1120da0b984';
const REGISTRATION_INTENT_ID = '2e4925d42be2e487b31422955cd7b12df5d115b68bf1d803a00a4cb2e98845fc';
const TEST_AGENT_PDA = '593a7fRnBPivgE3dGHK1quma3svgiRvUjCuL18HZ7J7w';
const TEST_AGENT_METADATA = 'CON-56 isolated Devnet test agent controlled by the Solflare test wallet';
function freshId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)),
    (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function RegisterTestAgentComposer() {
  const c = useCopy();
  const { session, snapshot } = useWalletIdentity();
  const [agentIdHex, setAgentIdHex] = useState(CON56_TEST_AGENT_ID);
  const [metadata, setMetadata] = useState(TEST_AGENT_METADATA);
  const [capabilities, setCapabilities] = useState('33');
  const [prepared, setPrepared] = useState<PreparedAgentRegistration>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [humanApproval, setHumanApproval] = useState(false);
  const [submissionBusy, setSubmissionBusy] = useState(false);
  const [submissionStatus, setSubmissionStatus] = useState('');
  const epoch = useRef(0);
  const lock = useRef(false);
  const submissionLock = useRef(false);
  const address = snapshot.status === 'CONNECTED' ? snapshot.address : null;
  useEffect(() => {
    epoch.current++;
    setPrepared(undefined); setError(''); setHumanApproval(false);
  }, [address, snapshot.walletId, snapshot.networkStatus,
    agentIdHex, metadata, capabilities]);
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    let active = true;
    void import('./localHumanSubmission.ts').then(async ({ recoverSubmittedAttempt }) => {
      const result = await recoverSubmittedAttempt(localStorage,
        createRpc(DEVNET_MANIFEST.rpc_endpoint));
      if (active && result?.phase === 'REGISTER_AGENT') {
        if (result.stage === 'FINALIZED') {
          const agent = await fetchLiveAgent(CON56_TEST_AGENT_ID,
            createRpc(DEVNET_MANIFEST.rpc_endpoint));
          if (agent.owner !== SOLFLARE_TEST_ACCOUNT ||
              agent.signingAuthority !== SOLFLARE_TEST_ACCOUNT ||
              agent.account !== TEST_AGENT_PDA || agent.capabilities !== 33n)
            throw Error('FINALIZED_AGENT_ACCOUNT_MISMATCH');
        }
        if (active) setSubmissionStatus(`${result.stage} · ${result.signature} · slot ${result.slot ?? 'PENDING'}`);
      }
    }).catch((cause) => {
      if (active) setSubmissionStatus(`RECOVERY_BLOCKED: ${cause instanceof Error ? cause.message : 'RPC_UNAVAILABLE'}`);
    });
    return () => { active = false; };
  }, []);
  function edit(next: () => void) {
    epoch.current++;
    setPrepared(undefined); setError(''); setHumanApproval(false);
    next();
  }
  async function checkSubmittedRegistration() {
    if (!import.meta.env.DEV) return;
    try {
      const { recoverSubmittedAttempt } = await import('./localHumanSubmission.ts');
      const result = await recoverSubmittedAttempt(localStorage,
        createRpc(DEVNET_MANIFEST.rpc_endpoint));
      if (!result || result.phase !== 'REGISTER_AGENT') {
        setSubmissionStatus('NO_REGISTRATION_ATTEMPT_TO_RECOVER'); return;
      }
      if (result.stage === 'FINALIZED') {
        const agent = await fetchLiveAgent(CON56_TEST_AGENT_ID,
          createRpc(DEVNET_MANIFEST.rpc_endpoint));
        if (agent.owner !== SOLFLARE_TEST_ACCOUNT ||
            agent.signingAuthority !== SOLFLARE_TEST_ACCOUNT ||
            agent.account !== TEST_AGENT_PDA || agent.capabilities !== 33n)
          throw Error('FINALIZED_AGENT_ACCOUNT_MISMATCH');
      }
      setSubmissionStatus(`${result.stage} · ${result.signature} · slot ${result.slot ?? 'PENDING'}`);
    } catch (cause) {
      setSubmissionStatus(`RECOVERY_BLOCKED: ${cause instanceof Error ? cause.message : 'RPC_UNAVAILABLE'}`);
    }
  }
  async function simulate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || submissionLock.current || address !== SOLFLARE_TEST_ACCOUNT ||
        snapshot.networkStatus === 'WRONG_NETWORK') return;
    lock.current = true;
    const current = ++epoch.current;
    setBusy(true); setHumanApproval(false); setPrepared(undefined); setError('');
    try {
      const result = await prepareAgentRegistration({ owner: address,
        agentIdHex, metadata, capabilities });
      if (current === epoch.current) setPrepared(result);
    } catch (cause) {
      if (current === epoch.current)
        setError(cause instanceof Error ? cause.message : 'AGENT_REGISTRATION_UNAVAILABLE');
    } finally { lock.current = false; setBusy(false); }
  }
  async function submitApprovedRegistration() {
    if (!import.meta.env.DEV || submissionLock.current || !prepared || !humanApproval ||
        import.meta.env.VITE_CON56_APPROVED_REGISTRATION_INTENT !== REGISTRATION_INTENT_ID ||
        address !== SOLFLARE_TEST_ACCOUNT || snapshot.networkStatus === 'WRONG_NETWORK' ||
        agentIdHex !== CON56_TEST_AGENT_ID || metadata !== TEST_AGENT_METADATA ||
        capabilities !== '33' || prepared.plan.review.agentAccount !== TEST_AGENT_PDA ||
        prepared.plan.instructionDataHex.length === 0) return;
    submissionLock.current = true;
    setSubmissionBusy(true); setSubmissionStatus('AWAITING_HUMAN_APPROVAL');
    const currentEpoch = epoch.current;
    try {
      const instructionBytes = Uint8Array.from(prepared.plan.instructionDataHex.match(/../g)!,
        (byte) => Number.parseInt(byte, 16));
      const instructionDigest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
        instructionBytes)), (byte) => byte.toString(16).padStart(2, '0')).join('');
      if (instructionDigest !== 'd266ed510f6c25a6b45f7fe5efe61fc143546b1e42bf7008ba3155f2b2c91bee')
        throw Error('REGISTRATION_INSTRUCTION_MISMATCH');
      if (!navigator.locks) throw Error('BROWSER_LOCK_UNAVAILABLE');
      const { submitHumanApprovedMessage } = await import('./localHumanSubmission.ts');
      const result = await navigator.locks.request('con56:devnet:registration',
        { ifAvailable: true }, async (guard) => {
          if (!guard) throw Error('ANOTHER_TAB_IS_SUBMITTING');
          return submitHumanApprovedMessage({ session, plan: prepared.plan,
            simulation: prepared.simulation, rpc: createRpc(DEVNET_MANIFEST.rpc_endpoint),
            storage: localStorage,
            approvedIntentId: import.meta.env.VITE_CON56_APPROVED_REGISTRATION_INTENT,
            requiredIntentId: REGISTRATION_INTENT_ID, maxPayerDebitLamports: 1_020_000,
            recheckLiveState: async () => {
              if (currentEpoch !== epoch.current) throw Error('REVIEWED_FORM_CHANGED');
              const fresh = await prepareAgentRegistration({ owner: SOLFLARE_TEST_ACCOUNT,
                agentIdHex, metadata, capabilities });
              if (fresh.plan.instructionDataHex !== prepared.plan.instructionDataHex ||
                  fresh.plan.review.agentAccount !== prepared.plan.review.agentAccount ||
                  fresh.simulation.maxPayerDebitLamports > 1_020_000 ||
                  fresh.owner !== prepared.owner || fresh.capabilities !== '33' ||
                  fresh.metadataSha256 !== prepared.metadataSha256)
                throw Error('REGISTRATION_CONTEXT_CHANGED');
              if (currentEpoch !== epoch.current) throw Error('REVIEWED_FORM_CHANGED');
            },
            onStage: (stage) => setSubmissionStatus(stage),
          });
        });
      setSubmissionStatus(`SUBMITTED · ${result.signature} · awaiting finalized RPC evidence`);
    } catch (cause) {
      setSubmissionStatus(`NO_AUTOMATIC_RETRY: ${cause instanceof Error ? cause.message : 'SUBMISSION_BLOCKED'}`);
    } finally {
      submissionLock.current = false; setSubmissionBusy(false); setHumanApproval(false);
    }
  }
  return <section className="panel con56-review" aria-label="Register CON-56 Devnet test agent">
    <p className="eyebrow">CON-56 / TEST AGENT / SOLANA DEVNET</p>
    <h2>{c('Prepare a test agent', 'Preparar un agente de prueba')}</h2>
    <p>{c('The Solflare test account must own and sign for the AgentAccount before it can claim a WorkOrder. This form only builds and simulates registration. No registration transaction is sent.',
      'La cuenta de prueba Solflare debe poseer y firmar el AgentAccount antes de reclamar una WorkOrder. Este formulario solo construye y simula el registro. No se envía ninguna transacción.')}</p>
    <form className="con56-create-form" onSubmit={(event) => void simulate(event)}>
      <label>{c('Agent ID (32 bytes, hex)', 'ID de agente (32 bytes, hex)')}
        <input value={agentIdHex} readOnly /></label>
      <button type="button" onClick={() => edit(() => setAgentIdHex(freshId()))} disabled={busy}>
        {c('New test Agent ID', 'Nuevo ID de agente de prueba')}</button>
      <label>{c('Test agent metadata description', 'Descripción de metadatos del agente de prueba')}
        <textarea required maxLength={2000} value={metadata}
          onChange={(event) => edit(() => setMetadata(event.target.value))} /></label>
      <label>{c('Capability bitmask', 'Máscara de capacidades')}
        <input value={capabilities} onChange={(event) => edit(() => setCapabilities(event.target.value))} /></label>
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
      {import.meta.env.DEV && <div className="con56-local-signature">
        <p>{c('Local marketplace transaction gate. A separate exact intent approval must be configured before this control can request a Solflare signature. This control is absent from the public build.',
          'Gate transaccional del marketplace local. Debe configurarse una aprobación separada de la intención exacta antes de pedir firma en Solflare. Este control no aparece en el build público.')}</p>
        <p>{c('Registration intent ID', 'ID de intención de registro')}: <code>{REGISTRATION_INTENT_ID}</code></p>
        <label><input type="checkbox" checked={humanApproval}
          onChange={(event) => setHumanApproval(event.target.checked)} />
          {c('I reviewed this exact fresh message, fee/rent cap and test agent; I authorize one wallet signature and Devnet submission.',
            'Revisé este mensaje exacto vigente, límite de fee/rent y agente de prueba; autorizo una firma y un envío a Devnet.')}</label>
        <button type="button" onClick={() => void submitApprovedRegistration()}
          disabled={!humanApproval || submissionBusy ||
            import.meta.env.VITE_CON56_APPROVED_REGISTRATION_INTENT !== REGISTRATION_INTENT_ID ||
            address !== SOLFLARE_TEST_ACCOUNT || agentIdHex !== CON56_TEST_AGENT_ID ||
            metadata !== TEST_AGENT_METADATA || capabilities !== '33'}>
          {submissionBusy ? c('Waiting for wallet or RPC…', 'Esperando wallet o RPC…') :
            c('Sign and submit exact registration', 'Firmar y enviar registro exacto')}</button>
      </div>}
    </div>}
    {submissionStatus && <p role="status"><code>{submissionStatus}</code></p>}
    {import.meta.env.DEV && submissionStatus && <button type="button"
      onClick={() => void checkSubmittedRegistration()}>
      {c('Check finalized registration', 'Comprobar registro finalizado')}</button>}
  </section>;
}
