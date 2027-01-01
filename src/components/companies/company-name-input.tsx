'use client';

import { useEffect, useState } from 'react';

import { Input } from '@/components/ui/input';
import { createClient } from '@/lib/supabase/client';

/** A company name box that suggests the companies already saved. */
export function CompanyNameInput({
  id,
  value,
  onChange,
  placeholder,
  className,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    createClient()
      .from('companies')
      .select('name')
      .order('name')
      .limit(1000)
      .then(({ data }) => {
        if (!cancelled && data) setNames(data.map((c) => c.name as string));
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <>
      <Input
        id={id}
        list={`${id}-names`}
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={className}
      />
      <datalist id={`${id}-names`}>
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
    </>
  );
}
