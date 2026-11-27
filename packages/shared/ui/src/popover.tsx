import * as RadixPopover from "@radix-ui/react-popover";
import * as RadixTooltip from "@radix-ui/react-tooltip";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn";

/** Always non-modal, like Menu: the modal variant injects <style> for scroll locking. */
export function Popover(props: Omit<ComponentProps<typeof RadixPopover.Root>, "modal">) {
  return <RadixPopover.Root modal={false} {...props} />;
}

export const PopoverTrigger = RadixPopover.Trigger;

export function PopoverContent({
  className,
  ...rest
}: ComponentProps<typeof RadixPopover.Content>) {
  return (
    <RadixPopover.Portal>
      <RadixPopover.Content
        sideOffset={6}
        className={cn(
          "z-50 w-80 rounded-md border border-border bg-surface p-4 text-fg shadow-lg",
          className,
        )}
        {...rest}
      />
    </RadixPopover.Portal>
  );
}

export function Tooltip({ content, children }: { content: string; children: ReactNode }) {
  return (
    <RadixTooltip.Provider delayDuration={300}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content
            sideOffset={4}
            className="z-50 rounded bg-fg px-2 py-1 text-surface text-xs"
          >
            {content}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
