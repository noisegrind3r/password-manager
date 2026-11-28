import type { ReactNode } from "react";

export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <section className="flex w-full max-w-md flex-col gap-4 rounded-lg border border-border bg-surface p-6">
        <h1 className="font-semibold text-2xl">{title}</h1>
        {children}
      </section>
    </main>
  );
}
