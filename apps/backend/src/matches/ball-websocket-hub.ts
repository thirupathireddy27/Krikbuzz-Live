import { URL } from "node:url";
import WebSocket, { type WebSocketServer } from "ws";
import type {
  BallCommentaryPubSub,
  BallEvent,
  BallPubSub
} from "./ball-pubsub.js";
import type { BallRecord, MatchRepository } from "./match-repository.js";
import type { ChatEvent, ChatPubSub } from "../chat/chat-pubsub.js";

interface ClientState {
  socket: HubSocket;
  matchId: string;
  cursor: number;
  pending: Map<number, BallRecord>;
  replaying: boolean;
  draining: boolean;
}

type HubSocket = WebSocket & { isAlive: boolean };

interface MatchRoom {
  clients: Set<ClientState>;
  polling: boolean;
  pubSubStop?: Promise<() => Promise<void>>;
}

export interface BallWebSocketHubOptions {
  commentaryPubSub?: BallCommentaryPubSub;
  chatPubSub?: ChatPubSub;
  heartbeatIntervalMs?: number;
  reconciliationIntervalMs?: number;
  maxPendingEvents?: number;
  onError?: (error: unknown) => void;
}

export interface BallWebSocketHub {
  ready: Promise<void>;
  close(): Promise<void>;
  getClientCount(matchId?: string): number;
}

const MATCH_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

function isValidSince(value: string | null): number | null {
  if (value === null) {
    return 0;
  }
  if (!/^\d+$/.test(value)) {
    return null;
  }
  const since = Number(value);
  return Number.isSafeInteger(since) ? since : null;
}

