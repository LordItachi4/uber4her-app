// Overview placeholder for Task A1. The real overview (figures, charts, live map) is built in Task A2.
// No sample numbers are shown here: the dashboard only ever shows real data or says it is not built yet.
import { adminHref, go, useAdmin } from '../AdminLayout.web';
import { ROLE_LABEL } from '../permissions';
import { EmptyState, PageHeader } from '../ui/States.web';

export default function Overview() {
  const { me, can } = useAdmin();
  return (
    <>
      <PageHeader title="Overview" subtitle={`Signed in as ${me.role ? ROLE_LABEL[me.role] : 'admin'} with authenticator code.`} />
      <div className="adm-card">
        <EmptyState icon="overview" title="The overview arrives in Task A2"
          action={can('classic.use') ? (
            <a className="adm-btn adm-btn-primary" href={adminHref('/admin/classic')} onClick={(e) => go(e, '/admin/classic')}>
              Open current admin tools
            </a>
          ) : undefined}>
          Ride, driver and revenue figures, charts and the live map will appear here once they are connected to the database.
          Until then, alerts, driver checks, rides and pricing are under Current admin tools.
        </EmptyState>
      </div>
    </>
  );
}
