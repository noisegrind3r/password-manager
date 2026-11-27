import { type ReactNode, useId } from "react";
import { cn } from "./cn";

export type FieldControlProps = { id: string; describedBy: string | undefined; invalid: boolean };

export function Field({
  label,
  error,
  description,
  className,
  children,
}: {
  label: string;
  error?: string | null;
  description?: string;
  className?: string;
  children: (control: FieldControlProps) => ReactNode;
}) {
  const id = useId();
  const descriptionId = `${id}-description`;
  const errorId = `${id}-error`;
  const describedBy =
    [description ? descriptionId : null, error ? errorId : null].filter(Boolean).join(" ") ||
    undefined;
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="font-medium text-fg text-sm">
        {label}
      </label>
      {children({ id, describedBy, invalid: Boolean(error) })}
      {description ? (
        <p id={descriptionId} className="text-muted text-xs">
          {description}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} role="alert" className="text-danger text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}
