/**
 * Backend address on the laptop that serves the app in development.
 * Expo Go loads the app from `hostUri` (e.g. "192.168.0.10:8081"); the backend runs on the same laptop.
 * Returns '' for tunnels and other public names (the backend is not behind them) or when there is no host.
 */
export function apiUrlFromHostUri(hostUri: string | undefined, port: string): string {
  if (!hostUri) return '';
  const hostPort = hostUri.replace(/^[a-z]+:\/\//i, '').split('/')[0];
  const host = hostPort.startsWith('[') ? hostPort.slice(0, hostPort.indexOf(']') + 1) : hostPort.replace(/:\d+$/, '');
  if (!isLanHost(host)) return '';
  return `http://${host}:${port}`;
}

/**
 * Only addresses on the laptop's own network count: IP addresses, localhost and local names.
 * Public names (Expo tunnels like *.exp.direct or *.on.expo.app, ngrok, …) never serve the backend.
 */
function isLanHost(host: string): boolean {
  if (!host) return false;
  if (host.startsWith('[')) return true; // IPv6 literal
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true; // IPv4
  const h = host.toLowerCase();
  if (h === 'localhost' || !h.includes('.')) return true; // localhost, computer name
  return /\.(local|lan|home|internal)$/.test(h);
}