export function createBallWebSocketHub(
  server: WebSocketServer,
  matches: MatchRepository,
  pubsub: BallPubSub,
  options: BallWebSocketHubOptions = {}
): BallWebSocketHub {
  const rooms = new Map<string, MatchRoom>();
  const clients = new Set<ClientState>();
  const reconciliationIntervalMs = options.reconciliationIntervalMs ?? 500;
  const maxPendingEvents = options.maxPendingEvents ?? 10_000;
  const onError =
    options.onError ??
    ((error: unknown) => console.error("WebSocket hub error:", error));

  function getRoom(matchId: string): MatchRoom {
    let room = rooms.get(matchId);
    if (!room) {
      room = { clients: new Set(), polling: false };
      rooms.set(matchId, room);
    }
    return room;
  }

  function sendError(socket: HubSocket, code: string, message: string): void {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: "error", code, message }));
      socket.close(1008, code);
    } else {
      socket.terminate();
    }
  }

  function removeClient(state: ClientState): void {
    clients.delete(state);
    const room = rooms.get(state.matchId);
    room?.clients.delete(state);
    if (room && room.clients.size === 0) {
      if (room.pubSubStop) {
        void room.pubSubStop.then((stop) => stop()).catch(onError);
      }
      rooms.delete(state.matchId);
    }
  }

  function ensureMatchSubscription(matchId: string, room: MatchRoom): void {
    if (!room.pubSubStop) {
      room.pubSubStop = pubsub.subscribe(matchId, (event) => {
        for (const state of room.clients) {
          enqueue(state, event.ball);
        }
      });
    }
  }

  function enqueue(state: ClientState, ball: BallRecord): void {
    if (ball.matchId !== state.matchId || ball.seq <= state.cursor) {
      return;
    }
    state.pending.set(ball.seq, ball);
    if (state.pending.size > maxPendingEvents) {
      state.socket.close(1013, "Too many queued match events");
      return;
    }
    if (!state.replaying) {
      void drain(state);
    }
  }

  async function sendBall(
    state: ClientState,
    ball: BallRecord
  ): Promise<boolean> {
    if (state.socket.readyState !== WebSocket.OPEN) {
      return false;
    }

    const event: BallEvent = { type: "ball", seq: ball.seq, ball };
    return new Promise((resolve) => {
      state.socket.send(JSON.stringify(event), (error) => {
        if (error) {
          onError(error);
          state.socket.terminate();
          resolve(false);
          return;
        }
        state.cursor = ball.seq;
        resolve(true);
      });
    });
  }

  async function drain(state: ClientState): Promise<void> {
    if (state.draining || state.replaying) {
      return;
    }
    state.draining = true;
    try {
      while (
        state.socket.readyState === WebSocket.OPEN &&
        state.pending.size > 0
      ) {
        for (const seq of state.pending.keys()) {
          if (seq <= state.cursor) {
            state.pending.delete(seq);
          }
        }
        const nextSeq = state.cursor + 1;
        const nextBall = state.pending.get(nextSeq);
        if (nextBall) {
          state.pending.delete(nextSeq);
          if (!(await sendBall(state, nextBall))) {
            return;
          }
          continue;
        }

        const stored = await matches.getBalls(state.matchId, state.cursor);
        if (stored === null) {
          sendError(state.socket, "MATCH_NOT_FOUND", "Match not found.");
          return;
        }
        for (const ball of stored.sort((left, right) => left.seq - right.seq)) {
          if (ball.seq > state.cursor) {
            state.pending.set(ball.seq, ball);
          }
        }
        if (!state.pending.has(nextSeq)) {
          return;
        }
      }
    } catch (error) {
      onError(error);
      if (state.socket.readyState === WebSocket.OPEN) {
        state.socket.close(1011, "Unable to deliver match events");
      }
    } finally {
      state.draining = false;
      if (
        !state.replaying &&
        state.socket.readyState === WebSocket.OPEN &&
        state.pending.has(state.cursor + 1)
      ) {
        void drain(state);
      }
    }
  }

  async function reconcile(roomId: string, room: MatchRoom): Promise<void> {
    if (room.polling || room.clients.size === 0) {
      return;
    }
    room.polling = true;
    try {
      const minimumCursor = Math.min(
        ...[...room.clients].map((state) => state.cursor)
      );
      const stored = await matches.getBalls(roomId, minimumCursor);
      if (stored === null) {
        for (const state of room.clients) {
          sendError(state.socket, "MATCH_NOT_FOUND", "Match not found.");
        }
        return;
      }
      for (const ball of stored) {
        for (const state of room.clients) {
          enqueue(state, ball);
        }
      }
    } catch (error) {
      onError(error);
    } finally {
      room.polling = false;
    }
  }

  const reconciliationTimer = setInterval(() => {
    for (const [matchId, room] of rooms) {
      void reconcile(matchId, room);
    }
  }, reconciliationIntervalMs);
  reconciliationTimer.unref();

  const heartbeatTimer = setInterval(() => {
    for (const state of clients) {
      if (state.socket.readyState !== WebSocket.OPEN) {
        state.socket.terminate();
        continue;
      }
      if (!state.socket.isAlive) {
        state.socket.terminate();
        continue;
      }
      state.socket.isAlive = false;
      state.socket.ping();
    }
  }, options.heartbeatIntervalMs ?? 30_000);
  heartbeatTimer.unref();

  const subscriptions: Array<Promise<() => Promise<void>>> = [];
  if (options.chatPubSub) {
    subscriptions.push(
      options.chatPubSub.subscribe((event: ChatEvent) => {
        const wireEvent = JSON.stringify(event);
        for (const state of rooms.get(event.matchId)?.clients ?? []) {
          if (state.socket.readyState === WebSocket.OPEN) {
            state.socket.send(wireEvent);
          }
        }
      })
    );
  }
  if (options.commentaryPubSub) {
    subscriptions.push(
      options.commentaryPubSub.subscribe((event) => {
        const wireEvent = JSON.stringify(event);
        for (const state of rooms.get(event.matchId)?.clients ?? []) {
          if (state.socket.readyState === WebSocket.OPEN) {
            state.socket.send(wireEvent);
          }
        }
      })
    );
  }
  const unsubscribe = Promise.all(subscriptions);

  server.on("connection", (rawSocket, request) => {
    const socket = rawSocket as HubSocket;
    void (async () => {
      let url: URL;
      try {
        url = new URL(request.url ?? "/", "http://localhost");
      } catch {
        sendError(socket, "INVALID_REQUEST", "Invalid WebSocket request.");
        return;
      }

      const matchValues = url.searchParams.getAll("matchId");
      const sinceValues = url.searchParams.getAll("since");
      const matchId = matchValues[0];
      const since = isValidSince(sinceValues[0] ?? null);
      if (
        matchValues.length !== 1 ||
        !matchId ||
        !MATCH_ID_PATTERN.test(matchId) ||
        sinceValues.length > 1 ||
        since === null
      ) {
        sendError(
          socket,
          "INVALID_SUBSCRIPTION",
          "Provide one valid matchId and a non-negative integer since value."
        );
        return;
      }

      try {
        const match = await matches.getMatchState(matchId);
        if (socket.readyState !== WebSocket.OPEN) {
          return;
        }
        if (!match) {
          sendError(socket, "MATCH_NOT_FOUND", "Match not found.");
          return;
        }

        const state: ClientState = {
          socket,
          matchId,
          cursor: since,
          pending: new Map(),
          replaying: true,
          draining: false
        };
        clients.add(state);
        const room = getRoom(matchId);
        room.clients.add(state);
        ensureMatchSubscription(matchId, room);
        await room.pubSubStop;
        socket.isAlive = true;
        socket.on("pong", () => {
          socket.isAlive = true;
        });
        socket.on("close", () => removeClient(state));
        socket.on("error", (error) => {
          onError(error);
          removeClient(state);
        });
        socket.on("message", (data) => {
          try {
            JSON.parse(data.toString());
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(
                JSON.stringify({
                  type: "error",
                  code: "UNSUPPORTED_MESSAGE",
                  message: "Client messages are not supported."
                })
              );
            }
          } catch {
            sendError(
              socket,
              "MALFORMED_MESSAGE",
              "Messages must contain valid JSON."
            );
          }
        });

        const replay = await matches.getBalls(matchId, since);
        if (replay === null) {
          sendError(socket, "MATCH_NOT_FOUND", "Match not found.");
          return;
        }
        for (const ball of replay.sort((left, right) => left.seq - right.seq)) {
          enqueue(state, ball);
        }
        state.replaying = false;
        void drain(state);
      } catch (error) {
        onError(error);
        if (socket.readyState === WebSocket.OPEN) {
          socket.close(1011, "Unable to subscribe to match");
        }
      }
    })();
  });

  return {
    ready: unsubscribe.then(() => undefined),
    async close() {
      clearInterval(reconciliationTimer);
      clearInterval(heartbeatTimer);
      try {
        const stopSubscriptions = await unsubscribe;
        await Promise.all(stopSubscriptions.map((stop) => stop()));
      } catch (error) {
        onError(error);
      }
      await Promise.all(
        [...rooms.values()].map(async (room) => {
          if (room.pubSubStop) {
            try {
              const stop = await room.pubSubStop;
              await stop();
            } catch (error) {
              onError(error);
            }
          }
        })
      );
      for (const state of clients) {
        state.socket.terminate();
      }
    },
    getClientCount(matchId) {
      return matchId ? (rooms.get(matchId)?.clients.size ?? 0) : clients.size;
    }
  };
}
