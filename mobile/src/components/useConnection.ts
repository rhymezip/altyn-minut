import { useNetworkState } from 'expo-network';
import { create } from 'zustand';
import type { ConnectionStatus } from '../services';
import { useApp } from '../store/app';

/** Live (non-persisted) connection status, written by ServiceBridge. */
export const useRuntime = create<{
  conn: ConnectionStatus;
  setConn: (c: ConnectionStatus) => void;
  error?: string; // last error reported by the backend connection
  setError: (e: string | undefined) => void;
}>((set) => ({
  conn: 'local',
  setConn: (conn) => set({ conn }),
  error: undefined,
  setError: (error) => set({ error }),
}));

/**
 * "Offline" = the demo switch is on, the phone has no network, or the backend socket is down.
 * Internet reachability is deliberately ignored: on stage we use a local router with no internet.
 */
export function useConnection() {
  const net = useNetworkState();
  const simulateOffline = useApp((s) => s.settings.simulateOffline);
  const status = useRuntime((s) => s.conn);
  const noNetwork = net.isConnected === false;
  const offline = simulateOffline || noNetwork || status === 'disconnected';
  /** Why we are offline: the demo switch, the phone has no network, or the backend cannot be reached. */
  const reason: 'simulated' | 'network' | 'server' | undefined = !offline
    ? undefined
    : simulateOffline
      ? 'simulated'
      : noNetwork
        ? 'network'
        : 'server';
  return { offline, status, reason };
}
