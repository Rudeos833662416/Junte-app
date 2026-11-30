import NetInfo, { type NetInfoState } from "@react-native-community/netinfo";

export type NetworkState = "online" | "offline" | "unknown";

export type UserErrorMessage = {
  message: string;
  retryable: boolean;
};

export type NetworkListener = (state: NetworkState) => void;

export function networkStateFromNetInfo(state: Pick<NetInfoState, "isConnected" | "isInternetReachable">): NetworkState {
  if (state.isConnected === false || state.isInternetReachable === false) return "offline";
  if (state.isConnected === true || state.isInternetReachable === true) return "online";
  return "unknown";
}

export async function getNetworkState(): Promise<NetworkState> {
  try {
    return networkStateFromNetInfo(await NetInfo.fetch());
  } catch {
    return "unknown";
  }
}

export function subscribeNetworkState(listener: NetworkListener) {
  let disposed = false;
  const unsubscribe = NetInfo.addEventListener((state) => {
    if (!disposed) listener(networkStateFromNetInfo(state));
  });
  return () => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
  };
}

function errorText(error: unknown) {
  if (error instanceof Error) return error.message.toLowerCase();
  if (!error || typeof error !== "object") return String(error ?? "").toLowerCase();
  const candidate = error as { message?: unknown; code?: unknown; status?: unknown; statusCode?: unknown };
  return [candidate.message, candidate.code, candidate.status, candidate.statusCode]
    .filter((value) => value !== undefined && value !== null)
    .map(String)
    .join(" ")
    .toLowerCase();
}

export function mapSupabaseErrorToUserMessage(error: unknown): UserErrorMessage {
  const text = errorText(error);
  const status = error && typeof error === "object"
    ? Number((error as { status?: unknown; statusCode?: unknown }).status ?? (error as { statusCode?: unknown }).statusCode)
    : 0;

  if (status === 401 || /jwt|session.*expired|token.*expired|not authenticated/.test(text)) {
    return { message: "Tu sesión expiró. Inicia sesión nuevamente.", retryable: false };
  }
  if (status === 403 || /row-level security|permission denied|forbidden|not allowed/.test(text)) {
    return { message: "No tienes permiso para realizar esta acción.", retryable: false };
  }
  if (status === 413 || /payload too large|file too large|request entity too large/.test(text)) {
    return { message: "El archivo es demasiado grande. Elige uno más pequeño.", retryable: false };
  }
  if (/failed to fetch|network request failed|network error|offline|internet|enotfound|econnreset/.test(text)) {
    return { message: "No hay conexión. Revisa tu internet e inténtalo de nuevo.", retryable: true };
  }
  if (status === 408 || status === 429 || status >= 500 || /timeout|timed out|temporar|rate limit|too many requests/.test(text)) {
    return { message: "El servicio está tardando. Inténtalo de nuevo en unos segundos.", retryable: true };
  }
  if (/storage|upload|bucket|object/.test(text)) {
    return { message: "No pudimos guardar el archivo. Inténtalo de nuevo.", retryable: true };
  }
  return { message: "No pudimos completar la acción. Inténtalo de nuevo.", retryable: true };
}
