import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Bot, Send } from "lucide-react";
import { api, ApiError } from "../lib/api";

const suggestions = [
  "What is the current score?",
  "Who is the top scorer?",
  "What is the run rate?",
  "Who is the top bowler?"
];

export function AskMatch({ matchId }: { matchId: string }) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");

  const ask = useMutation({
    mutationFn: (text: string) => api.ask(matchId, text),
    onSuccess: ({ answer: response }) => {
      setAnswer(response);
      setError("");
    },
    onError: (caught) => {
      setAnswer("");
      setError(
        caught instanceof ApiError
          ? caught.message
          : "The match assistant is unavailable."
      );
    }
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!question.trim()) return;
    ask.mutate(question.trim());
  };

  return (
    <section className="panel rounded-3xl p-5" aria-label="Ask the match">
      <div className="flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-400/15 text-violet-300">
          <Bot size={18} />
        </span>
        <div>
          <p className="text-xs font-black uppercase tracking-wider text-violet-300">
            AI match desk
          </p>
          <h2 className="font-black">Ask the match</h2>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {suggestions.map((suggestion) => (
          <button
            type="button"
            key={suggestion}
            onClick={() => setQuestion(suggestion)}
            className="rounded-full border border-white/10 bg-white/[0.035] px-3 py-1.5 text-xs text-slate-300 hover:border-violet-400/30"
          >
            {suggestion}
          </button>
        ))}
      </div>

      {answer && (
        <div
          className="mt-4 rounded-2xl border border-violet-400/15 bg-violet-400/[0.07] p-4 text-sm leading-6 text-slate-200"
          role="status"
        >
          {answer}
        </div>
      )}
      {error && (
        <p
          className="mt-4 rounded-xl bg-red-400/10 px-3 py-2 text-sm text-red-300"
          role="alert"
        >
          {error}
        </p>
      )}

      <form onSubmit={submit} className="mt-4 flex gap-2">
        <label className="sr-only" htmlFor="ask-match-question">
          Ask a match question
        </label>
        <input
          id="ask-match-question"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          maxLength={500}
          placeholder="Ask about the match..."
          className="h-11 min-w-0 flex-1 rounded-xl border border-white/10 bg-navy-950/60 px-3 text-sm outline-none focus:border-violet-400/50"
        />
        <button
          type="submit"
          disabled={!question.trim() || ask.isPending}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-violet-400 text-navy-950 disabled:opacity-40"
          aria-label="Ask match"
        >
          <Send size={17} />
        </button>
      </form>
    </section>
  );
}
