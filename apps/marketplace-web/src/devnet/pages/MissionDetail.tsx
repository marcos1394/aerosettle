import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { useCopy } from '../i18n.tsx';
import { Icon } from '../ui.tsx';
import { useDevnetData } from '../DevnetDataProvider.tsx';
import { explorerUrl, parseWorkOrder, type VerifiedWorkOrder } from '../catalog.ts';
import { fetchRecord } from '../index.ts';
import { Address, CapabilityChips, CatalogNotice, RecordStatus } from './common.tsx';
import Settlements from './Settlements.tsx';
import { WorkOrderReviewPanel } from '../workorder/WorkOrderReviewPanel.tsx';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import { createRpc } from '../../config/verify.ts';
import { fetchDirectWorkOrder, type LiveWorkOrder } from '../workorder/liveOrder.ts';

const RPC = createRpc(DEVNET_MANIFEST.rpc_endpoint);

export default function MissionDetail() {
  const c = useCopy();
  const { pubkey = '' } = useParams();
  const { catalog, ready } = useDevnetData();
  const [record, setRecord] = useState<VerifiedWorkOrder>();
  const [live, setLive] = useState<LiveWorkOrder>();
  const [error, setError] = useState('');
  useEffect(() => {
    setRecord(undefined); setLive(undefined); setError('');
    const controller = new AbortController();
    void fetchDirectWorkOrder(pubkey, RPC, controller.signal)
      .then(async ({ order, live: observed }) => {
        const listed = catalog?.workorders.find((item) => item.work_order_account === pubkey);
        if (listed && ready) {
          const row = await fetchRecord('workorders', pubkey, ready,
            catalog!.provenance, fetch, controller.signal);
          const detail = parseWorkOrder(row);
          if (JSON.stringify(detail) !== JSON.stringify(listed)) throw Error('DETAIL_LIST_MISMATCH');
          // A published snapshot can precede a finalized state transition.
          if (detail.work_order_id !== order.work_order_id || detail.creator !== order.creator ||
              detail.protocol_config !== order.protocol_config ||
              detail.token_mint !== order.token_mint ||
              detail.token_program !== order.token_program ||
              detail.required_capabilities !== order.required_capabilities)
            throw Error('SNAPSHOT_LIVE_IDENTITY_MISMATCH');
        }
        if (!controller.signal.aborted) { setRecord(order); setLive(observed); }
      }).catch((cause) => { if (!controller.signal.aborted)
        setError(cause instanceof Error ? cause.message : 'DETAIL_UNAVAILABLE'); });
    return () => controller.abort();
  }, [catalog, ready, pubkey]);
  return <div className="devnet-workspace-page">
    <Link className="back-link" to="/app/missions">← {c('Missions', 'Misiones')}</Link>
    <CatalogNotice />
    <>
      {!record && <div className="devnet-unavailable" role="status"><Icon name="missions" /><div>
        <h2>{error ? c('Record unavailable', 'Registro no disponible') : c('Verifying WorkOrder detail…', 'Verificando detalle de la orden…')}</h2>
        {error && <p>{error}</p>}<Link to="/app/missions">{c('All missions', 'Todas las misiones')}</Link>
      </div></div>}
      {record?.work_order_account === pubkey && <article className="panel devnet-detail-panel">
        <div className="detail-banner">
          <div><h1>{c('Mission', 'Misión')} {record.work_order_account.slice(0,5)}</h1><Address value={record.work_order_account}/></div>
          <RecordStatus value={record.status}/></div>
        <CapabilityChips mask={record.required_capabilities}/>
        <div className="devnet-detail-grid">
          <div><small>{c('Creator', 'Creador')}</small><Address value={record.creator} full /></div>
          <div><small>{c('Assigned agent', 'Agente asignado')}</small>{live?.claimedAgent ?
            <Link to={'/app/agents/' + live.claimedAgent}><Address value={live.claimedAgent} /> ↗</Link> : '—'}</div>
        </div>
        <details className="data-sheet"><summary>{c('On-chain details', 'Datos en Solana')}</summary>
        <div className="devnet-detail-grid">
          <div><small>WorkOrder PDA</small><Address value={record.work_order_account} full /></div>
          <div><small>WorkOrder ID</small><code>{record.work_order_id}</code></div>
          <div><small>{c('Status', 'Estado')}</small><strong>{record.status}</strong></div>
          <div><small>{c('Open flag', 'Marca abierta')}</small><strong>{String(record.is_open)}</strong></div>
          <div><small>{c('Creator', 'Creador')}</small><Address value={record.creator} full /></div>
          <div><small>ProtocolConfig</small><Address value={record.protocol_config} full /></div>
          <div><small>{c('Token mint', 'Mint SPL')}</small><Address value={record.token_mint} full /></div>
          <div><small>SPL Token Program</small><Address value={record.token_program} full /></div>
          <div><small>{c('Execution deadline', 'Fecha límite de ejecución')}</small><strong>{record.execution_deadline ? new Date(record.execution_deadline * 1000).toLocaleString() : c('Not set', 'No indicada')}</strong></div>
          <div><small>{c('Finalized RPC slot', 'Slot RPC finalizado')}</small><strong>{live?.slot.toLocaleString() ?? 'INSUFFICIENT_DATA'}</strong></div>
        </div>
        </details>
        <div className="devnet-inline-actions"><a className="button" href={explorerUrl(record.work_order_account)} target="_blank" rel="noopener noreferrer">Solana Explorer ↗</a>
          <Link className="button" to="/app/missions">{c('All missions', 'Todas las misiones')}</Link></div>
      </article>}
      {record?.work_order_account === pubkey && record.status === 'Settled' && <Settlements order={record.work_order_account} />}
      {record?.work_order_account === pubkey && record.status !== 'Settled' && live && <WorkOrderReviewPanel order={record} preverifiedLive={live} />}
    </>
  </div>;
}
