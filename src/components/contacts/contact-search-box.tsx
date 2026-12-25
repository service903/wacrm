"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { useTranslations } from "next-intl";

import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/use-auth";
import { contactSearchFilter } from "@/lib/contacts/search-filter";
import { createClient } from "@/lib/supabase/client";
import type { Contact } from "@/types";

const LIMIT = 8;

/** Type a name or number, choose a saved contact. Shows nothing until typed. */
export function ContactSearchBox({ id, onPick }: { id: string; onPick: (contact: Contact) => void }) {
  const t = useTranslations("ContactSearch");
  const { accountId } = useAuth();
  const [text, setText] = useState("");
  const [found, setFound] = useState<Contact[] | null>(null);
  const [active, setActive] = useState(0);
  // The list shows only while the box is in use, so it never stays in the way.
  const [focused, setFocused] = useState(false);
  const seq = useRef(0);
  const filter = contactSearchFilter(text);

  useEffect(() => {
    const mine = ++seq.current;
    if (!filter || !accountId) return;
    const timer = setTimeout(async () => {
      const { data, error } = await createClient()
        .from("contacts")
        .select("*")
        .eq("account_id", accountId)
        .or(filter)
        .order("name")
        .limit(LIMIT);
      if (mine !== seq.current) return;
      setFound(error ? [] : ((data ?? []) as Contact[]));
      setActive(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [filter, accountId]);

  const close = () => {
    setText("");
    setFound(null);
  };
  const pick = (c: Contact) => {
    onPick(c);
    close();
  };
  const open = focused && Boolean(filter);

  return (
    <div>
      <div className="relative">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open && found?.[active] ? `${id}-${active}` : undefined}
        autoComplete="off"
        className="pl-8"
        placeholder={t("placeholder")}
        value={text}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          setText(e.target.value);
          setFound(null);
        }}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === "Escape") {
            // Closes the list, not the whole form.
            e.preventDefault();
            e.stopPropagation();
            close();
          } else if (found?.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setActive((i) => (i + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length);
          } else if (e.key === "Enter" && found?.[active]) {
            e.preventDefault();
            pick(found[active]);
          }
        }}
      />
      </div>
      {/* In the flow of the form, so the fields below move down instead of being covered. */}
      {open && (
        <ul
          id={`${id}-list`}
          role="listbox"
          // Keeps the box focused while a name is tapped.
          onMouseDown={(e) => e.preventDefault()}
          className="mt-1 max-h-48 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md"
        >
          {found === null ? (
            <li className="p-2"><Loader2 className="size-4 animate-spin text-muted-foreground" /></li>
          ) : found.length === 0 ? (
            <li className="p-2 text-sm text-muted-foreground">{t("none")}</li>
          ) : (
            found.map((c, i) => (
              <li
                key={c.id}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                onClick={() => pick(c)}
                className={`cursor-pointer rounded-md px-2 py-1.5 text-sm hover:bg-muted ${i === active ? "bg-muted" : ""}`}
              >
                <div className="truncate font-medium text-foreground">{c.name || c.phone}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {[c.phone, c.company].filter(Boolean).join(" · ")}
                </div>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
