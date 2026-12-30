import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useCopy } from '../i18n.tsx';
import { Icon, PageHeader } from '../ui.tsx';
import { useDevnetData } from '../DevnetDataProvider.tsx';
import { CAPABILITY_NAMES, filterWorkOrders } from '../catalog.ts';
import { Address, CapabilityChips, CatalogNotice, EmptyResults, RecordStatus, statusName } from './common.tsx';

const PAGE_SIZE = 6;
export default function Missions() {
  const c = useCopy();
  const navigate = useNavigate();
  const { catalog } = useDevnetData();
  const [search, setSearch] = useState('');
  const [directAddress, setDirectAddress] = useState('');
  const [status, setStatus] = useState('');
  const [capability, setCapability] = useState('');
  const [sort, setSort] = useState('address');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [page, setPage] = useState(1);
  const filtered = useMemo(() => filterWorkOrders(catalog?.workorders ?? [], search, status, capability, sort),
    [catalog, search, status, capability, sort]);
  const maxPage = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, maxPage);
  const visible = filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  return <div className="devnet-workspace-page">
    <div className="market-heading"><PageHeader title={c('Missions', 'Misiones')}
      description={c('Track assignments from creation to settlement.', 'Sigue el trabajo desde la creación hasta la liquidación.')} />
      <Link className="market-cta" to="/app/missions/prepare">＋ {c('New mission', 'Nueva misión')}</Link>
    </div>
    <CatalogNotice />
    <details className="lookup"><summary>{c('Look up an unlisted mission', 'Consultar una misión fuera del catálogo')}</summary>
    <form className="con56-direct-lookup" onSubmit={(event) => {
      event.preventDefault();
      if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(directAddress.trim()))
        navigate(`/app/missions/${directAddress.trim()}`);
    }}>
      <label>{c('Mission address', 'Dirección de misión')}
        <input value={directAddress} onChange={(event) => setDirectAddress(event.target.value)}
          placeholder={c('WorkOrder public key', 'Clave pública de WorkOrder')} /></label>
      <button type="submit" disabled={!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(directAddress.trim())}>
        {c('Open mission', 'Abrir misión')}</button>
    </form>
    </details>
    {catalog && <>
      <div className="filter-tools">
        <label>{c('Search', 'Buscar')}<input value={search}
          onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder={c('Address, ID or creator', 'Dirección, ID o creador')} /></label>
        <label>{c('Status', 'Estado')}<select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
          <option value="">{c('All statuses', 'Todos los estados')}</option>
          {['Draft', 'Open', 'Claimed', 'Submitted', 'Verified', 'Settled', 'Cancelled', 'Expired'].map((value) => <option key={value} value={value}>{statusName(value, c)}</option>)}
        </select></label>
        <label>{c('Capability', 'Capacidad')}<select value={capability} onChange={(event) => { setCapability(event.target.value); setPage(1); }}>
          <option value="">{c('All capabilities', 'Todas las capacidades')}</option>
          {CAPABILITY_NAMES.map(([en, es], index) => <option value={String(index)} key={en}>{c(en, es)}</option>)}
        </select></label>
        <label>{c('Sort', 'Ordenar')}<select value={sort} onChange={(event) => setSort(event.target.value)}>
          <option value="address">{c('Address A–Z', 'Dirección A–Z')}</option><option value="address-desc">{c('Address Z–A', 'Dirección Z–A')}</option>
          <option value="status">{c('Status', 'Estado')}</option><option value="deadline">{c('Deadline', 'Fecha límite')}</option>
        </select></label>
      </div><div className="devnet-results-bar"><span>{filtered.length} {c('missions', 'misiones')}</span>
        <div className="devnet-view-switch" role="group" aria-label={c('View mode', 'Modo de vista')}>
          <button aria-pressed={view === 'grid'} onClick={() => setView('grid')}><Icon name="grid" /> {c('Grid', 'Cuadrícula')}</button>
          <button aria-pressed={view === 'list'} onClick={() => setView('list')}><Icon name="list" /> {c('List', 'Lista')}</button></div></div>
      {visible.length ? <div className={'market-cards ' + view}>
        {visible.map(order => <Link className="profile" key={order.work_order_account} to={'/app/missions/' + order.work_order_account}>
          <div className="profile-body">
            <div className="profile-title"><h2>{c('Mission', 'Misión')} {order.work_order_account.slice(0,5)}</h2>
              <RecordStatus value={order.status} /></div>
            <p>{c('Creator', 'Creador')} <Address value={order.creator} /></p>
            <CapabilityChips mask={order.required_capabilities} />
            <div className="profile-end"><Address value={order.work_order_account}/><Icon name="arrow"/></div>
          </div>
        </Link>)}
      </div> : <EmptyResults />}
      <nav className="devnet-pagination" aria-label={c('Mission pages', 'Páginas de misiones')}>
        <button disabled={current <= 1} onClick={() => setPage(current - 1)}>{c('Previous', 'Anterior')}</button>
        <span>{c('Page', 'Página')} {current} / {maxPage}</span>
        <button disabled={current >= maxPage} onClick={() => setPage(current + 1)}>{c('Next', 'Siguiente')}</button>
      </nav>
    </>}
  </div>;
}
