'use client';

import { Search, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
  autoFocus?: boolean;
}

/**
 * The standard list search box — same look as the Contacts search, with
 * a clear (×) button once something is typed and Esc to clear.
 */
export function SearchInput({
  value,
  onChange,
  placeholder,
  className,
  autoFocus,
}: SearchInputProps) {
  const t = useTranslations('UiPrimitives');
  return (
    <div className={cn('relative w-full max-w-sm', className)}>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            e.stopPropagation();
            onChange('');
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        className="border-border bg-card pl-8 pr-8 text-foreground placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label={t('clearSearch')}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}

/** Shown in place of a list when the search matches nothing. */
export function NoSearchResults({ query }: { query: string }) {
  const t = useTranslations('UiPrimitives');
  return (
    <div className="flex h-32 flex-col items-center justify-center rounded-xl border border-dashed border-border text-center">
      <Search aria-hidden="true" className="mb-2 size-5 text-muted-foreground" />
      <p className="text-sm text-muted-foreground">{t('noSearchResults', { query })}</p>
    </div>
  );
}
