import { Outlet, createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_chat/plugins")({
  beforeLoad: ({ location }) => {
    if (location.pathname === "/plugins") {
      throw redirect({ to: "/settings/plugins", replace: true });
    }
  },
  component: Outlet,
});
