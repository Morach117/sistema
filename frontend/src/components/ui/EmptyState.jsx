import { Inbox } from 'lucide-react'
import { cn } from '@/lib/utils'

export default function EmptyState({
  className,
  description,
  icon: Icon = Inbox,
  title = 'Sin resultados',
}) {
  return (
    <div className={cn('flex min-h-40 flex-col items-center justify-center gap-2 px-4 py-10 text-center', className)}>
      <span className="workspace-empty-icon"><Icon className="h-6 w-6" strokeWidth={1.5} aria-hidden="true" /></span>
      <p className="font-semibold text-foreground">{title}</p>
      {description && <p className="max-w-md text-sm leading-5 text-muted-foreground">{description}</p>}
    </div>
  )
}
