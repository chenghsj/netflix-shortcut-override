import type { NetflixApiAction, NetflixPageResult } from '@/shared/netflix-api'
import type { SubtitleFavorite } from '@/shared/subtitle-favorites'
import type { AudioFavorite } from '@/shared/audio-favorites'

type NetflixAudioTrack = {
  id?: string
  trackId?: string
  new_track_id?: string
  bcp47?: string
  language?: string
  displayName?: string
  isSelected?: boolean
  selected?: boolean
  rawTrackType?: string
  trackType?: string
  isAssistive?: boolean
}

type NetflixPlayer = {
  play(): void
  pause(): void
  seek(time: number): void
  getInternalPlayer?(): {
    seek?(time: number, cause?: unknown, segmentId?: unknown, forcePreciseSeeking?: boolean): void
    playback?: {
      presentingState?: { value?: number }
      timedTextManager?: {
        shouldShowTimedText?: boolean
        timedTextTimer?: {
          updatedForMediaTime?: number
          getMediaTime?(): number
          manager?: { getCurrentAndNextSubtitles?(time: number): unknown[] | null }
        }
        updateActiveEntry?(): void
      }
    }
  } | null
  getCurrentTime(): number
  getDuration?(): number
  getPaused?(): boolean
  getDiagnostics?(): { getGroups?(): Record<string, unknown>[] }
  setVolume(value: number): void
  setMuted(value: boolean): void
  getAudioTrack?(): NetflixAudioTrack | null | undefined
  getTimedAudioTrack?(): NetflixAudioTrack | null | undefined
  getAudioTrackList?(): NetflixAudioTrack[]
  setAudioTrack?(track: NetflixAudioTrack): void
  getTextTrackList?(): NetflixTextTrack[]
  getTimedTextTrackList?(): NetflixTextTrack[]
  getTextTrack?(): NetflixTextTrack | null | undefined
  getTimedTextTrack?(): NetflixTextTrack | null | undefined
  setTextTrack?(track: NetflixTextTrack): void
  setTimedTextTrack?(track: NetflixTextTrack): void
  getTimedTextVisibility?(): boolean
  setTimedTextVisibility?(visible: boolean): void
}

type NetflixTextTrack = {
  id?: string
  trackId?: string
  new_track_id?: string
  bcp47?: string
  language?: string
  displayName?: string
  isNoneTrack?: boolean
  isForcedNarrative?: boolean
  rawTrackType?: string
  trackType?: string
  isSelected?: boolean
  selected?: boolean
}

type NetflixTextTrackReference = Pick<
  NetflixTextTrack,
  'id' | 'trackId' | 'new_track_id' | 'bcp47' | 'language' | 'displayName'
>

type NetflixVideoPlayerApi = {
  getAllPlayerSessionIds(): string[]
  getVideoPlayerBySessionId(id: string): NetflixPlayer | null | undefined
}

type NetflixWindow = typeof window & {
  __shortcutOverrideCancelSubtitleRefresh?: () => void
  __shortcutOverrideFrameStep?: {
    player: NetflixPlayer
    video: HTMLVideoElement | null
    watchPath: string
    minTime: number
    maxTime: number
    targetTime: number
    clear(): void
  }
  documentPictureInPicture?: {
    window?: Window | null
  }
  netflix?: {
    appContext?: {
      state?: {
        playerApp?: {
          getAPI(): { videoPlayer: NetflixVideoPlayerApi }
        }
      }
    }
  }
  __shortcutOverrideSubtitleState?: {
    lastTrack?: NetflixTextTrackReference
    lastOffTrack?: NetflixTextTrackReference
    subtitlesEnabled?: boolean
    hiddenWithoutOffTrack?: boolean
    hiddenWatchPath?: string
    hiddenTrackId?: string | null
  }
}

