import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useCopy } from '../i18n.tsx';
import { DEVNET_MANIFEST } from '../../config/devnet-manifest.ts';
import { PageHeader } from '../ui.tsx';
import { Address } from './common.tsx';
import './settlements.css';

// Pin the independently reviewed CON-36 projection. Updating the cohort requires a new build.
const ARCHIVE_HASH = 'd58875594b30b6765f6090229443d685575fb4bd0d2c2d472df2be8a4f50f9e4';
type Receipt = {
  scenario: string; work_order: string; agent: string; escrow: string; model: string;
  completion_bps: number; deposited: number; surplus: number; shared: boolean;
  operator_payout: number; creator_refund: number; slot: number; evidence_hash: string;
  timeline: { phase: string; signature: string; slot: number; rejection: string | null }[];
};
async function receipts(signal: AbortSignal): Promise<Receipt[]> {
  const res = await fetch('/api/v1/settlements', { signal, cache: 'no-store', redirect: 'error' });
  if (!res.ok) throw Error('ARCHIVE_UNAVAILABLE');
  const bytes = await res.arrayBuffer();
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    b => b.toString(16).padStart(2, '0')).join('');
  if (hash !== ARCHIVE_HASH) throw Error('ARCHIVE_CHANGED');
  const body = JSON.parse(new TextDecoder().decode(bytes));
  if (body.program_id !== DEVNET_MANIFEST.program_id || body.genesis_hash !== DEVNET_MANIFEST.genesis_hash ||
      body.mint !== DEVNET_MANIFEST.token_mint || body.decimals !== 6 ||
      body.source !== 'HISTORICAL_CON36_RECONCILED' || body.is_executable !== false ||
      body.is_financial_authority !== false) throw Error('ARCHIVE_IDENTITY_INVALID');
  return body.items;
}

