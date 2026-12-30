import { Link } from 'react-router';
import { useCopy } from '../i18n.tsx';
import { PageHeader } from '../ui.tsx';
import { CreateWorkOrderComposer } from '../workorder/CreateWorkOrderComposer.tsx';
import { RegisterTestAgentComposer } from '../workorder/RegisterTestAgentComposer.tsx';

export default function MissionPrepare() {
  const c = useCopy();
  return <div className="devnet-workspace-page compose">
    <Link className="back-link" to="/app/missions">← {c('Missions', 'Misiones')}</Link>
    <PageHeader title={c('New mission', 'Nueva misión')}
      description={c('Describe the inspection, choose a reward and review the cost.',
        'Describe la inspección, elige una recompensa y revisa el coste.')} />
    <CreateWorkOrderComposer />
    {import.meta.env.DEV && <details className="data-sheet"><summary>{c('Register an agent', 'Registrar un agente')}</summary>
      <RegisterTestAgentComposer /></details>}
  </div>;
}
