"use client";

import { ChevronRight, Loader2, Search, Unlink } from "lucide-react";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Input } from "@/components/ui/input";
import { linkTelegramAccount } from "@/lib/actions/accounts";
import { toast } from "@/lib/toast";
import { reach } from "@/lib/reach";

interface Account {
  memberId: string;
  telegram: string;
  person: { id: string; label: string; camp: string; active: boolean } | null;
  isAsa: boolean;
  lastOpened: string;
}
interface RosterMan {
  id: string;
  label: string;
  camp: string;
}

export function AccountLinker({ accounts, people }: { accounts: Account[]; people: RosterMan[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const editing = accounts.find((a) => a.memberId === openId);

  return (
    <>
      <ul className="flex flex-col divide-y overflow-hidden rounded-2xl bg-card">
        {accounts.map((a) => (
          <li key={a.memberId}>
            <button className="press-row flex min-h-14 w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-muted/50" onClick={() => setOpenId(a.memberId)}>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-medium">{a.person?.label ?? a.telegram}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {[a.person && (a.person.active ? a.person.camp : "Off the roster"), a.isAsa && "ASA", a.person && a.telegram, `opened ${a.lastOpened}`].filter(Boolean).join(" · ")}
                </p>
              </div>
              {!a.person && <span className="shrink-0 rounded-full bg-issue/12 px-2 py-0.5 text-xs font-semibold text-issue">Not linked</span>}
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </button>
          </li>
        ))}
        {accounts.length === 0 && <li className="p-6 text-center text-sm text-muted-foreground">Nobody has opened the app from Telegram yet.</li>}
      </ul>

      <Drawer open={!!editing} onOpenChange={(o) => !o && setOpenId(null)}>
        <DrawerContent>{editing && <LinkForm key={editing.memberId} account={editing} people={people} onDone={() => setOpenId(null)} />}</DrawerContent>
      </Drawer>
    </>
  );
}

function LinkForm({ account, people, onDone }: { account: Account; people: RosterMan[]; onDone: () => void }) {
  const [query, setQuery] = useState("");
  const [pending, startTransition] = useTransition();
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = words.length ? people.filter((p) => words.every((w) => `${p.label} ${p.camp}`.toLowerCase().includes(w))).slice(0, 8) : [];

  function save(personId: string | null) {
    startTransition(async () => {
      const res = await reach(linkTelegramAccount({ memberId: account.memberId, personId }));
      if (!res.ok) return void toast.error(res.error);
      const { name, now } = res.data;
      toast.success(personId ? `Linked to ${name}${now ? "" : ". It shows from the next time they open the app."}` : "Unlinked");
      onDone();
    });
  }

  return (
    <div className="flex flex-col gap-4 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
      <DrawerHeader className="px-0">
        <DrawerTitle className="text-lg">{account.telegram}</DrawerTitle>
        <DrawerDescription>{account.person ? `Linked to ${account.person.label}` : "Not linked to anyone on the roster yet"}</DrawerDescription>
      </DrawerHeader>
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={account.person ? "Search to link someone else" : "Search rank, name or camp"}
          aria-label="Search the roster"
          autoComplete="off"
          className="h-11 pl-9"
        />
      </div>
      {words.length > 0 && (
        <ul className="flex flex-col divide-y overflow-hidden rounded-2xl border">
          {matches.map((p) => (
            <li key={p.id}>
              <button
                disabled={pending}
                onClick={() => save(p.id)}
                className="press-row flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left hover:bg-muted/50 disabled:opacity-60"
              >
                <span className="truncate text-[15px] font-medium">{p.label}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{p.camp}</span>
              </button>
            </li>
          ))}
          {matches.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">Nobody on the roster who isn&apos;t linked already.</li>}
        </ul>
      )}
      {account.person && (
        <Button size="lg" variant="destructive" disabled={pending} onClick={() => save(null)}>
          {pending ? <Loader2 className="animate-spin" /> : <Unlink />} Unlink
        </Button>
      )}
    </div>
  );
}
