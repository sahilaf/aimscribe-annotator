import { Check, CloudOff, LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";

export function SaveState({ save }: { save: "saved" | "saving" | "failed" }) {
  const Icon = save === "saving" ? LoaderCircle : save === "failed" ? CloudOff : Check;
  return (
    <span className={cn("flex items-center gap-1.5 text-xs text-muted-foreground", save === "failed" && "text-destructive")} role="status">
      <Icon className={cn("size-3.5", save === "saving" && "animate-spin")} />
      {save === "saving" ? "Saving" : save === "failed" ? "Not saved yet, trying again" : "Saved"}
    </span>
  );
}
