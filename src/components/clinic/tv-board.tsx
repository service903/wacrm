"use client";

import { useEffect, useState } from "react";

interface Board {
  clinic: string;
  session: string;
  serving: number | null;
  next: number[];
  waiting: number;
}

/**
 * The waiting room TV (migration 101): the token with the doctor and the
 * next few. Token numbers only, never names. Refreshes every 5 seconds.
 */
export function TvBoard({ token }: { token: string }) {
  const [board, setBoard] = useState<Board | null>(null);
  const [missing, setMissing] = useState(false);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let last: number | null = null;
    const load = async () => {
      try {
        const res = await fetch(`/api/tv/${encodeURIComponent(token)}`, { cache: "no-store" });
        if (cancelled) return;
        if (res.status === 404) {
          setMissing(true);
          return;
        }
        if (!res.ok) return;
        const d = (await res.json()) as Board;
        if (cancelled) return;
        if (last !== null && d.serving !== null && d.serving !== last) {
          setFlash(true);
          setTimeout(() => setFlash(false), 4000);
        }
        last = d.serving;
        setMissing(false);
        setBoard(d);
      } catch {
        // keep showing the last board
      }
    };
    load();
    const timer = setInterval(load, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token]);

  if (missing) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-950 p-8 text-center text-2xl text-slate-300">
        This screen link is not active. Ask the clinic for the current link.
      </main>
    );
  }

  return (
    <main className="flex min-h-screen flex-col bg-slate-950 p-8 text-white">
      <header className="flex items-baseline justify-between gap-4">
        <h1 className="text-3xl font-semibold">{board?.clinic ?? ""}</h1>
        <p className="text-xl text-slate-400">{board?.session ?? ""}</p>
      </header>
      <section className="flex flex-1 flex-col items-center justify-center gap-4">
        <p className="text-3xl uppercase tracking-widest text-slate-400">Now serving</p>
        <p
          className={`font-bold leading-none transition-colors ${flash ? "text-amber-300" : "text-emerald-400"}`}
          style={{ fontSize: "min(40vw, 40vh)" }}
          aria-live="polite"
        >
          {board?.serving ?? "–"}
        </p>
      </section>
      <footer className="space-y-3">
        <p className="text-2xl text-slate-400">Next</p>
        <div className="flex flex-wrap gap-4">
          {(board?.next ?? []).map((n) => (
            <span key={n} className="rounded-2xl bg-slate-800 px-8 py-4 text-5xl font-semibold">
              {n}
            </span>
          ))}
          {board && board.next.length === 0 && <span className="text-2xl text-slate-500">No one waiting</span>}
        </div>
      </footer>
    </main>
  );
}
