import { createFileRoute } from "@tanstack/react-router";

import { parseMessengerSearch } from "../components/messenger/MessengerPage";

// The _chat layout owns MessengerPage so Settings and Usage modals open over it without unmounting.
export const Route = createFileRoute("/_chat/space")({
  validateSearch: parseMessengerSearch,
  component: () => null,
});
