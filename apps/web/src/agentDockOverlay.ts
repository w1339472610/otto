export function isAgentDockOverlayWindow(): boolean {
  return (
    window.location.pathname === "/agent-dock" || window.location.hash.startsWith("#/agent-dock")
  );
}
