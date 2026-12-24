import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { subscribeNetworkState, type NetworkState } from "@/lib/network-state";
import { renewSessionAfterReconnect } from "@/lib/supabase";

type AppRefreshContextValue = {
  revision: number;
  networkState: NetworkState;
  refreshNow: () => void;
};

const AppRefreshContext = createContext<AppRefreshContextValue>({
  revision: 0,
  networkState: "unknown",
  refreshNow: () => undefined,
});

/**
 * Sube `revision` cuando la app vuelve a primer plano o la red pasa offline → online.
 * Las pantallas que leen `revision` re-sincronizan sin logout ni reinicio.
 */
export function AppRefreshProvider({ children }: { children: ReactNode }) {
  const [revision, setRevision] = useState(0);
  const [networkState, setNetworkState] = useState<NetworkState>("unknown");
  const appState = useRef<AppStateStatus>(AppState.currentState);
  const lastRefreshAt = useRef(0);
  const wasOfflineRef = useRef(false);

  const refreshNow = useCallback(() => {
    const now = Date.now();
    if (now - lastRefreshAt.current < 1_000) return;
    lastRefreshAt.current = now;
    setRevision((current) => current + 1);
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      const cameBackToForeground = appState.current !== "active" && nextState === "active";
      appState.current = nextState;
      if (cameBackToForeground) refreshNow();
    });
    return () => subscription.remove();
  }, [refreshNow]);

  useEffect(() => {
    return subscribeNetworkState((state) => {
      setNetworkState(state);
      if (state === "offline") {
        wasOfflineRef.current = true;
        return;
      }
      if (state === "online" && wasOfflineRef.current) {
        wasOfflineRef.current = false;
        // Primero la sesión: sin ella el servidor respondería listas vacías.
        void renewSessionAfterReconnect().finally(refreshNow);
      }
    });
  }, [refreshNow]);

  return (
    <AppRefreshContext.Provider value={{ revision, networkState, refreshNow }}>
      {children}
    </AppRefreshContext.Provider>
  );
}

export function useAppRefresh() {
  return useContext(AppRefreshContext);
}
