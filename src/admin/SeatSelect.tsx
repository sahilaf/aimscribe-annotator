import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { prompt } from "@/state/dialogs";
import type { Overview } from "@/lib/api";

/** Who is doctor A, B or C. */
export function SeatSelect({ ov, seat, email, disabled, onChange }: { ov: Overview; seat: string; email: string; disabled: boolean; onChange: (email: string) => void }) {
  const people = ov.users.filter((u) => u.status !== "blocked" && u.role !== "admin");
  const choose = async (v: string) => {
    if (v === "__none__") return onChange("");
    if (v !== "__new__") return onChange(v);
    const added = await prompt("Add a doctor", "Their Google email. They can sign in straight away.", "", { ok: "Add" });
    if (added) onChange(added);
  };
  return (
    <Select value={email || "__none__"} onValueChange={choose} disabled={disabled}>
      <SelectTrigger className="h-10 w-full rounded-full sm:w-64" aria-label={`Doctor ${seat}`}><SelectValue /></SelectTrigger>
      <SelectContent className="rounded-xl">
        <SelectItem value="__none__">Choose a person</SelectItem>
        {people.map((u) => <SelectItem key={u.email} value={u.email}>{u.name}</SelectItem>)}
        {email && !people.some((u) => u.email === email) && <SelectItem value={email}>{email}</SelectItem>}
        <SelectItem value="__new__">Add by email…</SelectItem>
      </SelectContent>
    </Select>
  );
}
