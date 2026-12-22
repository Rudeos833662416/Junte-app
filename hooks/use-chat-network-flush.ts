import { useEffect, useState } from "react";
import { subscribeNetworkState } from "@/lib/network-state";

export function useChatNetworkFlush(options: {
  enabled: boolean;
  onOnline: () => void;
}) {
  const { enabled, onOnline } = options;
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let wasOffline = false;
    void import("@/lib/network-state").then(({ getNetworkState }) => {
      void getNetworkState().then((state) => {
        if (state === "offline") setIsOffline(true);
      });
    });
    return subscribeNetworkState((state) => {
      if (state === "offline") {
        wasOffline = true;
        setIsOffline(true);
        return;
      }
      if (state === "online") {
        setIsOffline(false);
        if (wasOffline) {
          wasOffline = false;
          onOnline();
        }
      }
    });
  }, [enabled, onOnline]);

  return { isOffline };
}
