import { Button } from '@/components/app-ui/button'
import type { Copy } from '@/shared/i18n'

export function SettingsLoadError({ copy, message, onRetry }: {
  copy: Pick<Copy, 'settingsLoadError' | 'retry'>
  message: string
  onRetry: () => void
}) {
  return <div className="flex flex-col items-start gap-2">
    <p role="alert" className="break-words text-sm">
      {copy.settingsLoadError}
      {message && <span className="block text-xs">{message}</span>}
    </p>
    <Button type="button" variant="outline" size="sm" onClick={onRetry}>{copy.retry}</Button>
  </div>
}
