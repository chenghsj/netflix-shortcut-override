const roundingMs = 50
export const SEEK_CONFIRMATION_MS = 3000

type Seek = {
  fromMs: number
  targetMs: number
  issuedAt: number
  awaitingSeeked: boolean
}

// Netflix can accept several seeks before its reported position catches up.
// Only positions explained by a request on this track qualify for correction.
export class SubtitleSeekHistory {
  private seeks: Seek[] = []

  get lastTargetMs() {
    return this.seeks.at(-1)?.targetMs
  }

  record(fromMs: number, targetMs: number) {
    this.seeks.push({ fromMs, targetMs, issuedAt: performance.now(), awaitingSeeked: true })
  }

  navigationPosition(currentMs: number, playbackRate: number): number {
    // Keep the last target for a rounded, paused landing even after older
    // clock readings are too old to explain a rapid press.
    const last = this.seeks.at(-1)
    if (!last) return currentMs

    const now = performance.now()
    this.seeks = this.seeks.filter(seek => now - seek.issuedAt <= SEEK_CONFIRMATION_MS)
    const couldHavePlayedFrom = (positionMs: number, seek: Seek) => {
      const elapsedMediaMs = (now - seek.issuedAt) * playbackRate
      return currentMs >= positionMs - roundingMs && currentMs <= positionMs + elapsedMediaMs + roundingMs
    }

    // An exact old clock reading can also be close to the new target for short cues.
    if (last.awaitingSeeked && this.seeks.some(seek => seek.fromMs === currentMs)) return last.targetMs
    // Allow real playback to advance after landing. A paused landing may round down.
    if (couldHavePlayedFrom(last.targetMs, last)) return Math.max(currentMs, last.targetMs)
    for (const seek of this.seeks) {
      if (couldHavePlayedFrom(seek.fromMs, seek)) return last.targetMs
      if (seek !== last && couldHavePlayedFrom(seek.targetMs, seek)) return last.targetMs
    }
    this.seeks = []
    return currentMs
  }

  consumeSeekEvent(type: 'seeking' | 'seeked', positionMs: number): boolean {
    const now = performance.now()
    const seek = this.seeks.find(candidate => candidate.awaitingSeeked &&
      now - candidate.issuedAt <= SEEK_CONFIRMATION_MS && Math.abs(positionMs - candidate.targetMs) <= roundingMs)
    if (!seek) return false
    if (type === 'seeked') seek.awaitingSeeked = false
    return true
  }

  isPausedAtTarget(video: HTMLVideoElement): boolean {
    const targetMs = this.lastTargetMs
    return targetMs !== undefined && video.paused && Math.abs(video.currentTime * 1000 - targetMs) <= roundingMs
  }
}
