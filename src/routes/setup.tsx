import { createFileRoute } from '@tanstack/react-router';
import { SetupConsole } from '@/screens/setup/SetupConsole';

// ADR-0172 D8 (ENG-2753): the setup procedures as one checklist.
export const Route = createFileRoute('/setup')({
  component: SetupConsole,
});
