import { AlertTriangle, LoaderCircle } from "lucide-react";

export function LoadingState({ label = "Loading..." }: { label?: string }) {
  return (
    <div
      className="flex min-h-48 items-center justify-center text-slate-400"
      role="status"
    >
      <LoaderCircle className="mr-3 animate-spin text-emerald-400" size={20} />
      {label}
    </div>
  );
}

export function ErrorState({
  title = "Something went wrong",
  message,
  onRetry
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="panel rounded-2xl p-8 text-center" role="alert">
      <AlertTriangle className="mx-auto mb-3 text-amber-400" />
      <h2 className="font-bold">{title}</h2>
      <p className="mt-1 text-sm text-slate-400">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 rounded-xl bg-white/10 px-4 py-2 text-sm font-bold hover:bg-white/15"
        >
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({
  title,
  message
}: {
  title: string;
  message: string;
}) {
  return (
    <div className="panel rounded-2xl px-6 py-10 text-center">
      <p className="font-bold">{title}</p>
      <p className="mt-1 text-sm text-slate-400">{message}</p>
    </div>
  );
}
