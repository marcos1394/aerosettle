import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useCopy } from './i18n.tsx';
import { DEVNET_MANIFEST } from '../config/devnet-manifest.ts';
import { PageHeader } from './ui.tsx';
import { useDevnetData } from './DevnetDataProvider.tsx';
import { apiBase, validatePage } from './index.ts';
import { stagingReadiness } from './readiness.ts';

export function DevnetReadOnlyApp() {
  const c = useCopy();
  const { catalog, ready, verification, reload } = useDevnetData();
  const [supplement, setSupplement] = useState<'VERIFYING' | 'VERIFIED' | 'UNAVAILABLE'>('VERIFYING');
  useEffect(() => {
    setSupplement('VERIFYING');
    if (!catalog || !ready) return;
    const controller = new AbortController();
    void Promise.all(['network', 'program'].map(async (kind) => {
      const response = await fetch(`${apiBase}/v1/${kind}`,
        { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw Error('STATUS_API_UNAVAILABLE');
      return validatePage(await response.json(), ready, catalog.provenance).data;
    })).then(([network, program]) => {
      if (!network || typeof network !== 'object' || !program || typeof program !== 'object')
        throw Error('STATUS_IDENTITY_INVALID');
      const n = network as Record<string, unknown>;
      const p = program as Record<string, unknown>;
      if (n.network !== DEVNET_MANIFEST.network || n.genesis_hash !== DEVNET_MANIFEST.genesis_hash ||
          n.status !== 'snapshot' ||
          p.program_id !== DEVNET_MANIFEST.program_id || p.idl_sha256 !== DEVNET_MANIFEST.idl_sha256 ||
          p.binary_sha256 !== catalog.provenance.binary_sha256 ||
          p.deployment_id !== catalog.provenance.deployment_id ||
          p.mint !== DEVNET_MANIFEST.token_mint) throw Error('STATUS_IDENTITY_INVALID');
      if (!controller.signal.aborted) setSupplement('VERIFIED');
    }).catch(() => { if (!controller.signal.aborted) setSupplement('UNAVAILABLE'); });
    return () => controller.abort();
  }, [catalog, ready]);
  const readiness = stagingReadiness(verification, Boolean(catalog));
  return <div className="devnet-status-page">
    <PageHeader title={c('Network status', 'Estado de la red')} />
    <section className="panel devnet-detail-panel" aria-live="polite">
      <div className="devnet-card-heading"><h2>Solana Devnet</h2>
        <span className={catalog ? 'devnet-indicator ready' : 'devnet-indicator'} /></div>
      <p>{c('This network uses tokens with no monetary value. You can review missions without sending a transaction.',
        'Esta red usa tokens sin valor monetario. Puedes revisar misiones sin enviar una transacción.')}</p>
      <div className="devnet-detail-grid">
        <div><small>RPC</small><strong>{readiness.RPC_VERIFIED ? c('Verified', 'Verificado') : c('Unavailable', 'No disponible')}</strong></div>
        <div><small>{c('Directory', 'Directorio')}</small><strong>{catalog ? c('Available', 'Disponible') : c('Unavailable', 'No disponible')}</strong></div>
        <div><small>{c('Last update', 'Última actualización')}</small><strong>{catalog ? new Date(catalog.provenance.generated_at).toLocaleString() : '—'}</strong></div>
        <div><small>{c('Next refresh due', 'Renovar antes de')}</small><strong>{catalog ? new Date(catalog.expiresAt).toLocaleString() : '—'}</strong></div>
      </div>
      <details className="data-sheet"><summary>{c('Technical details', 'Detalles técnicos')}</summary>
      <dl className="devnet-status-facts">
        <dt>Network</dt><dd>{DEVNET_MANIFEST.network}</dd>
        <dt>Genesis</dt><dd>{verification.genesis ?? 'UNVERIFIABLE'}</dd>
        <dt>Program ID</dt><dd>{DEVNET_MANIFEST.program_id}</dd>
        <dt>IDL SHA-256</dt><dd>{DEVNET_MANIFEST.idl_sha256}</dd>
        <dt>Manifest SHA-256</dt><dd>{DEVNET_MANIFEST.manifest_sha256}</dd>
        <dt>Mint SPL</dt><dd>{DEVNET_MANIFEST.token_mint}</dd>
        <dt>Snapshot SHA-256</dt><dd>{catalog?.snapshotSha ?? 'INSUFFICIENT_DATA'}</dd>
        <dt>Commitment</dt><dd>{catalog?.provenance.commitment ?? 'UNVERIFIABLE'}</dd>
        <dt>Slots</dt><dd>{catalog ? `${catalog.provenance.slot_min}–${catalog.provenance.slot_max}` : 'UNVERIFIABLE'}</dd>
        <dt>Observed</dt><dd>{(catalog?.provenance.generated_at ?? verification.observedAt) || 'UNVERIFIABLE'}</dd>
        <dt>Expires</dt><dd>{catalog?.expiresAt ?? 'UNVERIFIABLE'}</dd>
        <dt>Provenance</dt><dd>{catalog?.provenance.provenance ?? 'INSUFFICIENT_DATA'}</dd>
        <dt>Reason</dt><dd>{verification.reason}</dd>
        <dt>API</dt><dd>{catalog ? supplement : "—"}</dd>
      </dl></details>
      <div className="devnet-inline-actions"><button onClick={reload}>{c('Verify again', 'Verificar de nuevo')}</button>
        <Link className="button" to="/">{c('Back to marketplace', 'Volver al mercado')}</Link></div>
    </section>
  </div>;
}
