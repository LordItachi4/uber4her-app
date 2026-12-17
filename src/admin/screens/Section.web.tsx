// Placeholder for sidebar sections that later tasks build. Shows no invented data.
import { useLocalSearchParams } from 'expo-router';
import { useAdmin } from '../AdminLayout.web';
import { navFor } from '../permissions';
import { EmptyState, PageHeader } from '../ui/States.web';

export default function Section() {
  const { section } = useLocalSearchParams<{ section: string }>();
  const { can } = useAdmin();
  const item = navFor(section ?? '');
  if (!item || item.key === '' || item.key === 'classic') {
    return <div className="adm-card"><EmptyState icon="alert" title="Page not found">There is no admin page at this address.</EmptyState></div>;
  }
  if (!can(...item.needs)) {
    return (
      <div className="adm-card">
        <EmptyState icon="lock" title="Not available for your role">Ask an owner if you need access to {item.label}.</EmptyState>
      </div>
    );
  }
  return (
    <>
      <PageHeader title={item.label} />
      <div className="adm-card">
        <EmptyState icon={item.icon} title={`Coming in Task ${item.task}`}>
          This page is not built yet. It will show real data from the database once it is connected.
        </EmptyState>
      </div>
    </>
  );
}
