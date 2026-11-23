import { createFileRoute } from '@tanstack/react-router';
import { ActionPage } from '@/screens/today/ActionPage';

// ADR-0169 D9, A1 (ENG-2729): one action's page, under Today so members
// reach it too; the kernel fences what each person sees.
export const Route = createFileRoute('/today_/action/$actionKey')({
  component: function ActionRoute() {
    const { actionKey } = Route.useParams();
    return <ActionPage actionKey={actionKey} />;
  },
});
