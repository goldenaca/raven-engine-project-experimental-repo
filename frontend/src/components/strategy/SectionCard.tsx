import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface SectionCardProps {
  id: string;
  title: string;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}

export default function SectionCard({
  id,
  title,
  icon,
  children,
  className,
}: SectionCardProps) {
  return (
    <section
      id={id}
      className={cn(
        "scroll-mt-20 rounded-2xl p-6",
        "bg-white/5",
        "border-none",
        "shadow-[0_8px_32px_-12px_rgba(0,0,0,0.5)]",
        className,
      )}
    >
      <h2 className="mb-4 flex items-center gap-2 text-xl font-bold text-foreground">
        {icon}
        {title}
      </h2>
      {children}
    </section>
  );
}
