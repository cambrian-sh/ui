import { createFileRoute } from '@tanstack/react-router';
import { TodayConsole } from '@/screens/today/TodayConsole';

// ADR-0168 D9 (ENG-2638): the signed-in person's Today items.
export const Route = createFileRoute('/today')({
  component: TodayConsole,
});