export default function Settlements({ order }: { order?: string }) {
  const c = useCopy();
  const [params] = useSearchParams();
  const [rows, setRows] = useState<Receipt[]>();
  const [copied, setCopied] = useState('');
  const [failed, setFailed] = useState(false);
  const amount = (units: number) => (units / 1_000_000).toLocaleString(c('en', 'es'), { maximumFractionDigits: 6 });
  useEffect(() => {
    const controller = new AbortController();
    void receipts(controller.signal).then(setRows).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
    return () => controller.abort();
  }, []);
  const steps: Record<string, string> = {
    create: c('Created', 'Creación'), fund: c('Deposit', 'Depósito'), donate: c('Extra deposit', 'Depósito adicional'),
    register: c('Agent registration', 'Registro de agente'), claim: c('Assignment', 'Asignación'),
    submit: c('Delivery', 'Entrega'), verify: c('Verification', 'Verificación'), settle: c('Settlement', 'Liquidación'),
    duplicate: c('Duplicate', 'Duplicado'), invalid_shared: c('Invalid destination', 'Destino incorrecto'),
    wrong_mint: c('Incorrect mint', 'Mint incorrecto'), wrong_beneficiary: c('Incorrect beneficiary', 'Beneficiario incorrecto'),
  };
  const titles: Record<string, string> = {
    'E2E-01-full': c('Full payout', 'Pago total'),
    'E2E-02-zero': c('Full refund', 'Devolución total'),
    'E2E-03-proportional': c('Partial + surplus', 'Parcial + excedente'),
    'E2E-04-invalid-shared': c('Refund corrected', 'Devolución corregida'),
    'E2E-05-valid-shared': c('Shared destination', 'Destino común'),
    'E2E-06-invalid-mint': c('Mint corrected', 'Mint corregido'),
    'E2E-07-wrong-beneficiary': c('Beneficiary corrected', 'Beneficiario corregido'),
  };
  const chosen = order ?? params.get('order');
  const item = rows?.find(row => chosen ? row.work_order === chosen : row.scenario === 'E2E-03-proportional');
  return <div className="devnet-workspace-page">
    {!order && <PageHeader
      title={c('Settlement history', 'Historial de liquidaciones')}
      description={c('Explore past payouts, refunds and transaction receipts.', 'Consulta pagos, devoluciones y recibos de misiones anteriores.')} />}
    {!rows && <p role="status">{failed ? c('Could not verify the archive.', 'No se pudo verificar el historial.') :
      c('Checking the archive…', 'Verificando el historial…')}</p>}
    {rows && !order && <nav className="receipt-picker" aria-label={c('Settlement', 'Liquidación')}>
      {rows.map((r, i) => <Link key={r.work_order} to={'?order=' + r.work_order}
        aria-current={item === r ? 'page' : undefined}>
        <small>0{i + 1}</small> {titles[r.scenario]}</Link>)}
    </nav>}
    {rows && !item && <p>{c('No archived receipt for this WorkOrder.', 'Sin recibo histórico para esta orden.')}</p>}
    {item && <article className="panel devnet-detail-panel receipt-card">
      <p className="eyebrow">{c('Reconciled receipt', 'Recibo conciliado')}</p>
      <h2>{item.model === 'Proportional' ? c('Proportional payout', 'Pago proporcional') : c('Fixed payout', 'Pago fijo')}
        {' · '}{item.completion_bps / 100}% {c('complete', 'completado')}</h2>
      <p>{amount(item.deposited)} {c('deposited', 'depositado')} + {amount(item.surplus)} {c('surplus', 'de excedente')} · SPL</p>
      <div className="receipt-amounts">
        <div>{c('Operator payout', 'Pago al operador')}<strong>{amount(item.operator_payout)}</strong></div>
        <div>{c('Creator refund', 'Devolución al creador')}<strong>{amount(item.creator_refund)}</strong></div>
        <div>{c('Escrow after settlement', 'Saldo final del depósito')}<strong>0</strong></div>
      </div>
      {item.shared && <p>{c('Both amounts reached one token account.', 'Ambos importes llegaron a la misma cuenta de tokens.')}</p>}
      <h3>{c('Transaction history', 'Historial de transacciones')}</h3>
      <ol className="receipt-steps">{item.timeline.map(event => <li key={event.signature}>
        <a target="_blank" rel="noopener noreferrer" href={'https://explorer.solana.com/tx/' + event.signature + '?cluster=devnet'}>
          <strong>{steps[event.phase] ?? event.phase}</strong>
          <span>{event.rejection ? c('Rejected', 'Rechazada') + ' · ' + event.rejection : c('Finalized', 'Finalizada')}</span>
          <code>{event.slot} ↗</code></a>
      </li>)}</ol>
      <details className="data-sheet"><summary>{c('Accounts and evidence', 'Cuentas y evidencia')} · slot {item.slot}</summary>
      <div className="devnet-detail-grid">
        <div><small>WorkOrder</small><Address value={item.work_order} full /></div>
        <div><small>Escrow</small><Address value={item.escrow} full /></div>
        <div><small>Mint SPL</small><Address value={DEVNET_MANIFEST.token_mint} full /></div>
        <div><small>{c('Evidence SHA-256', 'SHA-256 de evidencia')}</small><code>{item.evidence_hash}</code></div>
      </div>
      </details>
      <div className="devnet-inline-actions">
        {!order && <Link className="button" to={'/app/missions/' + item.work_order}>{c('Check current order', 'Consultar orden actual')} ↗</Link>}
        <Link className="button" to={'/app/agents/' + item.agent}>{c('Inspect agent', 'Consultar agente')} ↗</Link>
        <button type="button" onClick={async () => {
          const url = new URL('/app/settlements?order=' + item.work_order, window.location.origin);
          try { await navigator.clipboard.writeText(url.href); setCopied(item.work_order); }
          catch { setCopied(url.href); }
        }}>{copied === item.work_order ? c('Link copied', 'Enlace copiado') : c('Copy receipt link', 'Copiar enlace al recibo')}</button>
        {copied.endsWith('order=' + item.work_order) && <a href={copied}>{copied}</a>}
      </div>
    </article>}
  </div>;
}
