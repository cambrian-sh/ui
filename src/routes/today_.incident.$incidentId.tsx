import { createFileRoute } from '@tanstack/react-router';
import { IncidentPage } from '@/screens/today/IncidentPage';

// ADR-0168 D6 (ENG-2749): one incident's page, under Today so members reach
// it too; the kernel fences which member items each person sees.
export const Route = createFileRoute('/today_/incident/$incidentId')({
  component: function IncidentRoute() {
    const { incidentId } = Route.useParams();
    return <IncidentPage incidentId={incidentId} />;
  },
});
