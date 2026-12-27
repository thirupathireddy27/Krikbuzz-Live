import { useEffect, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Send, WifiOff } from "lucide-react";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import type { ChatMessage } from "../types";

export function ChatPanel({
  matchId,
  liveMessages
}: {
  matchId: string;
  liveMessages: ChatMessage[];
}) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [feedback, setFeedback] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const history = useQuery({
    queryKey: ["chat", matchId],
    queryFn: () => api.chatHistory(matchId),
    staleTime: 5_000
  });

  const send = useMutation({
    mutationFn: () => api.sendChat(matchId, text.trim()),
    onSuccess: async () => {
      setText("");
      setFeedback("");
      await queryClient.invalidateQueries({ queryKey: ["chat", matchId] });
    },
    onError: (error) => {
      setFeedback(
        error instanceof ApiError
          ? error.retryAfterSeconds
            ? `${error.message} Try again in ${error.retryAfterSeconds}s.`
            : error.message
          : "Message could not be sent."
      );
    }
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return;
    send.mutate();
  };

  const messages = [...(history.data?.messages ?? [])];
  for (const live of liveMessages) {
    if (!messages.some((message) => message.id === live.id)) {
      messages.push(live);
    }
  }
  messages.sort((left, right) => left.createdAt.localeCompare(right.createdAt));

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth"
    });
  }, [messages.length]);

  return (
    <section
      className="panel flex h-[520px] flex-col rounded-3xl p-5"
      aria-label="Fan chat"
    >
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-black">Fan chat</h2>
        <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-400">
          <span className="live-pulse h-2 w-2 rounded-full bg-emerald-400" />
          Live
        </span>
      </div>

      <div
        ref={scrollRef}
        className="flex-1 space-y-3 overflow-y-auto pr-1"
        aria-live="polite"
      >
        {history.isLoading ? (
          <p className="py-8 text-center text-sm text-slate-500">
            Loading chat...
          </p>
        ) : messages.length === 0 ? (
          <p className="rounded-2xl bg-navy-950/35 py-10 text-center text-sm text-slate-500">
            Start the conversation
          </p>
        ) : (
          messages.map((message) => (
            <article
              key={message.id}
              className="rounded-2xl bg-navy-950/40 p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-xs font-black text-emerald-300">
                  {message.userName}
                </p>
                <time className="text-[10px] text-slate-500">
                  {new Date(message.createdAt).toLocaleTimeString(undefined, {
                    hour: "2-digit",
                    minute: "2-digit"
                  })}
                </time>
              </div>
              <p className="mt-1 text-sm leading-5 text-slate-200">
                {message.text}
              </p>
            </article>
          ))
        )}
      </div>

      {feedback && (
        <p
          className="mt-2 rounded-xl bg-amber-400/10 px-3 py-2 text-xs text-amber-200"
          role="alert"
        >
          {feedback}
        </p>
      )}

      {user?.role === "FAN" ? (
        <form onSubmit={submit} className="mt-3 flex gap-2">
          <label className="sr-only" htmlFor={`chat-${matchId}`}>
            Chat message
          </label>
          <input
            id={`chat-${matchId}`}
            value={text}
            onChange={(event) => setText(event.target.value)}
            maxLength={500}
            placeholder="Join the conversation"
            className="h-11 min-w-0 flex-1 rounded-xl border border-white/10 bg-navy-950/60 px-3 text-sm outline-none focus:border-emerald-400/50"
          />
          <button
            type="submit"
            disabled={!text.trim() || send.isPending}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-400 text-navy-950 disabled:opacity-40"
            aria-label="Send chat message"
          >
            <Send size={17} />
          </button>
        </form>
      ) : (
        <a
          href="/login"
          className="mt-3 flex h-11 items-center justify-center gap-2 rounded-xl border border-white/10 text-sm font-bold text-slate-300 hover:bg-white/5"
        >
          <WifiOff size={16} />
          Log in as a fan to chat
        </a>
      )}
    </section>
  );
}
