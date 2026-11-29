import { Link } from 'react-router';
import { useCopy } from '../i18n.tsx';
import { PageHeader } from '../ui.tsx';
import { WorkOrderReviewPanel } from '../workorder/WorkOrderReviewPanel.tsx';

export default function MissionPrepare() {
  const c = useCopy();
  return <div className="devnet-workspace-page">
    <PageHeader eyebrow={c('MISSION / CREATE REVIEW', 'MISIÓN / REVISIÓN DE CREACIÓN')}
      title={c('Prepare a WorkOrder', 'Preparar una WorkOrder')}
      description={c('Review the creation gate before any mission can be constructed.',
        'Revisa el control de creación antes de construir una misión.')} />
    <WorkOrderReviewPanel createOnly />
    <Link className="button" to="/app/missions">{c('Back to missions', 'Volver a misiones')}</Link>
  </div>;
}
