import { Link } from 'react-router';
import { useCopy } from '../i18n.tsx';
import { PageHeader } from '../ui.tsx';
import { CreateWorkOrderComposer } from '../workorder/CreateWorkOrderComposer.tsx';

export default function MissionPrepare() {
  const c = useCopy();
  return <div className="devnet-workspace-page">
    <PageHeader eyebrow={c('MISSION / CREATE REVIEW', 'MISIÓN / REVISIÓN DE CREACIÓN')}
      title={c('Prepare a WorkOrder', 'Preparar una WorkOrder')}
      description={c('Build and simulate an exact unsigned CREATE instruction against verified Devnet accounts.',
        'Construye y simula una instrucción CREATE exacta sin firma contra cuentas Devnet verificadas.')} />
    <CreateWorkOrderComposer />
    <Link className="button" to="/app/missions">{c('Back to missions', 'Volver a misiones')}</Link>
  </div>;
}