export const executeNetflixPageApi = (
  action: NetflixApiAction,
  value?: number,
  subtitleFavorites: readonly SubtitleFavorite[] = [],
  audioFavorites: readonly AudioFavorite[] = []
): NetflixPageResult => {
  // chrome.scripting.executeScript serializes this function without its module
  // scope, so every runtime dependency must remain inside this function body.
  function allowedNetflixSubtitleUrl(input: string): boolean {
    try {
      const url = new URL(input);
      const host = url.hostname.toLowerCase();
      return (
        url.protocol === "https:" &&
        !url.username &&
        !url.password &&
        (!url.port || url.port === "443") &&
        ["netflix.com", "nflxvideo.net"].some(
          domain => host === domain || host.endsWith("." + domain),
        )
      );
    } catch {
      return false;
    }
  }

  function subtitleUrlFromTrack(track: unknown): string | null {
    if (!track || typeof track !== "object") return null;
    const source = track as Record<string, unknown>;
    // Traverse only known subtitle delivery fields, not arbitrary player internals.
    function readableUrl(value: unknown, depth = 0): string | null {
      if (typeof value === "string") return allowedNetflixSubtitleUrl(value) ? value : null;
      if (!value || typeof value !== "object" || depth > 5) return null;
      const entries = Array.isArray(value) ? value.slice(0, 100) : Object.values(value).slice(0, 100);
      for (const entry of entries) {
        const url = readableUrl(entry, depth + 1);
        if (url) return url;
      }
      return null;
    }
    const entries: unknown[] = [];
    if (source.ttDownloadables && typeof source.ttDownloadables === "object") {
      const downloadables = source.ttDownloadables as Record<string, unknown>;
      for (const name of [
        "webvtt-lssdh-ios8",
        "webvtt-lssdh",
        "dfxp-ls-sdh",
        "imsc1.1",
        "simplesdh",
      ]) {
        if (name in downloadables) entries.push(downloadables[name]);
      }
    }
    entries.push(source.urls, source.downloadUrls, source.url);
    for (const entry of entries) {
      const url = readableUrl(entry);
      if (url) return url;
    }
    return null;
  }

  type NetflixCaptionTrack = NetflixTextTrack
  const trackIds = (track: NetflixCaptionTrack | null | undefined): string[] =>
    [track?.trackId, track?.new_track_id, track?.id].filter((id): id is string => Boolean(id))
  const matchesTrackIds = (
    track: NetflixCaptionTrack | null | undefined,
    wantedIds: readonly string[]
  ): boolean => trackIds(track).some(id => wantedIds.includes(id))
  const isNoneTextTrack = (track: NetflixCaptionTrack | null | undefined): boolean =>
    track?.isNoneTrack === true
  const isForcedNarrativeTextTrack = (track: NetflixCaptionTrack | null | undefined): boolean =>
    track?.isForcedNarrative === true ||
    track?.rawTrackType === 'FORCED_NARRATIVE' ||
    track?.trackType === 'FORCED_NARRATIVE'
  const isOffTextTrack = (track: NetflixCaptionTrack | null | undefined): boolean =>
    isNoneTextTrack(track) || isForcedNarrativeTextTrack(track)

  function findInternalTrackUrl(
    player: CaptionPlayer, shared: readonly unknown[], wantedIds: readonly string[], watchId: string, sessionId: string,
  ): string | null {
    type Scope = 'unscoped' | 'current' | 'foreign'
    const sharedObjects = new WeakSet<object>()
    let url: string | null = null

    function scopeForRecord(properties: PropertyDescriptorMap, inherited: Scope): Scope {
      if (inherited === 'foreign') return 'foreign'
      const title = properties.movieId?.value ?? properties.viewableId?.value ?? properties.watchId?.value
      const session = properties.sessionId?.value
      const hasTitle = typeof title === 'string' || typeof title === 'number'
      const hasSession = typeof session === 'string' || typeof session === 'number'
      if (hasTitle && String(title) !== watchId) return 'foreign'
      if (hasSession && String(session) !== sessionId) return 'foreign'
      return hasTitle || hasSession ? 'current' : inherited
    }

    // Inspect the shared catalogue first. A player's reference into an
    // unlabelled shared list cannot establish ownership of its tracks.
    function scan(roots: readonly unknown[], source: 'shared' | 'player', initialScope: Scope): boolean {
      const sharedRegistry = source === 'shared'
      const visited = { unscoped: new WeakSet<object>(), current: new WeakSet<object>(), foreign: new WeakSet<object>() }
      const pending: { value: object; scope: Scope }[] = []
      let complete = true
      function visit(value: unknown, scope: Scope) {
        if (!value || typeof value !== 'object' || visited[scope].has(value)) return
        // Enumerating a typed media buffer would allocate a descriptor for each element.
        if (ArrayBuffer.isView(value)) return
        if (sharedRegistry && value === player && !shared.includes(player)) return
        if (!sharedRegistry && sharedObjects.has(value)) return
        if (pending.length >= 30_000) {
          complete = false
          return
        }
        visited[scope].add(value)
        if (sharedRegistry) sharedObjects.add(value)
        pending.push({ value, scope })
      }

      for (const root of roots) visit(root, initialScope)
      for (const node of pending) {
        if (Array.isArray(node.value)) {
          for (const entry of node.value) visit(entry, node.scope)
          continue
        }
        let properties: PropertyDescriptorMap
        try { properties = Object.getOwnPropertyDescriptors(node.value) } catch { continue }
        const scope = scopeForRecord(properties, node.scope)
        if (scope === 'foreign' && !sharedRegistry) continue
        const matches = scope === 'current' && ['trackId', 'new_track_id', 'id'].some(
          name => wantedIds.includes(properties[name]?.value),
        )
        if (matches) {
          // Keep checking other representations for an Off flag after finding a URL.
          if (isOffTextTrack(node.value as NetflixCaptionTrack)) throw new Error('track')
          url ??= subtitleUrlFromTrack(node.value)
        }
        const keyedCatalogue = scope !== 'foreign' && (Object.hasOwn(properties, watchId) || Object.hasOwn(properties, sessionId))
        for (const [name, descriptor] of Object.entries(properties)) {
          if (!('value' in descriptor) || ['parentNode', 'ownerDocument', 'window', 'document'].includes(name)) continue
          let childScope = scope
          if (keyedCatalogue) childScope = name === watchId || name === sessionId ? 'current' : 'unscoped'
          visit(descriptor.value, childScope)
        }
      }
      return complete
    }

    const sharedComplete = scan(shared, 'shared', 'unscoped')
    let internal: unknown
    try { internal = player.getInternalPlayer?.() } catch { /* The public player may still have a catalogue. */ }
    // When the shared scan hit its limit, require an explicit title/session
    // identifier even on the player side of the graph.
    scan([player, internal], 'player', sharedComplete ? 'current' : 'unscoped')
    return url
  }

  type CaptionPlayer = {
    getCurrentTime(): number
    getInternalPlayer?(): unknown
    getTextTrack?(): NetflixCaptionTrack | string | null | undefined
    getTimedTextTrack?(): NetflixCaptionTrack | string | null | undefined
    getTextTrackList?(): NetflixCaptionTrack[]
    getTimedTextTrackList?(): NetflixCaptionTrack[]
  }
  type CaptionPage = typeof window & {
    netflix?: {
      player?: { MediaSession?: unknown }
    }
  }

  function readCaptionMetadata(page: CaptionPage, player: CaptionPlayer, sessionId: string, watchId: string) {
    const tracks: NetflixCaptionTrack[] = []
    for (const read of [player.getTextTrackList, player.getTimedTextTrackList]) {
      try {
        const list = read?.call(player)
        if (Array.isArray(list)) tracks.push(...list)
      } catch { /* Read the other supported API generation. */ }
    }
    let selected: NetflixCaptionTrack | string | null = null
    for (const read of [player.getTextTrack, player.getTimedTextTrack]) {
      try { selected = read?.call(player) ?? null } catch { /* Try the other API. */ }
      if (selected) break
    }
    if (!selected) selected = tracks.find(track => (track as NetflixCaptionTrack & { isSelected?: boolean; selected?: boolean }).isSelected || (track as NetflixCaptionTrack & { selected?: boolean }).selected) ?? null
    if (!selected || (typeof selected !== 'string' && isOffTextTrack(selected))) throw new Error('track')
    const wantedIds = typeof selected === 'string' ? [selected] : trackIds(selected)
    const id = wantedIds[0] ?? null
    if (!id) throw new Error('track')
    // The selected-track API can return only a reference; delivery URLs live in
    // the complete catalog. Match by identity, never silently pick a language.
    const candidates = tracks.filter(track => matchesTrackIds(track, wantedIds))
    if (candidates.some(isOffTextTrack)) throw new Error('track')
    const key = `${watchId}:${sessionId}:${id}`
    const snapshot = (url: string | null) => {
      const currentMs = player.getCurrentTime()
      if (!Number.isFinite(currentMs)) throw new Error('player')
      return { key, watchId, url, currentMs }
    }
    // An ID-only object can point to a track whose Off flags exist only in the internal catalogue.
    const hasExplicitFlags = (track: NetflixCaptionTrack) =>
      track.isNoneTrack === false && track.isForcedNarrative === false
    const needsInternalFlags = typeof selected === 'string' ||
      !(hasExplicitFlags(selected) || candidates.some(hasExplicitFlags))
    const readingObjectSelection = action === 'getCaptionSelection' && typeof selected !== 'string'
    if (readingObjectSelection && !needsInternalFlags) return snapshot(null)
    const aliases = [...new Set([...wantedIds, ...candidates.flatMap(trackIds)])]
    const publicUrl = (typeof selected === 'object' ? subtitleUrlFromTrack(selected) : null)
      ?? candidates.map(subtitleUrlFromTrack).find(Boolean)
    const internalUrl = needsInternalFlags || !publicUrl
      ? findInternalTrackUrl(player, [page.netflix?.player?.MediaSession, page.netflix?.player], aliases, watchId, sessionId)
      : null
    const url = publicUrl ?? internalUrl
    if (!url && !readingObjectSelection) throw new Error('document')
    return snapshot(url)
  }
  const defaultVolume = 0.1
  const clampVolume = (volume: number, fallback = defaultVolume): number => {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : fallback))
    return Number(clamped.toFixed(2))
  }
  const normalizeRestoreVolume = (volume: number): number => {
    if (!Number.isFinite(volume) || volume <= 0) return defaultVolume
    const restored = clampVolume(volume)
    return restored > 0 ? restored : defaultVolume
  }
  const getVideoArea = (video: HTMLVideoElement): number => {
    const rect = video.getBoundingClientRect()
    return Math.max(0, rect.width) * Math.max(0, rect.height)
  }
  const getFiniteVideoDuration = (video: HTMLVideoElement): number =>
    Number.isFinite(video.duration) ? Math.max(0, video.duration) : 0
  const preferSessionReferenceVideo = (
    left: HTMLVideoElement,
    right: HTMLVideoElement
  ): HTMLVideoElement => {
    const leftPlaying = !left.paused && !left.ended
    const rightPlaying = !right.paused && !right.ended
    if (leftPlaying !== rightPlaying) return leftPlaying ? left : right

    const leftArea = getVideoArea(left)
    const rightArea = getVideoArea(right)
    if (leftArea !== rightArea) return leftArea > rightArea ? left : right

    return getFiniteVideoDuration(left) >= getFiniteVideoDuration(right) ? left : right
  }
  const findSessionReferenceVideo = (pageWindow: NetflixWindow): HTMLVideoElement | null => {
    try {
      const pipVideo = pageWindow.documentPictureInPicture?.window?.document.querySelector('video')
      if (pipVideo) return pipVideo as HTMLVideoElement
    } catch {
      // The PiP window can disappear between reading the API and its document.
    }

    // This video is only a time reference for matching Netflix player sessions.
    // It is not the presentation-oriented selection used by shortcuts and PiP entry.
    return Array.from(document.querySelectorAll<HTMLVideoElement>('video')).reduce<HTMLVideoElement | null>(
      (preferred, candidate) =>
        preferred ? preferSessionReferenceVideo(preferred, candidate) : candidate,
      null
    )
  }
  const getPlayerCurrentTime = (player: NetflixPlayer): number | null => {
    try {
      const currentTime = player.getCurrentTime()
      return Number.isFinite(currentTime) ? currentTime : null
    } catch {
      return null
    }
  }
  const SUBTITLE_HIDDEN_ATTR = 'data-shortcut-override-subtitles-hidden'
  const SUBTITLE_HIDDEN_STYLE_ID = 'shortcut-override-subtitle-visibility-style'
  const setSubtitleDomHidden = (hidden: boolean): void => {
    const root = document.documentElement
    if (!root) return
    if (!hidden) {
      root.removeAttribute(SUBTITLE_HIDDEN_ATTR)
      return
    }
    if (!document.getElementById(SUBTITLE_HIDDEN_STYLE_ID)) {
      const style = document.createElement('style')
      style.id = SUBTITLE_HIDDEN_STYLE_ID
      style.textContent = `html[${SUBTITLE_HIDDEN_ATTR}="true"] .player-timedtext, html[${SUBTITLE_HIDDEN_ATTR}="true"] [data-uia="subtitle-text"] { display: none !important; }`
      ;(document.head ?? root).appendChild(style)
    }
    root.setAttribute(SUBTITLE_HIDDEN_ATTR, 'true')
  }
  const getTextTracks = (player: NetflixPlayer): NetflixTextTrack[] => {
    const tracks: NetflixTextTrack[] = []
    for (const read of [player.getTextTrackList, player.getTimedTextTrackList]) {
      try {
        for (const track of read?.call(player) ?? []) {
          if (track && !tracks.some(t => t === track || matchesTrackIds(t, trackIds(track)))) {
            tracks.push(track)
          }
        }
      } catch { /* Fall back to the other supported track-list API. */ }
    }
    return tracks
  }
  const getSelectedTextTrack = (
    player: NetflixPlayer,
    tracks: NetflixTextTrack[]
  ): NetflixTextTrack | null => {
    const selected =
      player.getTextTrack?.() ??
      player.getTimedTextTrack?.() ??
      tracks.find(track => track.isSelected === true || track.selected === true) ??
      null
    const match = selected ? tracks.find(track => matchesTrackIds(track, trackIds(selected))) : undefined
    return match && match !== selected ? { ...match, ...selected } : selected
  }
  const rememberTextTrack = (track: NetflixTextTrack): NetflixTextTrackReference => ({
    id: track.id,
    trackId: track.trackId,
    new_track_id: track.new_track_id,
    bcp47: track.bcp47,
    language: track.language,
    displayName: track.displayName,
  })
  const sameTrackLanguage = (
    left?: { bcp47?: string; language?: string } | null,
    right?: { bcp47?: string; language?: string } | null
  ): boolean => {
    if (left?.bcp47 && left.bcp47 === right?.bcp47) return true
    if (left?.language && left.language === right?.language) return true
    return false
  }
  const selectOffTextTrack = (
    player: NetflixPlayer,
    tracks: NetflixTextTrack[],
    setTextTrack: ((track: NetflixTextTrack) => void) | undefined,
    lastOffTrack: NetflixTextTrackReference | undefined
  ): NetflixTextTrack | null => {
    if (typeof setTextTrack !== 'function') return null

    const audioTrack = player.getAudioTrack?.() ?? player.getTimedAudioTrack?.()
    const offTracks = tracks.filter(isOffTextTrack)
    const forcedTracks = tracks.filter(isForcedNarrativeTextTrack)
    const rememberedOffTrack = offTracks.find(
      track =>
        matchesTrackIds(track, trackIds(lastOffTrack)) || sameTrackLanguage(track, lastOffTrack)
    )
    const audioForcedTrack = forcedTracks.find(track => sameTrackLanguage(track, audioTrack))
    const prioritizedCandidates = [
      rememberedOffTrack,
      ...tracks.filter(isNoneTextTrack),
      audioForcedTrack,
      ...forcedTracks,
    ]
    const candidates = prioritizedCandidates.filter(
      (track, index): track is NetflixTextTrack =>
        Boolean(track) && prioritizedCandidates.indexOf(track) === index
    )

    for (const [index, candidate] of candidates.entries()) {
      setTextTrack.call(player, candidate)
      const hasMoreCandidates = index < candidates.length - 1
      if (!hasMoreCandidates) return candidate

      const updatedTrack = getSelectedTextTrack(player, tracks)
      if (!updatedTrack || isOffTextTrack(updatedTrack) || updatedTrack === candidate) {
        return candidate
      }
    }
    return null
  }
  const findRememberedTextTrack = (
    tracks: NetflixTextTrack[],
    reference: NetflixTextTrackReference | undefined
  ): NetflixTextTrack | null => {
    const selectableTracks = tracks.filter(track => !isOffTextTrack(track))
    if (!reference) return selectableTracks[0] ?? null

    const referenceIds = trackIds(reference)
    const exactIdMatch = selectableTracks.find(track => matchesTrackIds(track, referenceIds))
    if (exactIdMatch) return exactIdMatch

    if (reference.displayName) {
      const languageAndLabelMatch = selectableTracks.find(
        track => sameTrackLanguage(track, reference) && track.displayName === reference.displayName
      )
      if (languageAndLabelMatch) return languageAndLabelMatch
    }

    const languageMatch = selectableTracks.find(track => sameTrackLanguage(track, reference))
    if (languageMatch) return languageMatch

    if (reference.displayName) {
      const labelMatch = selectableTracks.find(track => track.displayName === reference.displayName)
      if (labelMatch) return labelMatch
    }

    return selectableTracks[0] ?? null
  }
  const setFallbackSubtitleHidden = (
    player: NetflixPlayer,
    state: NonNullable<NetflixWindow['__shortcutOverrideSubtitleState']> | undefined,
    hidden: boolean,
    currentTrack?: NetflixTextTrack | null
  ): void => {
    player.setTimedTextVisibility?.(!hidden)
    setSubtitleDomHidden(hidden)
    if (!state) return
    state.hiddenWithoutOffTrack = hidden
    state.hiddenWatchPath = hidden ? location.pathname : undefined
    state.hiddenTrackId = hidden ? (trackIds(currentTrack)[0] ?? null) : undefined
  }
  const shouldKeepDomSubtitleHide = (
    state: NonNullable<NetflixWindow['__shortcutOverrideSubtitleState']> | undefined,
    currentTrack: NetflixTextTrack | null
  ): boolean => {
    if (state?.hiddenWithoutOffTrack !== true) return false
    if (state.hiddenWatchPath && state.hiddenWatchPath !== location.pathname) return false
    if (!currentTrack) return true
    if (isOffTextTrack(currentTrack)) return false
    if (state.hiddenTrackId && !matchesTrackIds(currentTrack, [state.hiddenTrackId])) return false
    return true
  }
  const syncFallbackSubtitleHide = (
    player: NetflixPlayer,
    state: NonNullable<NetflixWindow['__shortcutOverrideSubtitleState']> | undefined,
    currentTrack: NetflixTextTrack | null
  ): boolean => {
    const keepDomHidden = shouldKeepDomSubtitleHide(state, currentTrack)
    if (!keepDomHidden) {
      if (state?.hiddenWithoutOffTrack) {
        setFallbackSubtitleHidden(player, state, false)
      } else {
        setSubtitleDomHidden(false)
      }
    }
    return keepDomHidden || player.getTimedTextVisibility?.() === false
  }
  const resolveSubtitleOffMode = (player: NetflixPlayer, tracks: NetflixTextTrack[]): string => {
    if (tracks.some(isNoneTextTrack)) return 'none-track'
    if (tracks.some(isForcedNarrativeTextTrack)) return 'forced-narrative'
    if (typeof player.setTimedTextVisibility === 'function') return 'visibility-api'
    return 'dom-fallback'
  }
  const summarizeSubtitleDiagnostics = (player: NetflixPlayer): string => {
    const tracks = getTextTracks(player)
    if (tracks.length === 0) return '0 tracks'
    const selectableCount = tracks.filter(track => !isOffTextTrack(track)).length
    const offMode = resolveSubtitleOffMode(player, tracks)
    return `${selectableCount} selectable (${tracks.length} total, off: ${offMode})`
  }
  const getTextTrackLabel = (track: NetflixTextTrack): string | undefined =>
    track.displayName ?? track.bcp47 ?? track.language ?? track.id ?? track.trackId ?? track.new_track_id
  const readSubtitleState = (
    pageWindow: NetflixWindow,
    player: NetflixPlayer,
    result: NetflixPageResult
  ): void => {
    const currentTrack = getSelectedTextTrack(player, getTextTracks(player))
    if (!currentTrack) {
      throw new Error('Unable to determine the current Netflix subtitle track.')
    }
    const hiddenByFallback = syncFallbackSubtitleHide(
      player,
      pageWindow.__shortcutOverrideSubtitleState,
      currentTrack
    )
    result.subtitlesEnabled = !isOffTextTrack(currentTrack) && !hiddenByFallback
    result.subtitleTrack = getTextTrackLabel(currentTrack)
  }
  const toggleSubtitles = (
    pageWindow: NetflixWindow,
    player: NetflixPlayer,
    result: NetflixPageResult
  ): void => {
    const tracks = getTextTracks(player)
    const setTextTrack = player.setTextTrack ?? player.setTimedTextTrack
    const canToggleTrack = typeof setTextTrack === 'function'
    const canToggleVisibility = typeof player.setTimedTextVisibility === 'function'
    if (tracks.length === 0 || (!canToggleTrack && !canToggleVisibility)) {
      throw new Error('Netflix subtitle track API is unavailable.')
    }

    const state = pageWindow.__shortcutOverrideSubtitleState ?? {}
    const currentTrack = getSelectedTextTrack(player, tracks)
    if (currentTrack && isOffTextTrack(currentTrack)) {
      state.lastOffTrack = rememberTextTrack(currentTrack)
    }

    const hiddenByFallback = syncFallbackSubtitleHide(player, state, currentTrack)
    const currentlyEnabled = hiddenByFallback
      ? false
      : currentTrack
        ? !isOffTextTrack(currentTrack)
        : state.subtitlesEnabled
    if (currentlyEnabled === undefined) {
      throw new Error('Unable to determine the current Netflix subtitle track.')
    }

    if (currentlyEnabled) {
      if (currentTrack && !isOffTextTrack(currentTrack)) {
        state.lastTrack = rememberTextTrack(currentTrack)
      }
      const appliedOffTrack = selectOffTextTrack(player, tracks, setTextTrack, state.lastOffTrack)
      if (appliedOffTrack) {
        state.lastOffTrack = rememberTextTrack(appliedOffTrack)
        setFallbackSubtitleHidden(player, state, false)
        result.subtitleTrack = getTextTrackLabel(appliedOffTrack)
      } else {
        setFallbackSubtitleHidden(player, state, true, currentTrack)
        result.subtitleTrack = 'Off'
      }
      state.subtitlesEnabled = false
      result.subtitlesEnabled = false
    } else {
      setFallbackSubtitleHidden(player, state, false)
      const nextTrack = findRememberedTextTrack(tracks, state.lastTrack)
      if (!nextTrack) throw new Error('No Netflix subtitle track is available.')
      setTextTrack?.call(player, nextTrack)
      state.lastTrack = rememberTextTrack(nextTrack)
      state.subtitlesEnabled = true
      result.subtitlesEnabled = true
      result.subtitleTrack = getTextTrackLabel(nextTrack)
    }

    pageWindow.__shortcutOverrideSubtitleState = state
    result.subtitleToggleCalled = true
  }
  const isClosedCaption = (track: NetflixTextTrack): boolean => {
    const closedCaptionType = /^(?:assistive|closed_?captions)$/i
    return closedCaptionType.test(track.rawTrackType ?? '') ||
      closedCaptionType.test(track.trackType ?? '') ||
      /(?:\[CC\]|\(CC\)|（CC）)$/i.test(track.displayName?.trim() ?? '')
  }

  // Keep the matcher inside the executor because scripting.executeScript serializes it.
  const getTrackLocale = (track: NetflixTextTrack): Intl.Locale | undefined => {
    for (const language of [track.bcp47, track.language]) {
      if (typeof language !== 'string' || !language.trim()) continue
      try {
        const locale = new Intl.Locale(language.trim().replaceAll('_', '-'))
        if (locale.language !== 'und') return locale
      } catch { /* Try the next language field if Netflix supplied a label. */ }
    }
    return undefined
  }

  const getTrackScript = (locale: Intl.Locale): string | undefined => {
    if (locale.script || locale.language !== 'zh') return locale.script
    if (locale.region === 'TW' || locale.region === 'HK' || locale.region === 'MO') return 'Hant'
    if (locale.region === 'CN' || locale.region === 'SG') return 'Hans'
    return undefined
  }

  const matchesFavoriteLocale = (candidate: Intl.Locale, favorite: Intl.Locale): boolean => {
    if (candidate.language !== favorite.language) return false
    if (favorite.script && getTrackScript(candidate) !== favorite.script) return false
    if (favorite.region && candidate.region !== favorite.region) return false
    return true
  }

  const matchesRegionFallback = (candidate: Intl.Locale, favorite: Intl.Locale): boolean => {
    if (!favorite.region || candidate.region || candidate.language !== favorite.language) return false
    const script = getTrackScript(favorite)
    return !script || getTrackScript(candidate) === script
  }

  const orderFavoriteTracks = (selectable: NetflixTextTrack[]): NetflixTextTrack[] => {
    const candidates = selectable.flatMap(track => {
      const locale = getTrackLocale(track)
      return locale ? [{ track, locale, closedCaption: isClosedCaption(track) }] : []
    })
    const used = new Set<NetflixTextTrack>()
    const takeTrack = (closedCaption: boolean, matches: (locale: Intl.Locale) => boolean) => {
      const match = candidates.find(candidate =>
        candidate.closedCaption === closedCaption && !used.has(candidate.track) && matches(candidate.locale))
      if (match) used.add(match.track)
      return match?.track
    }

    const preferences = subtitleFavorites.map(({ language }) => new Intl.Locale(language))
    const ordered: (NetflixTextTrack | undefined)[] = preferences.map(() => undefined)

    const fillExactMatches = (closedCaption: boolean) => {
      preferences.forEach((locale, index) => {
        if (ordered[index]) return
        ordered[index] = takeTrack(closedCaption, candidate => candidate.baseName === locale.baseName)
      })
    }

    const fillLanguageMatches = (closedCaption: boolean, specificity: 'specific' | 'generic') => {
      preferences.forEach((locale, index) => {
        if (ordered[index]) return
        const preferenceSpecificity = locale.script || locale.region ? 'specific' : 'generic'
        if (preferenceSpecificity !== specificity) return
        ordered[index] = takeTrack(closedCaption, candidate => matchesFavoriteLocale(candidate, locale))
      })
    }

    // Exhaust regular matches before CC, reserving exact and specific choices in each pass.
    for (const closedCaption of [false, true]) {
      fillExactMatches(closedCaption)
      fillLanguageMatches(closedCaption, 'specific')
      fillLanguageMatches(closedCaption, 'generic')
    }
    // Try tracks without region tags after reserving exact and generic choices.
    for (const closedCaption of [false, true]) {
      preferences.forEach((locale, index) => {
        if (ordered[index]) return
        ordered[index] = takeTrack(closedCaption, candidate => matchesRegionFallback(candidate, locale))
      })
    }
    return ordered.filter(track => track !== undefined)
  }

  const cycleSubtitleTrack = (
    pageWindow: NetflixWindow,
    player: NetflixPlayer,
    result: NetflixPageResult,
    direction: -1 | 1
  ): void => {
    const tracks = getTextTracks(player)
    const selectable = tracks.filter(track => !isOffTextTrack(track))
    const candidates = subtitleFavorites.length ? orderFavoriteTracks(selectable) : selectable
    if (!candidates.length) {
      result.subtitleCycleOutcome = 'no-tracks-available'
      return
    }

    const setTextTrack = player.setTextTrack ?? player.setTimedTextTrack
    if (typeof setTextTrack !== 'function') {
      throw new Error('No selectable Netflix subtitle track is available.')
    }

    const state = pageWindow.__shortcutOverrideSubtitleState ?? {}
    const current = getSelectedTextTrack(player, tracks)
    const isVisible = current && !isOffTextTrack(current) &&
      !shouldKeepDomSubtitleHide(state, current) && player.getTimedTextVisibility?.() !== false
    let currentIndex = -1
    if (isVisible) {
      const currentIds = trackIds(current)
      currentIndex = candidates.findIndex(track =>
        track === current || matchesTrackIds(track, currentIds) ||
        (currentIds.length === 0 && current.displayName !== undefined &&
          track.displayName === current.displayName && sameTrackLanguage(track, current))
      )
    }
    const startIndex = direction === -1 ? candidates.length - 1 : 0
    const nextIndex = currentIndex < 0 ? startIndex : (currentIndex + direction + candidates.length) % candidates.length
    const next = candidates[nextIndex]
    if (nextIndex !== currentIndex) {
      setTextTrack.call(player, next)
      setFallbackSubtitleHidden(player, state, false)
    }
    state.lastTrack = rememberTextTrack(next)
    state.subtitlesEnabled = true
    pageWindow.__shortcutOverrideSubtitleState = state
    result.subtitlesEnabled = true
    result.subtitleTrack = getTextTrackLabel(next)
    result.subtitleTrackLanguage = getTrackLocale(next)?.baseName
    result.subtitleTrackIsClosedCaption = isClosedCaption(next)
  }

  const getVideoPlayerApi = (page: NetflixWindow) =>
    page.netflix?.appContext?.state?.playerApp?.getAPI().videoPlayer
  const selectPlayerSession = (
    videoPlayer: NetflixVideoPlayerApi,
    sessionIds: string[],
    playbackVideo: HTMLVideoElement | null
  ): { sessionId: string; player: NetflixPlayer } | null => {
    const players = sessionIds.flatMap(sessionId => {
      const player = videoPlayer.getVideoPlayerBySessionId(sessionId)
      return player ? [{ sessionId, player }] : []
    })
    if (players.length <= 1 || !playbackVideo || !Number.isFinite(playbackVideo.currentTime)) {
      return players[0] ?? null
    }

    const playbackTime = playbackVideo.currentTime * 1_000
    return players.reduce((closest, candidate) => {
      const closestTime = getPlayerCurrentTime(closest.player)
      const candidateTime = getPlayerCurrentTime(candidate.player)
      if (candidateTime === null) return closest
      if (closestTime === null) return candidate
      return Math.abs(candidateTime - playbackTime) < Math.abs(closestTime - playbackTime)
        ? candidate
        : closest
    })
  }
  const seekPrecisely = (player: NetflixPlayer, targetTime: number): void => {
    let internal: ReturnType<NonNullable<NetflixPlayer['getInternalPlayer']>> | undefined
    try { internal = player.getInternalPlayer?.() }
    catch { /* Older player implementations may not expose their internal transport. */ }
    if (typeof internal?.seek === 'function') {
      // The public facade forwards only the time argument. Cadmium's internal
      // transport accepts a fourth precision flag; without it, some players
      // align to an earlier subfragment and repeated subtitle/frame seeks stick.
      internal.seek(targetTime, undefined, undefined, true)
    } else {
      player.seek(targetTime)
    }
  }
  const preparePausedSubtitleRefresh = (
    page: NetflixWindow,
    { player, sessionId }: NonNullable<ReturnType<typeof selectPlayerSession>>,
    video: HTMLVideoElement | null,
    targetTime: number,
  ): (() => void) | undefined => {
    if (!video || !(player.getPaused?.() ?? video.paused)) return
    const seekCompletionTimeoutMs = 3_000
    const targetToleranceMs = 250
    const subtitleRetryIntervalMs = 16
    const waitingPresentingState = 1 // Cadmium's WAITING presentation state.
    const watchPath = location.pathname
    let retryTimer: number | undefined
    const cancel = () => {
      window.clearTimeout(expiryTimer)
      window.clearTimeout(retryTimer)
      video.removeEventListener('seeked', onSeeked)
      video.removeEventListener('seeking', cancel)
      video.removeEventListener('play', cancel)
      video.removeEventListener('emptied', cancel)
      if (page.__shortcutOverrideCancelSubtitleRefresh === cancel) delete page.__shortcutOverrideCancelSubtitleRefresh
    }
    const refresh = () => {
      retryTimer = undefined
      try {
        if (!video.isConnected || video.seeking || location.pathname !== watchPath || findSessionReferenceVideo(page) !== video) return
        const playerApi = getVideoPlayerApi(page)
        const current = playerApi && selectPlayerSession(playerApi, playerApi.getAllPlayerSessionIds(), video)
        if (current?.sessionId !== sessionId || current.player !== player) return
        const stillPaused = player.getPaused?.() ?? video.paused
        if (!stillPaused) return
        const nearTarget = Math.abs(player.getCurrentTime() - targetTime) <= targetToleranceMs
        if (!nearTarget) return
        const playback = player.getInternalPlayer?.()?.playback
        const manager = playback?.timedTextManager
        const timer = manager?.timedTextTimer
        if (!timer || !('updatedForMediaTime' in timer) || typeof manager?.updateActiveEntry !== 'function' || manager.shouldShowTimedText === false) return
        const mediaTime = timer.getMediaTime?.()
        // Cadmium returns null while the subtitle stream fills its buffer.
        // An empty list means the lookup completed with no cues.
        const subtitleBuffering = typeof mediaTime === 'number' &&
          timer.manager?.getCurrentAndNextSubtitles?.(mediaTime) === null
        if (playback?.presentingState?.value === waitingPresentingState || subtitleBuffering) {
          retryTimer = window.setTimeout(refresh, subtitleRetryIntervalMs)
          return
        }
        // Cadmium can cache an empty entry while a paused seek is in flight.
        // Recompute once presentation is ready, even when its media
        // time has not changed. The requested cue position stays unchanged.
        timer.updatedForMediaTime = undefined
        manager.updateActiveEntry()
      } catch { /* Optional native subtitle refresh must not fail the seek. */ }
      finally { if (retryTimer === undefined) cancel() }
    }
    const onSeeked = () => {
      video.addEventListener('seeking', cancel, { once: true })
      refresh()
    }
    const expiryTimer = window.setTimeout(cancel, seekCompletionTimeoutMs)
    video.addEventListener('seeked', onSeeked, { once: true })
    video.addEventListener('play', cancel, { once: true })
    video.addEventListener('emptied', cancel, { once: true })
    page.__shortcutOverrideCancelSubtitleRefresh = cancel
    return cancel
  }
  const stepFrame = (page: NetflixWindow, player: NetflixPlayer, video: HTMLVideoElement | null): void => {
    if (!(player.getPaused?.() ?? video?.paused)) {
      page.__shortcutOverrideFrameStep?.clear()
      player.pause()
    }
    const previous = page.__shortcutOverrideFrameStep
    const currentTime = player.getCurrentTime()
    const duration = player.getDuration?.() ?? (video ? video.duration * 1_000 : NaN)
    if (!Number.isFinite(currentTime) || !Number.isFinite(duration) || duration <= 0) {
      throw new Error('No finite Netflix playback position or duration is available.')
    }
    let frameRate = 24
    result.frameRateEstimated = true
    try {
      for (const group of player.getDiagnostics?.().getGroups?.() ?? []) {
        const rate = typeof group.Framerate === 'number' ? group.Framerate : Number.parseFloat(String(group.Framerate))
        if (Number.isFinite(rate) && rate > 0 && rate < 200) {
          frameRate = rate
          result.frameRateEstimated = false
          break
        }
      }
    } catch { /* Netflix does not expose diagnostics on every player. */ }
    result.frameRate = frameRate
    const frameDuration = 1_000 / frameRate
    const tolerance = Math.max(2, frameDuration / 2)
    // Tiny seeks may not update getCurrentTime immediately. Accumulate the
    // intended position while it still belongs to the same paused playback.
    const isBetween = (time: number, start: number, end: number): boolean =>
      time >= Math.min(start, end) - tolerance && time <= Math.max(start, end) + tolerance
    const canContinue = previous?.player === player && previous.video === video &&
      previous.watchPath === location.pathname && isBetween(currentTime, previous.minTime, previous.maxTime)
    const from = canContinue ? previous.targetTime : currentTime
    const targetTime = Math.max(0, Math.min(duration, from + (value === -1 ? -1 : 1) * frameDuration))
    previous?.clear()
    seekPrecisely(player, targetTime)
    result.currentTime = currentTime
    result.targetTime = targetTime
    result.seekCalled = true
    const state: NonNullable<NetflixWindow['__shortcutOverrideFrameStep']> = {
      player, video, watchPath: location.pathname,
      minTime: Math.min(canContinue ? previous.minTime : currentTime, targetTime),
      maxTime: Math.max(canContinue ? previous.maxTime : currentTime, targetTime), targetTime,
      clear: () => {
        video?.removeEventListener('play', state.clear)
        video?.removeEventListener('emptied', state.clear)
        video?.removeEventListener('seeked', onSeeked)
        if (page.__shortcutOverrideFrameStep === state) delete page.__shortcutOverrideFrameStep
      },
    }
    const onSeeked = () => {
      const observed = video ? video.currentTime * 1_000 : player.getCurrentTime()
      if (!isBetween(observed, state.minTime, state.maxTime)) state.clear()
      else if (Math.abs(observed - targetTime) <= tolerance) {
        state.minTime = targetTime
        state.maxTime = targetTime
      }
    }
    page.__shortcutOverrideFrameStep = state
    video?.addEventListener('play', state.clear)
    video?.addEventListener('emptied', state.clear)
    video?.addEventListener('seeked', onSeeked)
  }
  const isAudioDescription = (track: NetflixAudioTrack): boolean =>
    track.isAssistive === true ||
    /^(?:assistive|audio[ _-]?description)$/i.test(track.rawTrackType ?? '') ||
    /^(?:assistive|audio[ _-]?description)$/i.test(track.trackType ?? '') ||
    /audio[- ]?description|口述影像|視訊描述|视频描述|音声解説|音声ガイド|화면\s*해설/i.test(track.displayName ?? '')

  const orderFavoriteAudioTracks = (tracks: NetflixAudioTrack[]): NetflixAudioTrack[] => {
    const candidates = tracks.flatMap(track => {
      const locale = getTrackLocale(track)
      return locale ? [{ track, locale, audioDescription: isAudioDescription(track) }] : []
    })
    const preferences = audioFavorites.map(favorite => ({ ...favorite, locale: new Intl.Locale(favorite.language) }))
    const used = new Set<NetflixAudioTrack>()
    const ordered: (NetflixAudioTrack | undefined)[] = preferences.map(() => undefined)
    const fillMatches = (matches: (candidate: Intl.Locale, preference: Intl.Locale) => boolean) => {
      preferences.forEach((preference, index) => {
        if (ordered[index]) return
        const match = candidates.find(candidate => !used.has(candidate.track) &&
          candidate.audioDescription === preference.audioDescription && matches(candidate.locale, preference.locale))
        if (match) {
          used.add(match.track)
          ordered[index] = match.track
        }
      })
    }
    // Reserve exact and regional choices before generic language preferences.
    fillMatches((candidate, preference) => candidate.baseName === preference.baseName)
    fillMatches((candidate, preference) => Boolean(preference.script || preference.region) && matchesFavoriteLocale(candidate, preference))
    fillMatches((candidate, preference) => !preference.script && !preference.region && matchesFavoriteLocale(candidate, preference))
    fillMatches(matchesRegionFallback)
    return ordered.filter(track => track !== undefined)
  }

  const cycleAudioTrack = (player: NetflixPlayer): void => {
    const available: NetflixAudioTrack[] = []
    for (const track of player.getAudioTrackList?.() ?? []) {
      if (track && !available.some(candidate => candidate === track || matchesTrackIds(candidate, trackIds(track)))) {
        available.push(track)
      }
    }
    const tracks = audioFavorites.length ? orderFavoriteAudioTracks(available) : available
    if (!tracks.length) {
      result.audioCycleOutcome = 'no-tracks-available'
      return
    }
    const current = player.getAudioTrack?.() ?? player.getTimedAudioTrack?.() ??
      tracks.find(track => track.isSelected || track.selected)
    const currentIds = trackIds(current)
    const currentIndex = tracks.findIndex(track => track === current || matchesTrackIds(track, currentIds) ||
      (currentIds.length === 0 && current?.displayName !== undefined &&
        current.displayName === track.displayName && sameTrackLanguage(current, track)))
    const direction = value === -1 ? -1 : 1
    const nextIndex = currentIndex < 0 ? (direction === 1 ? 0 : tracks.length - 1) :
      (currentIndex + direction + tracks.length) % tracks.length
    const next = tracks[nextIndex]
    if (nextIndex === currentIndex) result.audioCycleOutcome = 'unchanged'
    else {
      if (!player.setAudioTrack) throw new Error('No Netflix audio track selection API is available.')
      player.setAudioTrack(next)
      result.audioTrackSwitchCalled = true
    }
    result.audioTrack = next.displayName
    result.audioTrackLanguage = next.bcp47 ?? next.language
    result.audioTrackIsAudioDescription = isAudioDescription(next)
  }
  const result: NetflixPageResult = {
    action,
    bridge: 'main-world',
    playerApiFound: false,
    sessionIds: [],
    playerFound: false,
    seekCalled: false,
  }
  try {
    const pageWindow = window as NetflixWindow
    const playerApi = getVideoPlayerApi(pageWindow)
    result.playerApiFound = Boolean(playerApi)
    const sessionIds = playerApi?.getAllPlayerSessionIds() ?? []
    result.sessionIds = sessionIds
    const video = playerApi ? findSessionReferenceVideo(pageWindow) : null
    const selected = playerApi ? selectPlayerSession(playerApi, sessionIds, video) : null
    result.sessionId = selected?.sessionId
    result.playerFound = Boolean(selected)
    if (action === 'play' || action === 'pause' || action === 'seek' || action === 'seekTo') {
      pageWindow.__shortcutOverrideFrameStep?.clear()
    }
    if (action === 'play' || action === 'pause' || action === 'seek' || action === 'seekTo' || action === 'stepFrame') {
      pageWindow.__shortcutOverrideCancelSubtitleRefresh?.()
    }

    if (action === 'getCaptionMetadata' || action === 'getCaptionSelection') {
      const watchId = location.pathname.match(/^\/watch\/(\d+)/)?.[1]
      if (!watchId) throw new Error('watch')
      if (!selected) throw new Error('player')
      result.captionMetadata = readCaptionMetadata(window as CaptionPage, selected.player, selected.sessionId, watchId)
    } else if (selected) {
      const { player } = selected
      if (action === 'diagnose') {
        // Diagnostics only inspect API availability and must not alter playback.
        result.subtitleDiagnostics = summarizeSubtitleDiagnostics(player)
      } else if (action === 'play') {
        player.play()
      } else if (action === 'pause') {
        player.pause()
      } else if (action === 'stepFrame') {
        stepFrame(pageWindow, player, video)
      } else if ((action === 'seek' || action === 'seekTo') && value !== undefined) {
        const currentTime = player.getCurrentTime()
        result.currentTime = currentTime
        result.targetTime = action === 'seek' ? currentTime + value : value
        if (action === 'seekTo') {
          let cancelRefresh: (() => void) | undefined
          try { cancelRefresh = preparePausedSubtitleRefresh(pageWindow, selected, video, result.targetTime) }
          catch { /* Optional refresh setup must not block the seek. */ }
          try { seekPrecisely(player, result.targetTime) }
          catch (error) { cancelRefresh?.(); throw error }
        } else player.seek(result.targetTime)
        result.seekCalled = true
      } else if (action === 'setVolume' && value !== undefined) {
        player.setVolume(clampVolume(value))
      } else if (action === 'setMuted') {
        player.setMuted(Boolean(value))
      } else if (action === 'unmuteWithVolume' && value !== undefined) {
        const restored = normalizeRestoreVolume(value)
        player.setVolume(restored)
        player.setMuted(false)
        player.setVolume(restored)
      } else if (action === 'getSubtitleState') {
        readSubtitleState(window as NetflixWindow, player, result)
      } else if (action === 'toggleSubtitles') {
        toggleSubtitles(window as NetflixWindow, player, result)
      } else if (action === 'cycleSubtitleTrack') {
        cycleSubtitleTrack(window as NetflixWindow, player, result, value === -1 ? -1 : 1)
      } else if (action === 'cycleAudioTrack') {
        cycleAudioTrack(player)
      }
    }
  } catch (error) {
    result.error = error instanceof Error ? error.message : 'Unable to access Netflix player API.'
  }

  return result
}
