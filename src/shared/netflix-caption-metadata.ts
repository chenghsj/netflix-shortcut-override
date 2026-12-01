import { executeNetflixPageApi } from './netflix-page-api-executor'
import type { CaptionLookup } from './netflix-api'

export function getCaptionMetadata(action: CaptionLookup = 'getCaptionMetadata') {
  const result = executeNetflixPageApi(action)
  if (!result.captionMetadata) {
    const code = result.error
    throw new Error(code && ['watch', 'player', 'track', 'document'].includes(code) ? code : 'player')
  }
  return result.captionMetadata
}
