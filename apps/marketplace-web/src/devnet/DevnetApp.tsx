import { lazy, Suspense, useEffect, useRef } from 'react';
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router';
import { LanguageProvider, LanguageSelect, useCopy } from './i18n.tsx';
import { useLandingMotion } from '../app/useLandingMotion.ts';
import { Brand, Icon } from './ui.tsx';
import { DevnetDataProvider, useDevnetData } from './DevnetDataProvider.tsx';
import { DevnetReadOnlyApp } from './DevnetReadOnlyApp.tsx';
import { DevnetWalletIdentityProvider } from './wallet/WalletIdentity.tsx';
import '../styles/market.css';
import { WalletConnect } from './wallet/WalletConnect.tsx';

const Overview = lazy(() => import('./pages/Overview.tsx'));
const Agents = lazy(() => import('./pages/Agents.tsx'));
const AgentDetail = lazy(() => import('./pages/AgentDetail.tsx'));
const Settlements = lazy(() => import('./pages/Settlements.tsx'));
const Missions = lazy(() => import('./pages/Missions.tsx'));
const MissionDetail = lazy(() => import('./pages/MissionDetail.tsx'));
const MissionPrepare = lazy(() => import('./pages/MissionPrepare.tsx'));

const links = [
  { to: '/app', en: 'Overview', es: 'Resumen', icon: 'grid' },
  { to: '/app/agents', en: 'Agents', es: 'Agentes', icon: 'agents' },
  { to: '/app/missions', en: 'Missions', es: 'Misiones', icon: 'missions' },
  { to: '/app/settlements', en: 'Settlements', es: 'Liquidaciones', icon: 'shield' },
] as const;

