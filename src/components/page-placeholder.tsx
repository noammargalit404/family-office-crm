import type { ReactNode } from "react";

export function PagePlaceholder({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="mx-auto max-w-4xl p-8">
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      <div className="mt-6">
        {children ?? (
          <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
            Coming next.
          </div>
        )}
      </div>
    </div>
  );
}
