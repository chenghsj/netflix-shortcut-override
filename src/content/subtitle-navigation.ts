import { findVideo } from './dom-utils'
import { SEEK_CONFIRMATION_MS, SubtitleSeekHistory } from './subtitle-seek-history'
import { normalizeNetflixTimedText } from '@/shared/netflix-subtitles'
import { subtitleTimings, subtitleTarget, type SubtitleTiming, SUBTITLE_NAVIGATION_FAILURE_COPY, type SubtitleNavigationFailureCode, SUBTITLE_NAVIGATION_COPY, type SubtitleNavigationAction } from '@/shared/subtitle-navigation'
import { resolveLocalePreference } from '@/shared/browser-locale'
import type { Locale, ShortcutSettings } from '@/shared/shortcut-types'
import type { NetflixPlaybackSession } from './netflix-playback-session'
import type { ShortcutRequest } from './shortcuts/shortcut-command-types'
import { getHintManager, type HintRequest } from './hints/hint-manager'
import { CAPTION_REQUEST_EVENT, CAPTION_RESPONSE_EVENT, readCaptionEvent } from '@/shared/netflix-caption-events'
import { getBrowserCapabilities } from '@/shared/browser-capabilities'
import { sendNetflixApi } from './netflix-api-client'
import type { CaptionLookup, CaptionMetadata } from '@/shared/netflix-api'

class SubtitleNavigationFailure extends Error {
  diagnostic?: string
  readonly code: SubtitleNavigationFailureCode
  constructor(code: SubtitleNavigationFailureCode) { super(code); this.code = code }
}
let requestId = 0
export function requestCaptionMetadata(signal?: AbortSignal, action: CaptionLookup = 'getCaptionMetadata'): Promise<CaptionMetadata> {
  return new Promise((resolve, reject) => {
    const id = `caption-${Date.now()}-${++requestId}`
    const cleanup = () => { window.clearTimeout(timer); window.removeEventListener(CAPTION_RESPONSE_EVENT, handler); signal?.removeEventListener('abort', abort) }
    const abort = () => { cleanup(); reject(new SubtitleNavigationFailure('bridge')) }
    const deliver = (value: unknown, error: unknown) => {
      cleanup()
      const metadata = value as Partial<CaptionMetadata> | null | undefined
      const validUrl = typeof metadata?.url === 'string' || (action === 'getCaptionSelection' && metadata?.url === null)
      if (!metadata || typeof metadata.key !== 'string' || typeof metadata.watchId !== 'string' || !validUrl || typeof metadata.currentMs !== 'number' || !Number.isFinite(metadata.currentMs)) {
        reject(new SubtitleNavigationFailure(typeof error === 'string' && ['watch', 'player', 'track', 'document'].includes(error) ? error as SubtitleNavigationFailureCode : 'bridge'))
      } else resolve(metadata as CaptionMetadata)
    }
    const handler = (event: Event) => {
      const detail = readCaptionEvent(event)
      if (detail?.id === id) deliver(detail.metadata, detail.error)
    }
    const timer = window.setTimeout(() => { cleanup(); reject(new SubtitleNavigationFailure('bridge')) }, 1000)
    if (signal?.aborted) { abort(); return }
    signal?.addEventListener('abort', abort, { once: true })
    if (!getBrowserCapabilities().requiresNetflixPageBridge) {
      // Firefox playback commands already use MAIN-world background injection.
      // Do not depend on a dynamically imported page bridge for metadata either.
      void sendNetflixApi(action).then(
        response => deliver(response.success ? response.result?.captionMetadata : null, response.result?.error),
        () => deliver(null, 'bridge'),
      )
      return
    }
    window.addEventListener(CAPTION_RESPONSE_EVENT, handler)
    window.dispatchEvent(new CustomEvent(CAPTION_REQUEST_EVENT, { detail: JSON.stringify({ source: 'shortcut-override', id, action }) }))
  })
}

