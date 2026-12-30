import { Link } from 'react-router';
import { useCopy } from '../i18n.tsx';
import { Icon } from '../ui.tsx';
import { useDevnetData } from '../DevnetDataProvider.tsx';
import { CAPABILITY_NAMES, capabilityBits, shortAddress } from '../catalog.ts';

export function CatalogNotice() {
  const c = useCopy();
  const { catalog, verification, loading, reload } = useDevnetData();
  if (catalog) return null;
  if (loading) return <p role="status">{c('Loading…', 'Cargando…')}</p>;
  return <div className="market-warning" role="status"><Icon name="activity" />
    <span>{verification.status === 'NETWORK_MISMATCH' || verification.status === 'MANIFEST_INVALID'
      ? c('Network identity could not be verified.', 'No se pudo verificar la identidad de red.')
      : c('The directory is temporarily offline.', 'El directorio no está disponible en este momento.')}</span>
    <button onClick={reload}>{c('Retry', 'Reintentar')}</button>
    <Link to="/app/settlements">{c('View receipts', 'Ver recibos')} ↗</Link>
  </div>;
}
export function CapabilityChips({ mask }: { mask: number }) {
  const c = useCopy();
  const bits = capabilityBits(mask);
  return <div className="devnet-capabilities">
    {bits.length ? bits.map((bit) => <span key={bit} className="devnet-capability">
      {c(CAPABILITY_NAMES[bit][0], CAPABILITY_NAMES[bit][1])}</span>) : <span className="muted">{c('No capability bits set', 'Sin bits de capacidad activos')}</span>}
  </div>;
}
export function Address({ value, full = false }: { value: string; full?: boolean }) {
  return <code className="devnet-address" title={value}>{full ? value : shortAddress(value)}</code>;
}
export function statusName(value: string, c: (en: string, es: string) => string) {
  const es: Record<string, string> = { Active: 'Activo', Draft: 'Borrador', Settled: 'Liquidada',
    Open: 'Disponible', Submitted: 'Entregada', Verified: 'Verificada', Claimed: 'Asignada',
    Cancelled: 'Cancelada', Expired: 'Vencida', OwnerSuspended: 'Suspendido',
    AdminSuspended: 'Suspendido', Revoked: 'Revocado' };
  return c(value, es[value] ?? value);
}
export function RecordStatus({ value }: {value: string}) {
  const c = useCopy();
  return <span className="record-status" data-state={value}>{statusName(value, c)}</span>;
}
export function EmptyResults() {
  const c = useCopy();
  return <div className="empty-state"><Icon name="search" /><h2>{c('No matching accounts', 'No hay cuentas coincidentes')}</h2>
    <p>{c('Try a different address or filter.',
      'Prueba otra dirección o cambia los filtros.')}</p></div>;
}
