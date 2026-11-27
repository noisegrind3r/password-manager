import * as RadixToast from "@radix-ui/react-toast";
import { createContext, type ReactNode, useCallback, useContext, useState } from "react";
import { cn } from "./cn";

type Tone = "info" | "success" | "error";
type ToastItem = { id: number; message: string; tone: Tone };
type PushToast = (message: string, tone?: Tone) => void;

const ToastContext = createContext<PushToast | null>(null);
let nextId = 1;

const TONES: Record<Tone, string> = {
  info: "border-border",
  success: "border-success/50",
  error: "border-danger/50",
};

export function ToastProvider({ label, children }: { label: string; children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = useCallback<PushToast>((message, tone = "info") => {
    setItems((current) => [...current, { id: nextId++, message, tone }]);
  }, []);
  return (
    <ToastContext value={push}>
      <RadixToast.Provider duration={4000} label={label}>
        {children}
        {items.map((item) => (
          <RadixToast.Root
            key={item.id}
            type={item.tone === "error" ? "foreground" : "background"}
            onOpenChange={(open) => {
              if (!open) setItems((current) => current.filter((t) => t.id !== item.id));
            }}
            className={cn(
              "rounded-md border bg-surface px-4 py-3 text-fg text-sm shadow-lg",
              TONES[item.tone],
            )}
          >
            <RadixToast.Title>{item.message}</RadixToast.Title>
          </RadixToast.Root>
        ))}
        <RadixToast.Viewport className="fixed right-4 bottom-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 outline-none" />
      </RadixToast.Provider>
    </ToastContext>
  );
}

export function useToast(): PushToast {
  const push = useContext(ToastContext);
  if (!push) throw new Error("useToast must be used inside <ToastProvider>");
  return push;
}