function fetchCaption(url: string, watchId: string, signal: AbortSignal): Promise<{ text?: string; error?: boolean }> {
  return new Promise((resolve, reject) => {
    const cleanup = () => { window.clearTimeout(timer); signal.removeEventListener('abort', abort) }
    const abort = () => { cleanup(); reject(new SubtitleNavigationFailure('download')) }
    const timer = window.setTimeout(() => { cleanup(); reject(new SubtitleNavigationFailure('timeout')) }, 12_000)
    if (signal.aborted) { abort(); return }
    signal.addEventListener('abort', abort, { once: true })
    Promise.resolve(chrome.runtime.sendMessage({ type: 'FETCH_NETFLIX_CAPTION', url, watchId }))
      .then(response => {
        cleanup()
        if (response?.error || typeof response?.text !== 'string') {
          const failure = new SubtitleNavigationFailure(response?.code === 'CAPTION_PERMISSION_REQUIRED' ? 'permission' : response?.code === 'CAPTION_TIMEOUT' ? 'timeout' : 'download')
          if (typeof response?.code === 'string' && /^(CAPTION_[A-Z0-9_]+|VIDEO_CHANGED)$/.test(response.code)) failure.diagnostic = response.code
          reject(failure)
        }
        else resolve(response)
      }, () => { cleanup(); reject(new SubtitleNavigationFailure('download')) })
  })
}

type NavigationAction = Exclude<SubtitleNavigationAction, 'playback'>
type NavigationCommand = { action: NavigationAction; request?: ShortcutRequest }
type TrackTimings = { key: string; timings: SubtitleTiming[] }
type NavigationTrack = {
  key: string
  controller: AbortController
  history: SubtitleSeekHistory
}
type NavigationContext = {
  doc: Document
  video: HTMLVideoElement | null
  watchPath: string
  controller: AbortController
  commands: Set<NavigationCommand>
  lastScheduled?: Promise<{ finished: Promise<void> } | undefined>
  lastExecution?: Promise<void>
  track?: NavigationTrack
  lastSeekHistory?: SubtitleSeekHistory
  expectingPlay: boolean
}

async function downloadTimings(metadata: CaptionMetadata, doc: Document, locale: Locale, signal: AbortSignal) {
  if (metadata.url === null) throw new SubtitleNavigationFailure('document')
  const manager = getHintManager(doc)
  const loading: HintRequest = { type: 'text', label: SUBTITLE_NAVIGATION_COPY[locale].loading, durationMs: null, loading: true }
  manager.show(loading)
  try {
    const response = await fetchCaption(metadata.url, metadata.watchId, signal)
    let timings: SubtitleTiming[]
    try { timings = subtitleTimings(normalizeNetflixTimedText(response.text ?? '')) }
    catch { throw new SubtitleNavigationFailure('parse') }
    if (!timings.length) throw new SubtitleNavigationFailure('parse')
    return timings
  } finally {
    manager.dismiss(loading)
  }
}

