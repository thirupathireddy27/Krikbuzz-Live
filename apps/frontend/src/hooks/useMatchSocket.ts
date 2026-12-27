import { useEffect, useRef, useState } from "react";
import type { Ball, BallSocketEvent, ChatMessage } from "../types";

interface SocketState {
  balls: Ball[];
  chat: ChatMessage[];
  connected: boolean;
  reconnecting: boolean;
  commentary: Record<number, string>;
  online: boolean;
}

export function resolveWebSocketUrl(
  frontendHost: string,
  frontendProtocol: string,
  configuredUrl?: string,
  backendDomain?: string
): string {
  const directUrl = configuredUrl?.trim();
  if (directUrl) {
    return directUrl;
  }

  const configuredDomain = backendDomain?.trim();
  if (configuredDomain) {
    const normalizedDomain = configuredDomain
      .replace(/^https?:\/\//u, "")
      .replace(/\/+$/u, "");
    const protocol = normalizedDomain.includes("localhost")
      ? "ws:"
      : frontendProtocol === "https:"
        ? "wss:"
        : "ws:";
    return `${protocol}//${normalizedDomain}/ws`;
  }

  if (
    frontendProtocol === "https:" &&
    frontendHost.startsWith("krikbuzz-frontend")
  ) {
    const backendHost = frontendHost.replace("frontend", "backend");
    return `wss://${backendHost}/ws`;
  }

  if (
    frontendProtocol === "http:" &&
    (frontendHost.startsWith("localhost") ||
      frontendHost.startsWith("127.0.0.1"))
  ) {
    return "ws://localhost:3000/ws";
  }

  return `${frontendProtocol === "https:" ? "wss:" : "ws:"}//${frontendHost}/ws`;
}

const EMPTY: SocketState = {
  balls: [],
  chat: [],
  connected: false,
  reconnecting: false,
  commentary: {},
  online: navigator.onLine
};

export function useMatchSocket(matchId: string) {
  const [state, setState] = useState<SocketState>(EMPTY);
  const retryRef = useRef(0);
  const socketRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let stopped = false;
    let reconnectTimer: number | undefined;

    const connect = () => {
      if (stopped || !navigator.onLine) {
        setState((current) => ({
          ...current,
          online: navigator.onLine,
          connected: false,
          reconnecting: navigator.onLine
        }));
        return;
      }
      const stored = Number(
        localStorage.getItem(`krikbuzz_seq_${matchId}`) ?? 0
      );
      const since = Number.isSafeInteger(stored) && stored > 0 ? stored : 0;
      const url = resolveWebSocketUrl(
        window.location.host,
        window.location.protocol,
        import.meta.env.VITE_WS_URL as string | undefined,
        import.meta.env.VITE_BACKEND_DOMAIN as string | undefined
      );
      const socket = new WebSocket(
        `${url}?matchId=${encodeURIComponent(matchId)}&since=${since}`
      );
      socketRef.current = socket;

      socket.onopen = () => {
        retryRef.current = 0;
        setState((current) => ({
          ...current,
          connected: true,
          reconnecting: false,
          online: true
        }));
      };

      socket.onmessage = (message) => {
        let event: BallSocketEvent;
        try {
          event = JSON.parse(message.data as string) as BallSocketEvent;
        } catch {
          return;
        }

        if (event.type === "ball") {
          setState((current) => {
            if (current.balls.some((ball) => ball.seq === event.seq)) {
              return current;
            }
            const balls = [...current.balls, event.ball].sort(
              (left, right) => right.seq - left.seq
            );
            localStorage.setItem(`krikbuzz_seq_${matchId}`, String(event.seq));
            return { ...current, balls };
          });
        } else if (event.type === "commentary") {
          setState((current) => ({
            ...current,
            commentary: {
              ...current.commentary,
              [event.seq]: event.commentary
            }
          }));
        } else if (event.type === "chat") {
          setState((current) => {
            if (current.chat.some((chat) => chat.id === event.message.id)) {
              return current;
            }
            return {
              ...current,
              chat: [...current.chat, event.message].sort((left, right) =>
                left.createdAt.localeCompare(right.createdAt)
              )
            };
          });
        }
      };

      socket.onclose = () => {
        if (stopped) return;
        setState((current) => ({
          ...current,
          connected: false,
          reconnecting: navigator.onLine,
          online: navigator.onLine
        }));
        if (!navigator.onLine) {
          return;
        }
        const delay =
          retryRef.current < 6
            ? Math.min(1000 * 2 ** retryRef.current, 30000)
            : 30000;
        retryRef.current += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    const markOffline = () => {
      setState((current) => ({
        ...current,
        online: false,
        connected: false,
        reconnecting: false
      }));
      if (reconnectTimer) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = undefined;
      }
      if (socketRef.current) {
        socketRef.current.onclose = null;
        socketRef.current.close();
      }
    };
    const markOnline = () => {
      setState((current) => ({
        ...current,
        online: true,
        reconnecting: true
      }));
      retryRef.current = 0;
      if (reconnectTimer) {
        window.clearTimeout(reconnectTimer);
      }
      if (socketRef.current) {
        socketRef.current.onclose = null;
        socketRef.current.close();
      }
      connect();
    };

    connect();
    window.addEventListener("offline", markOffline);
    window.addEventListener("online", markOnline);
    return () => {
      stopped = true;
      window.removeEventListener("offline", markOffline);
      window.removeEventListener("online", markOnline);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      socketRef.current?.close();
    };
  }, [matchId]);

  return state;
}
