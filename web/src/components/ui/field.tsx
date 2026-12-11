import { cn } from "@/lib/cn";

export const inputClass =
  "h-12 w-full rounded-xl border border-line bg-paper px-4 text-[0.9375rem] font-medium text-ink outline-none transition-colors placeholder:text-slate/80 hover:border-steel focus:border-ink";

export function Field({
  label,
  hint,
  htmlFor,
  children,
  className,
}: {
  label: string;
  hint?: React.ReactNode;
  htmlFor?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className="text-sm font-semibold">
          {label}
        </label>
        {hint && <span className="text-xs font-medium text-slate">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

export function Input(props: React.ComponentProps<"input">) {
  return <input {...props} className={cn(inputClass, props.className)} />;
}

export function Textarea(props: React.ComponentProps<"textarea">) {
  return <textarea {...props} className={cn(inputClass, "h-auto min-h-28 resize-none py-3 leading-relaxed", props.className)} />;
}