export function createSubtitleNavigation(getSettings: () => ShortcutSettings, session: NetflixPlaybackSession, onSeek: (request?: ShortcutRequest) => void) {
  const timingCache = new WeakMap<HTMLVideoElement | Document, TrackTimings>()
  let current: NavigationContext | null = null
  let idleTimer: number | undefined
  let stopObserving: (() => void) | undefined

  const cancel = () => {
    window.clearTimeout(idleTimer)
    stopObserving?.()
    stopObserving = undefined
    current?.controller.abort()
    current?.track?.controller.abort()
    current = null
  }
  const isCurrent = (context: NavigationContext) => current === context &&
    context.watchPath === document.location.pathname && context.doc.defaultView?.closed !== true &&
    context.video === findVideo(context.doc)

  const observePlayback = (context: NavigationContext, targets: EventTarget[], owner?: Window | null) => {
    const { doc } = context
    const onPlaybackChange = (event: Event) => {
      if (event.target !== context.video && event.target !== findVideo(doc)) return
      if (event.type === 'play' && context.expectingPlay && event.target === context.video) {
        context.expectingPlay = false
        return
      }
      if ((event.type === 'seeking' || event.type === 'seeked') && context.video && event.target === context.video) {
        // A track can change before the video reports the last issued seek.
        const ownSeek = context.lastSeekHistory?.consumeSeekEvent(event.type, context.video.currentTime * 1000)
        // A manual seek cancels on seeking. Its later completion can arrive
        // after the user has already pressed a new subtitle shortcut.
        if (ownSeek || event.type === 'seeked') return
      }
      cancel()
    }
    // The PiP window has its own DOM realm. Remove listeners explicitly
    // instead of passing the source window's AbortSignal to its EventTargets.
    const cleanups: (() => void)[] = []
    const listen = (target: EventTarget, type: string, listener: EventListener) => {
      target.addEventListener(type, listener, true)
      cleanups.push(() => target.removeEventListener(type, listener, true))
    }
    const mediaEvents = ['play', 'pause', 'seeking', 'seeked', 'emptied']
    if (owner) listen(owner, 'pagehide', cancel)
    for (const target of targets) {
      for (const type of mediaEvents) listen(target, type, onPlaybackChange)
    }
    return () => cleanups.forEach(remove => remove())
  }

  const enabled = (context: NavigationContext, command: NavigationCommand) => {
    const settings = getSettings()
    return isCurrent(context) && context.commands.has(command) && settings.enabled &&
      settings.subtitleNavigation.enabled && settings.subtitleNavigation.bindings[command.action].enabled
  }

  const showFailure = (doc: Document, error: unknown) => {
    const failure = error instanceof SubtitleNavigationFailure ? error : null
    const locale = resolveLocalePreference(getSettings().locale)
    const label = SUBTITLE_NAVIGATION_FAILURE_COPY[locale][failure?.code ?? 'download']
    getHintManager(doc).show({ type: 'text', label: failure?.diagnostic ? `${label} (${failure.diagnostic})` : label })
  }

  const executeCommand = async (context: NavigationContext, command: NavigationCommand, track: NavigationTrack, selection: CaptionMetadata, queued: boolean) => {
    const { action, request } = command
    const { doc, video } = context
    const { history, controller: { signal } } = track
    if (signal.aborted || !enabled(context, command)) return
    const owner = video ?? doc
    let cached = timingCache.get(owner)
    // Chromium reads the selection synchronously at keydown. Firefox can
    // deliver its background snapshot after the user has switched tracks.
    let refreshSelection = queued || !getBrowserCapabilities().requiresNetflixPageBridge
    if (cached?.key !== track.key) {
      let metadata = selection
      if (selection.url === null) {
        // The selection read discovered a new track. Resolve its delivery URL.
        metadata = await requestCaptionMetadata(signal)
        if (signal.aborted || !enabled(context, command)) return
        if (metadata.key !== track.key) return track.controller.abort()
      }
      const locale = resolveLocalePreference(getSettings().locale)
      const timings = await downloadTimings(metadata, doc, locale, signal)
      if (signal.aborted || !isCurrent(context)) return
      cached = { key: track.key, timings }
      timingCache.set(owner, cached)
      refreshSelection = true
    }
    const latest = refreshSelection ? await requestCaptionMetadata(signal, 'getCaptionSelection') : selection
    if (signal.aborted || !enabled(context, command)) return
    if (latest.key !== track.key) return track.controller.abort()
    const rate = video && !video.paused ? video.playbackRate : 0
    const position = history.navigationPosition(latest.currentMs, rate)
    const target = subtitleTarget(cached.timings, position, action)
    if (target === null) return

    history.record(latest.currentMs, target)
    context.lastSeekHistory = history
    onSeek(request)
    const result = await session.seekTo(target)
    if (signal.aborted || !isCurrent(context)) return
    if (result.failureLabel) throw new SubtitleNavigationFailure('seek')
    if (action !== 'replay' || !video || !enabled(context, command)) return

    // A seek reply can arrive after a track change or a manual playback action.
    const afterSeek = await requestCaptionMetadata(signal, 'getCaptionSelection')
    if (signal.aborted || !enabled(context, command)) return
    if (afterSeek.key !== track.key) return track.controller.abort()
    context.expectingPlay = video.paused
    const played = await session.play(video)
    if (played.failureLabel) throw new SubtitleNavigationFailure('seek')
  }

  const finishQueue = (context: NavigationContext) => {
    if (current !== context || context.commands.size) return
    context.lastScheduled = undefined
    context.lastExecution = undefined
    const { video, track } = context
    if (!video || !track || track.history.lastTargetMs === undefined || track.controller.signal.aborted || !isCurrent(context)) {
      cancel()
      return
    }

    stopObserving?.()
    stopObserving = observePlayback(context, [video])
    idleTimer = window.setTimeout(() => {
      if (!track.history.isPausedAtTarget(video)) cancel()
    }, SEEK_CONFIRMATION_MS)
  }

  const enqueue = (context: NavigationContext, command: NavigationCommand, metadata: CaptionMetadata, queued: boolean) => {
    if (!context.track || context.track.key !== metadata.key || context.track.controller.signal.aborted) {
      context.track?.controller.abort()
      context.track = { key: metadata.key, controller: new AbortController(), history: new SubtitleSeekHistory() }
    }
    const track = context.track
    const run = async () => {
      try {
        await executeCommand(context, command, track, metadata, queued)
      } catch (error) {
        if (!track.controller.signal.aborted && isCurrent(context)) {
          showFailure(context.doc, error)
          track.controller.abort()
        }
      }
    }
    // An old download can be aborted immediately. A seek already sent to the
    // player must settle before the next command sends another seek.
    context.lastExecution = context.lastExecution ? context.lastExecution.then(run) : run()
    return context.lastExecution
  }

  // Read the track at keydown. Schedule presses in receipt order even if the
  // bridge replies out of order. Admitting a new track aborts the old download.
  const scheduleCommand = async (context: NavigationContext, command: NavigationCommand) => {
    const previous = context.lastScheduled
    let selected: CaptionMetadata | SubtitleNavigationFailure
    try {
      const action = timingCache.has(context.video ?? context.doc) ? 'getCaptionSelection' : 'getCaptionMetadata'
      selected = await requestCaptionMetadata(context.controller.signal, action)
    } catch (error) {
      selected = error instanceof SubtitleNavigationFailure ? error : new SubtitleNavigationFailure('bridge')
    }
    if (previous) await previous
    if (!enabled(context, command)) return
    if (selected instanceof SubtitleNavigationFailure) {
      context.track?.controller.abort()
      showFailure(context.doc, selected)
      return
    }
    return { finished: enqueue(context, command, selected, previous !== undefined) }
  }

  return {
    cancel,
    updateSettings(settings: ShortcutSettings) {
      if (!settings.enabled || !settings.subtitleNavigation.enabled) return cancel()
      if (!current?.commands.size) return
      for (const command of current.commands) {
        if (!settings.subtitleNavigation.bindings[command.action].enabled) current.commands.delete(command)
      }
      if (!current.commands.size) cancel()
    },
    async execute(action: NavigationAction, doc: Document, request?: ShortcutRequest): Promise<void> {
      window.clearTimeout(idleTimer)
      if (!current || current.doc !== doc || !isCurrent(current)) {
        cancel()
        current = {
          doc, video: findVideo(doc), watchPath: document.location.pathname, controller: new AbortController(),
          commands: new Set(), expectingPlay: false,
        }
      }
      const context = current
      if (!context.commands.size) {
        stopObserving?.()
        stopObserving = observePlayback(context, doc === document ? [doc] : [doc, document], doc.defaultView)
      }
      const command = { action, request }
      context.commands.add(command)

      const scheduled = scheduleCommand(context, command)
      context.lastScheduled = scheduled
      try {
        const job = await scheduled
        await job?.finished
      } finally {
        if (context.commands.delete(command)) finishQueue(context)
      }
    },
  }
}