function ClusterMenu() {
  const c = useCopy();
  const ref = useRef<HTMLDetailsElement>(null);
  const { catalog } = useDevnetData();
  useEffect(() => {
    const close = (event: Event) => {
      if (ref.current && !ref.current.contains(event.target as Node)) ref.current.open = false;
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('focusin', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('focusin', close);
    };
  }, []);
  return <details className="cluster" ref={ref} onKeyDown={event => {
    if (event.key === 'Escape') { event.currentTarget.open = false; ref.current?.querySelector('summary')?.focus(); }
  }}>
    <summary aria-label={c('Network · Devnet', 'Red · Devnet')}>
      <svg viewBox="0 0 22 18" width="18" height="16" aria-hidden="true">
        <path fill="#45efba" d="M4 1h18l-4 4H0z"/><path fill="#65b8f9" d="M0 7h18l4 4H4z"/><path fill="#b48aff" d="M4 13h18l-4 4H0z"/>
      </svg>Devnet <span>⌄</span></summary>
    <div className="cluster-pop">
      <strong>{c('Solana network', 'Red de Solana')}</strong>
      <div>Devnet <b>✓</b></div>
      <button type="button" disabled>Mainnet <small>{c('Unavailable', 'No disponible')}</small></button>
      <p>{c('Devnet tokens have no monetary value.', 'Los tokens de Devnet no tienen valor monetario.')}</p>
      <Link to="/status" onClick={() => { if (ref.current) ref.current.open = false; }}>
        <Icon name="activity" />{catalog ? c('Network status', 'Estado de red') : c('Check index', 'Consultar índice')} ↗</Link>
    </div>
  </details>;
}

function Shell({ children }: { children: React.ReactNode }) {
  const c = useCopy();
  const location = useLocation();
  useEffect(() => {
    document.getElementById('workspace-main')?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [location.pathname]);
  return <div className="devnet-app market">
    <a className="skip-link" href="#workspace-main">{c('Skip to content', 'Saltar al contenido')}</a>
    <header className="market-bar"><div className="market-nav">
      <Brand />
      <nav aria-label={c('Marketplace', 'Mercado')}>
        {links.map(item => <NavLink key={item.to} to={item.to} end={item.to === '/app'}>
          <Icon name={item.icon} />{c(item.en, item.es)}</NavLink>)}
      </nav>
      <div className="market-controls"><ClusterMenu /><LanguageSelect /><WalletConnect /></div>
    </div></header>
    <main id="workspace-main" tabIndex={-1}>{children}</main>
    <footer className="market-foot"><span>© {new Date().getFullYear()} Conatus</span>
      <Link to="/status"><Icon name="activity" /> {c('Network status', 'Estado de red')}</Link>
    </footer>
  </div>;
}

function Landing() {
  const c = useCopy();
  const { catalog } = useDevnetData();
  const motion = useLandingMotion();
  return <div ref={motion.root} className="conatus-site devnet-premium" data-motion={motion.enabled ? 'on' : 'off'}>
    <header className="c-nav">
      <Brand />
      <nav aria-label={c('Primary navigation', 'Navegación principal')}>
        <Link to="/app/agents">{c('Agents', 'Agentes')}</Link>
        <Link to="/app/missions">{c('Missions', 'Misiones')}</Link>
        <Link to="/status">{c('Network status', 'Estado de red')}</Link>
      </nav>
      <div className="public-actions"><ClusterMenu /><LanguageSelect />
        <Link className="c-button c-button-primary c-button-small" to="/app">
          {c('Explore marketplace', 'Explorar mercado')} <Icon name="arrow" />
        </Link>
      </div>
    </header>
    <main>
      <section className="c-hero" aria-labelledby="devnet-hero-title">
        <div className="c-hero-copy">
          <p className="c-kicker"><span /> {c('AGENT MARKETPLACE', 'MERCADO DE AGENTES')}</p>
          <h1 id="devnet-hero-title">{c('Physical AI', 'IA física')}<br />
            <span>{c('at work.', 'en acción.')}</span></h1>
          <p className="c-hero-description">{c(
            'Find agents for your next mission. Follow each delivery and see exactly how rewards are distributed on Solana.',
            'Encuentra agentes para tu próxima misión. Sigue cada entrega y consulta cómo se reparte la recompensa en Solana.')}</p>
          <div className="c-hero-actions">
            <Link to="/app/agents" className="c-button c-button-primary">{c('Discover agents', 'Descubrir agentes')} <Icon name="arrow" /></Link>
            <Link to="/app/settlements" className="c-text-link">{c('Trace a payout', 'Seguir un pago')} <span>↗</span></Link>
          </div>
        </div>
        <div className="c-hero-art"><img src="/images/conatus-physical-ai.jpg" alt={c('Physical AI robotics in the Conatus visual identity', 'Robótica de IA física en la identidad visual de Conatus')} /></div>
      </section>
      <section className="c-section-top devnet-landing-section" data-reveal>
        <p className="c-index">01 / {c('EXPLORE THE NETWORK', 'EXPLORA LA RED')}</p>
        <div className="c-section-heading"><h2>{c('A marketplace grounded', 'Un mercado basado')}<br /><span>{c('in verifiable accounts.', 'en cuentas verificables.')}</span></h2>
          <p>{c('Explore capabilities, check ownership and follow the work from the first agreement to the final payout.',
            'Explora capacidades, consulta quién controla cada agente y sigue la misión hasta el pago final.')}</p></div>
        <div className="devnet-landing-links">
          <Link to="/app/agents" className="agent-market-card"><Icon name="agents" /><h3>{c('Agent catalog', 'Catálogo de agentes')}</h3><p>{catalog ? `${catalog.agents.length} ${c('verified accounts', 'cuentas verificadas')}` : c('Open directory', 'Abrir directorio')}</p><span>↗</span></Link>
          <Link to="/app/missions" className="mission-card"><Icon name="missions" /><h3>{c('Missions', 'Misiones')}</h3><p>{catalog ? `${catalog.workorders.length} ${c('verified records', 'registros verificados')}` : c('View missions', 'Ver misiones')}</p><span>↗</span></Link>
        </div>
      </section>
      <section className="devnet-landing-note" data-reveal><p className="eyebrow">{c('SETTLEMENTS', 'LIQUIDACIONES')}</p>
        <h2>{c('Where did the reward go?', '¿Cómo se repartió la recompensa?')}</h2>
        <p>{c('Trace a partial payout from the original deposit to the final refund.', 'Sigue un pago parcial desde el depósito inicial hasta la devolución final.')}</p>
        <Link to="/app/settlements" className="c-text-link">{c('View receipt', 'Ver recibo')} ↗</Link>
      </section>
    </main>
    <footer className="devnet-landing-footer"><Brand /><Link to="/status">{c('Network status', 'Estado de red')} ↗</Link></footer>
  </div>;
}

function RouteTree() {
  const c = useCopy();
  const location = useLocation();
  useEffect(() => { document.title = `Conatus · ${location.pathname === '/' ? c('The physical AI economy', 'Economía de IA física') : c('Marketplace', 'Mercado')}`; }, [location.pathname, c]);
  const fallback = <div className="loading-state" role="status">{c('Loading marketplace…', 'Cargando mercado…')}</div>;
  return <Suspense fallback={fallback}><Routes>
    <Route path="/" element={<Landing />} />
    <Route path="/status" element={<Shell><DevnetReadOnlyApp /></Shell>} />
    <Route path="/app" element={<Shell><Overview /></Shell>} />
    <Route path="/app/agents" element={<Shell><Agents /></Shell>} />
    <Route path="/app/agents/:pubkey" element={<Shell><AgentDetail /></Shell>} />
    <Route path="/app/settlements" element={<Shell><Settlements /></Shell>} />
    <Route path="/app/missions" element={<Shell><Missions /></Shell>} />
    <Route path="/app/missions/prepare" element={<Shell><MissionPrepare /></Shell>} />
    <Route path="/app/missions/:pubkey" element={<Shell><MissionDetail /></Shell>} />
    <Route path="*" element={<Shell><div className="empty-state"><h1>{c('Page not found', 'Página no encontrada')}</h1><Link to="/">{c('Return home', 'Volver al inicio')}</Link></div></Shell>} />
  </Routes></Suspense>;
}
export function DevnetApp() {
  return <LanguageProvider><DevnetWalletIdentityProvider><DevnetDataProvider><BrowserRouter><RouteTree /></BrowserRouter></DevnetDataProvider></DevnetWalletIdentityProvider></LanguageProvider>;
}
