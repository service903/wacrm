'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'

import { SetupList } from '@/components/setup/setup-list'
import { useSetupSteps } from '@/components/setup/use-setup-steps'
import { buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'

export function SetupChecklist() {
  const t = useTranslations('Dashboard.overview.setup')
  const steps = useSetupSteps(true)
  if (!steps) return null
  const required = steps.filter((s) => !s.optional)

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>{t('progress', { done: required.filter((s) => s.done).length, total: required.length })}</CardDescription>
        </CardHeader>
        <CardContent>
          <SetupList steps={steps} />
        </CardContent>
      </Card>
      <Card className="justify-center">
        <CardContent className="py-8 text-center">
          <p className="text-sm font-semibold text-foreground">{t('previewTitle')}</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{t('previewHint')}</p>
          <Link href="/inbox" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'mt-4')}>
            {t('previewAction')}
          </Link>
        </CardContent>
      </Card>
    </div>
  )
}
