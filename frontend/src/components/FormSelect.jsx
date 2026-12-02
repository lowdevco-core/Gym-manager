import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'

const EMPTY = '__empty__' // Radix Select can't use '' as a value; map it both ways

/**
 * The app's dropdown. options: [[value, label], ...] or [{ value, label }].
 * onChange gets the value itself (not an event), so callers can do onChange={(v) => setX(v)}.
 */
export function FormSelect({ id, value, onChange, options, placeholder = 'Choose…', className, disabled, required, 'aria-label': ariaLabel }) {
  const items = options.map((o) => (Array.isArray(o) ? { value: o[0], label: o[1] } : o))
  return (
    <Select value={value === '' || value == null ? (items.some((o) => o.value === '') ? EMPTY : undefined) : String(value)}
      onValueChange={(v) => onChange(v === EMPTY ? '' : v)} disabled={disabled} required={required}>
      <SelectTrigger id={id} aria-label={ariaLabel} className={cn('h-9 w-full bg-card dark:bg-input/30', className)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {items.map((o) => (
          <SelectItem key={String(o.value)} value={o.value === '' ? EMPTY : String(o.value)}>{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
