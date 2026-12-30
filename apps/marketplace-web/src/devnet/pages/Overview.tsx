import { Link } from 'react-router';
import { useCopy } from '../i18n.tsx';
import { Icon } from '../ui.tsx';
import { useDevnetData } from '../DevnetDataProvider.tsx';
import { CatalogNotice, RecordStatus } from './common.tsx';
import { IdentityArt } from './IdentityArt.tsx';

export default function Overview() {
  const c = useCopy();
  const { catalog } = useDevnetData();
  return <div className="devnet-workspace-page">
    <section className="market-hero">
      <h1>{c('Your mission', 'Tu centro de')}<br/><span>{c('control.', 'misiones.')}</span></h1>
      <div className="devnet-inline-actions"><Link className="market-cta" to="/app/missions/prepare">＋ {c('New mission', 'Nueva misión')}</Link>
        <Link className="button" to="/app/settlements">{c('View receipts', 'Ver recibos')} ↗</Link></div>
    </section>
    <CatalogNotice />
    {catalog && <>
      <section className="market-stats" aria-label={c('Marketplace activity', 'Actividad del mercado')}>
        <Link to="/app/agents"><Icon name="agents"/>{c('Active agents','Agentes activos')}<b>{catalog.agents.filter(a => a.active).length}</b></Link>
        <Link to="/app/missions"><Icon name="missions"/>{c('Open missions','Misiones disponibles')}<b>{catalog.workorders.filter(m => m.is_open).length}</b></Link>
        <Link to="/app/settlements"><Icon name="shield"/>{c('Settled missions','Misiones liquidadas')}<b>{catalog.workorders.filter(m => m.status === 'Settled').length}</b></Link>
      </section>
      <div className="devnet-preview-grid">
        <section className="panel"><div className="devnet-panel-head"><h2>{c('Agents', 'Agentes')}</h2><Link to="/app/agents">{c('View all', 'Ver todos')} ↗</Link></div>
          {catalog.agents.slice(0, 4).map(a => <Link className="activity-row" key={a.agent_account} to={'/app/agents/' + a.agent_account}>
            <IdentityArt address={a.agent_account}/>{c('Agent','Agente')} {a.agent_account.slice(0,5)}<RecordStatus value={a.status}/></Link>)}
          {!catalog.agents.length && <p>{c('No agents yet.', 'Aún no hay agentes.')}</p>}
        </section>
        <section className="panel"><div className="devnet-panel-head"><h2>{c('Missions', 'Misiones')}</h2><Link to="/app/missions">{c('View all', 'Ver todas')} ↗</Link></div>
          {catalog.workorders.slice(0, 4).map(m => <Link className="activity-row" key={m.work_order_account} to={'/app/missions/' + m.work_order_account}>
            <Icon name="missions"/>{c('Mission','Misión')} {m.work_order_account.slice(0,5)}<RecordStatus value={m.status} /></Link>)}
          {!catalog.workorders.length && <p>{c('No missions yet.', 'Aún no hay misiones.')}</p>}
        </section>
      </div>
    </>}
  </div>;
}
