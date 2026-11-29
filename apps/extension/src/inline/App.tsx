import { Banner, Spinner } from "@pm/ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { InlineContext } from "../background/controller";
import { t } from "../i18n/t";
import { errorMessage } from "../popup/errors";
import { send } from "../shared/send";
import { Dropdown } from "./Dropdown";
import { OtpList } from "./OtpList";
import { SaveBanner } from "./SaveBanner";
import { createClickGuard, visibilitySupported } from "./visibility";

const MIN_HEIGHT = 32;
const MAX_HEIGHT = 320;

export function App({ nonce }: { nonce: string }) {
  const [context, setContext] = useState<InlineContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const guardRef = useRef<ReturnType<typeof createClickGuard> | null>(null);
  const supported = visibilitySupported();

  const refresh = useCallback(async () => {
    const reply = await send<InlineContext>({ type: "inlineContext", nonce });
    if (reply.ok) {
      setContext(reply);
      setError(null);
    } else if (reply.error === "inline_expired") {
      setExpired(true);
      void send({ type: "inlineClose", nonce });
    } else setError(errorMessage(reply.error));
  }, [nonce]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // the worker locks in the background: its session keys disappear
  useEffect(() => {
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (area === "session" && "keys" in changes) void refresh();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, [refresh]);

  // Esc closes a list; the save banner has its own «Не сейчас» and 30 s
  const isBanner = context?.kind === "save";
  useEffect(() => {
    if (isBanner) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void send({ type: "inlineClose", nonce });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nonce, isBanner]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const guard = createClickGuard(root);
    guardRef.current = guard;
    return () => {
      guard.dispose();
      guardRef.current = null;
    };
  }, []);

  // the page sizes the frame; tell it whenever the content height changes
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let last = 0;
    const observer = new ResizeObserver(() => {
      const height = Math.min(
        MAX_HEIGHT,
        Math.max(MIN_HEIGHT, Math.ceil(root.getBoundingClientRect().height)),
      );
      if (height === last) return;
      last = height;
      void send({ type: "inlineResize", nonce, height });
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [nonce]);

  const guard = useCallback(() => guardRef.current?.allowed() ?? false, []);

  let body: ReactNode;
  if (expired) body = null;
  else if (!supported) body = <p className="p-3 text-sm">{t("inline.unsupported")}</p>;
  else if (!context) {
    body = error ? (
      <Banner tone="error" className="m-2">
        {error}
      </Banner>
    ) : (
      <div className="flex justify-center p-3">
        <Spinner />
      </div>
    );
  } else if (context.kind === "otp" && "codes" in context) {
    body = <OtpList nonce={nonce} codes={context.codes} guard={guard} onExpire={refresh} />;
  } else if (context.kind === "save" && "save" in context) {
    body = <SaveBanner nonce={nonce} context={context} guard={guard} />;
  } else {
    body = <Dropdown nonce={nonce} context={context} guard={guard} />;
  }

  return (
    <div ref={rootRef} className="max-h-80 overflow-y-auto rounded-md bg-surface text-fg">
      {body}
    </div>
  );
}
