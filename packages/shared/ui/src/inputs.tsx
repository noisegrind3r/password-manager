import { Eye, EyeOff } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { IconButton } from "./button";
import { cn } from "./cn";
import { Field } from "./field";

export const CONTROL_CLASS =
  "w-full rounded-md border border-border bg-surface px-3 text-fg placeholder:text-muted " +
  "focus-visible:outline-2 focus-visible:outline-accent aria-invalid:border-danger disabled:opacity-60";

type Labelled = { label: string; error?: string | null; description?: string };

export type TextFieldProps = Omit<ComponentProps<"input">, "id"> & Labelled;

export function TextField({ label, error, description, className, ...input }: TextFieldProps) {
  return (
    <Field label={label} error={error} description={description} className={className}>
      {({ id, describedBy, invalid }) => (
        <input
          id={id}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          className={cn(CONTROL_CLASS, "h-10")}
          {...input}
        />
      )}
    </Field>
  );
}

export type PasswordFieldProps = Omit<TextFieldProps, "type"> & {
  showLabel: string;
  hideLabel: string;
};

export function PasswordField({
  label,
  error,
  description,
  className,
  showLabel,
  hideLabel,
  ...input
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  return (
    <Field label={label} error={error} description={description} className={className}>
      {({ id, describedBy, invalid }) => (
        <div className="relative">
          <input
            id={id}
            type={visible ? "text" : "password"}
            aria-describedby={describedBy}
            aria-invalid={invalid || undefined}
            autoComplete="off"
            spellCheck={false}
            className={cn(CONTROL_CLASS, "h-10 pr-11 font-mono")}
            {...input}
          />
          <IconButton
            label={visible ? hideLabel : showLabel}
            onClick={() => setVisible((v) => !v)}
            className="absolute top-1 right-1"
          >
            {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </IconButton>
        </div>
      )}
    </Field>
  );
}

export type TextareaFieldProps = Omit<ComponentProps<"textarea">, "id"> & Labelled;

export function TextareaField({
  label,
  error,
  description,
  className,
  ...rest
}: TextareaFieldProps) {
  return (
    <Field label={label} error={error} description={description} className={className}>
      {({ id, describedBy, invalid }) => (
        <textarea
          id={id}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          className={cn(CONTROL_CLASS, "min-h-24 py-2")}
          {...rest}
        />
      )}
    </Field>
  );
}

export type SelectFieldProps = Omit<ComponentProps<"select">, "id" | "children"> &
  Labelled & { options: { value: string; label: string }[] };

export function SelectField({
  label,
  error,
  description,
  className,
  options,
  ...rest
}: SelectFieldProps) {
  return (
    <Field label={label} error={error} description={description} className={className}>
      {({ id, describedBy, invalid }) => (
        <select
          id={id}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          className={cn(CONTROL_CLASS, "h-10")}
          {...rest}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
