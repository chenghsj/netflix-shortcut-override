import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { createSubtitleNavigation, requestCaptionMetadata } from './subtitle-navigation'
import { createNetflixPlaybackSession } from './netflix-playback-session'
import { getHintManager } from './hints/hint-manager'
import { DEFAULT_SETTINGS } from '@/shared/shortcut-settings'
import type { SubtitleNavigationAction } from '@/shared/shortcut-types'

const metadata = { key: '123:player:en', watchId: '123', url: 'https://a.nflxvideo.net/sub.vtt', currentMs: 3500 }
afterEach(() => { getHintManager(document).destroy(); vi.restoreAllMocks() })

it('jumps back to the immediately preceding subtitle when paused in the gap after it', async () => {
  const settings = structuredClone(DEFAULT_SETTINGS)
  settings.subtitleNavigation.enabled = true
  const session = createNetflixPlaybackSession()
  const seek = vi.spyOn(session, 'seekTo').mockResolvedValue({ response: { success: true }, failureLabel: null })
  vi.spyOn(chrome.runtime, 'sendMessage').mockImplementation(() => Promise.resolve({
    text: 'WEBVTT\n\n00:03:05.000 --> 00:03:08.000\nEarlier\n\n00:03:15.000 --> 00:03:18.000\nPrevious\n\n00:03:25.000 --> 00:03:28.000\nNext',
  }) as never)
  const respond = (event: Event) => window.dispatchEvent(new CustomEvent('shortcut-override:caption-response', {
    detail: JSON.stringify({ source: 'shortcut-override', id: JSON.parse((event as CustomEvent<string>).detail).id,
      metadata: { ...metadata, currentMs: 200_000 } }),
  }))
  window.addEventListener('shortcut-override:caption-request', respond)
  try {
    await createSubtitleNavigation(() => settings, session, vi.fn()).execute('previous', document)
    expect(seek).toHaveBeenCalledExactlyOnceWith(195_000)
  } finally { window.removeEventListener('shortcut-override:caption-request', respond) }
})

it('explains missing subtitle host access and allows retry after granting it', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Firefox/156.0')
  let granted = false
  vi.mocked(chrome.runtime.sendMessage).mockImplementation((message, callback) => {
    const response = (message as unknown as { type?: string }).type === 'FETCH_NETFLIX_CAPTION'
      ? granted ? { text: captionText } : { error: true, code: 'CAPTION_PERMISSION_REQUIRED' }
      : { success: true, result: { captionMetadata: metadata } }
    if (typeof callback === 'function') callback(response)
    return Promise.resolve(response) as never
  })
  const session = createNetflixPlaybackSession()
  const seek = vi.spyOn(session, 'seekTo').mockResolvedValue({ response: { success: true }, failureLabel: null })
  const settings = structuredClone(DEFAULT_SETTINGS)
  settings.locale = 'zh-TW'
  settings.subtitleNavigation.enabled = true
  settings.subtitleNavigation.bindings.replay = { enabled: true, key: { ...DEFAULT_SETTINGS.bindings.skipIntro.key } }
  const subtitleNavigation = createSubtitleNavigation(() => settings, session, vi.fn())
  await subtitleNavigation.execute('next', document)
  expect(document.getElementById('shortcut-override-text-hint-label')).toHaveTextContent('字幕來源未授權')
  expect(document.querySelector('[data-hint-loading]')).toBeNull()
  expect(seek).not.toHaveBeenCalled()
  granted = true
  await subtitleNavigation.execute('next', document)
  expect(seek).toHaveBeenCalledWith(6000)
})

it('gets subtitle metadata in Firefox without a page bridge', async () => {
  vi.useFakeTimers()
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Firefox/143.0')
  const send = vi.spyOn(chrome.runtime, 'sendMessage').mockImplementation((_message, callback) => {
    if ((_message as { type?: string }).type === 'FETCH_NETFLIX_CAPTION') {
      return Promise.resolve({ text: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nOne\n\n00:00:03.000 --> 00:00:04.000\nTwo\n\n00:00:06.000 --> 00:00:07.000\nThree' }) as never
    }
    const reply = { success: true, result: { captionMetadata: metadata } }
    if (typeof callback === 'function') callback(reply)
    return Promise.resolve(reply) as never
  })
  const outcome = requestCaptionMetadata().then(value => ({ metadata: value }), error => ({ error: error.message }))
  try {
    await vi.advanceTimersByTimeAsync(1001)
    expect(await outcome).toEqual({ metadata })
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'EXECUTE_NETFLIX_API', action: 'getCaptionMetadata' }), expect.any(Function))
    const video = document.createElement('video')
    document.body.append(video)
    try {
      const session = createNetflixPlaybackSession()
      const success = { response: { success: true }, failureLabel: null }
      const seek = vi.spyOn(session, 'seekTo').mockResolvedValue(success)
      const play = vi.spyOn(session, 'play').mockResolvedValue(success)
      const subtitleNavigation = createSubtitleNavigation(() => ({ ...DEFAULT_SETTINGS, subtitleNavigation: { ...DEFAULT_SETTINGS.subtitleNavigation, enabled: true, bindings: { ...DEFAULT_SETTINGS.subtitleNavigation.bindings, replay: { enabled: true, key: { ...DEFAULT_SETTINGS.bindings.skipIntro.key } } } } }), session, vi.fn())
      await subtitleNavigation.execute('next', document)
      expect(seek).toHaveBeenLastCalledWith(6000)
      await subtitleNavigation.execute('previous', document)
      expect(seek).toHaveBeenLastCalledWith(3000)
      expect(play).not.toHaveBeenCalled()
      await subtitleNavigation.execute('replay', document)
      expect(seek).toHaveBeenLastCalledWith(3000)
      expect(play).toHaveBeenCalledWith(video)
      expect(document.getElementById('shortcut-override-text-hint')).toBeNull()
    } finally { video.remove() }
  } finally { vi.useRealTimers() }
})

it('sends string metadata requests and ignores malformed or unrelated replies', async () => {
  const respond = (event: Event) => {
    expect(typeof (event as CustomEvent).detail).toBe('string')
    const { id } = JSON.parse((event as CustomEvent<string>).detail)
    for (const detail of ['{', 'null', JSON.stringify({ id, metadata }), JSON.stringify({ source: 'shortcut-override', id: 'other', metadata })]) {
      window.dispatchEvent(new CustomEvent('shortcut-override:caption-response', { detail }))
    }
    window.dispatchEvent(new CustomEvent('shortcut-override:caption-response', {
      detail: JSON.stringify({ source: 'shortcut-override', id, metadata }),
    }))
  }
  window.addEventListener('shortcut-override:caption-request', respond)
  try { await expect(requestCaptionMetadata()).resolves.toEqual(metadata) }
  finally { window.removeEventListener('shortcut-override:caption-request', respond) }
})

it('fetches once per track, preserves navigation state, and explicitly plays only replay', async () => {
  const video = document.createElement('video')
  document.body.append(video)
  const session = createNetflixPlaybackSession()
  const success = { response: { success: true }, failureLabel: null }
  const seek = vi.spyOn(session, 'seekTo').mockResolvedValue(success)
  const play = vi.spyOn(session, 'play').mockResolvedValue(success)
  const onSeek = vi.fn()
  const showHint = vi.spyOn(getHintManager(document), 'show')
  const fetch = vi.spyOn(chrome.runtime, 'sendMessage').mockImplementation(() => Promise.resolve({ text: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nOne\n\n00:00:03.000 --> 00:00:04.000\nTwo\n\n00:00:06.000 --> 00:00:07.000\nThree' }) as never)
  const respond = (event: Event) => {
    const { id } = JSON.parse((event as CustomEvent<string>).detail)
    window.dispatchEvent(new CustomEvent('shortcut-override:caption-response', { detail: JSON.stringify({ source: 'shortcut-override', id, metadata }) }))
  }
  window.addEventListener('shortcut-override:caption-request', respond)
  try {
    const subtitleNavigation = createSubtitleNavigation(() => ({ ...DEFAULT_SETTINGS, subtitleNavigation: { ...DEFAULT_SETTINGS.subtitleNavigation, enabled: true, bindings: { ...DEFAULT_SETTINGS.subtitleNavigation.bindings, replay: { enabled: true, key: { ...DEFAULT_SETTINGS.bindings.skipIntro.key } } } } }), session, onSeek)
    await subtitleNavigation.execute('next', document)
    expect(seek).toHaveBeenLastCalledWith(6000)
    expect(play).not.toHaveBeenCalled()
    await subtitleNavigation.execute('replay', document)
    expect(seek).toHaveBeenLastCalledWith(6000)
    expect(play).toHaveBeenCalledWith(video)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(onSeek).toHaveBeenCalledTimes(2)
    expect(showHint).toHaveBeenCalledExactlyOnceWith({ type: 'text', label: 'Loading subtitles…', durationMs: null, loading: true })
    expect(document.getElementById('shortcut-override-text-hint')).toBeNull()
  } finally { window.removeEventListener('shortcut-override:caption-request', respond); video.remove() }
})

it('does not seek when disabled while a subtitle download is pending', async () => {
  const session = createNetflixPlaybackSession()
  const seek = vi.spyOn(session, 'seekTo')
  let finish!: (value: { text: string }) => void
  vi.spyOn(chrome.runtime, 'sendMessage').mockImplementation(() => new Promise(resolve => { finish = resolve }) as never)
  const respond = (event: Event) => window.dispatchEvent(new CustomEvent('shortcut-override:caption-response', { detail: JSON.stringify({ source: 'shortcut-override', id: JSON.parse((event as CustomEvent<string>).detail).id, metadata }) }))
  window.addEventListener('shortcut-override:caption-request', respond)
  try {
    const subtitleNavigation = createSubtitleNavigation(() => ({ ...DEFAULT_SETTINGS, subtitleNavigation: { ...DEFAULT_SETTINGS.subtitleNavigation, enabled: true, bindings: { ...DEFAULT_SETTINGS.subtitleNavigation.bindings, replay: { enabled: true, key: { ...DEFAULT_SETTINGS.bindings.skipIntro.key } } } } }), session, vi.fn())
    const request = subtitleNavigation.execute('next', document)
    await Promise.resolve()
    subtitleNavigation.cancel()
    finish({ text: 'WEBVTT\n\n00:00:06.000 --> 00:00:07.000\nThree' })
    await request
    expect(seek).not.toHaveBeenCalled()
  } finally { window.removeEventListener('shortcut-override:caption-request', respond) }
})

it('ends a stalled subtitle delivery with an actionable timeout and allows retry', async () => {
  vi.useFakeTimers()
  const session = createNetflixPlaybackSession()
  const seek = vi.spyOn(session, 'seekTo')
  const deliver = vi.spyOn(chrome.runtime, 'sendMessage').mockImplementation(() => new Promise(() => {}) as never)
  const respond = (event: Event) => window.dispatchEvent(new CustomEvent('shortcut-override:caption-response', { detail: JSON.stringify({ source: 'shortcut-override', id: JSON.parse((event as CustomEvent<string>).detail).id, metadata }) }))
  window.addEventListener('shortcut-override:caption-request', respond)
  try {
    const subtitleNavigation = createSubtitleNavigation(() => ({ ...DEFAULT_SETTINGS, subtitleNavigation: { ...DEFAULT_SETTINGS.subtitleNavigation, enabled: true, bindings: { ...DEFAULT_SETTINGS.subtitleNavigation.bindings, replay: { enabled: true, key: { ...DEFAULT_SETTINGS.bindings.skipIntro.key } } } } }), session, vi.fn())
    void subtitleNavigation.execute('next', document)
    await vi.advanceTimersByTimeAsync(12500)
    expect(document.getElementById('shortcut-override-text-hint-label')).toHaveTextContent('Subtitle download timed out')
    expect(document.getElementById('shortcut-override-text-hint')?.querySelector('svg')).toBeNull()
    expect(document.querySelector('[data-hint-loading]')).toBeNull()
    expect(seek).not.toHaveBeenCalled()
    void subtitleNavigation.execute('next', document)
    await Promise.resolve()
    expect(deliver).toHaveBeenCalledTimes(2)
    subtitleNavigation.cancel()
    await vi.advanceTimersByTimeAsync(12500)
  } finally { window.removeEventListener('shortcut-override:caption-request', respond); vi.useRealTimers() }
})

const captionText = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nOne\n\n00:00:03.000 --> 00:00:04.000\nTwo\n\n00:00:06.000 --> 00:00:07.000\nTwo'

function pendingSubtitleNavigation(currentMs = metadata.currentMs) {
  const clock = { ...metadata, currentMs }
  const settings = structuredClone(DEFAULT_SETTINGS)
  settings.subtitleNavigation.enabled = true
  settings.subtitleNavigation.bindings.replay = { enabled: true, key: { ...DEFAULT_SETTINGS.bindings.skipIntro.key } }
  const video = document.createElement('video')
  document.body.append(video)
  const session = createNetflixPlaybackSession()
  const success = { response: { success: true }, failureLabel: null }
  const seek = vi.spyOn(session, 'seekTo').mockResolvedValue(success)
  const play = vi.spyOn(session, 'play').mockImplementation(async () => {
    video.dispatchEvent(new Event('play'))
    return success
  })
  const downloads: Array<(value: { text: string }) => void> = []
  const fetch = vi.spyOn(chrome.runtime, 'sendMessage').mockImplementation(() => new Promise(resolve => downloads.push(resolve)) as never)
  const respond = (event: Event) => window.dispatchEvent(new CustomEvent('shortcut-override:caption-response', { detail: JSON.stringify({ source: 'shortcut-override', id: JSON.parse((event as CustomEvent<string>).detail).id, metadata: clock }) }))
  window.addEventListener('shortcut-override:caption-request', respond)
  const subtitleNavigation = createSubtitleNavigation(() => settings, session, vi.fn())
  const press = (action: Exclude<SubtitleNavigationAction, 'playback'>) => subtitleNavigation.execute(action, document)
  const waitForDownload = () => vi.waitFor(() => expect(fetch).toHaveBeenCalled())
  return { settings, video, seek, play, fetch, subtitleNavigation, clock, press, waitForDownload,
    deliver: (text = captionText, index = downloads.length - 1) => downloads[index]({ text }),
    cleanup: () => { subtitleNavigation.cancel(); window.removeEventListener('shortcut-override:caption-request', respond); video.remove() },
  }
}

it('applies consecutive and reversed presses in order across a single download and a delayed clock', async () => {
  const fixture = pendingSubtitleNavigation(500)
  onTestFinished(fixture.cleanup)
  const first = fixture.press('next')
  await fixture.waitForDownload()
  const second = fixture.press('next')
  const third = fixture.press('previous')
  fixture.deliver()
  await Promise.all([first, second, third])
  expect(fixture.seek.mock.calls).toEqual([[1000], [3000], [1000]])
  // The transport accepted the last request but the player still reports the original time.
  await fixture.press('next')
  expect(fixture.seek).toHaveBeenLastCalledWith(3000)
  expect(fixture.fetch).toHaveBeenCalledTimes(1)
  expect(fixture.play).not.toHaveBeenCalled()
})

it('compensates for a rounded landing only after its own seek and honors a later manual scrub', async () => {
  const fixture = pendingSubtitleNavigation(500)
  onTestFinished(fixture.cleanup)
  const first = fixture.press('next')
  await fixture.waitForDownload()
  fixture.deliver()
  await first
  fixture.video.currentTime = 0.999
  fixture.clock.currentMs = 999
  fixture.video.dispatchEvent(new Event('seeking'))
  fixture.video.dispatchEvent(new Event('seeked'))
  await fixture.press('next')
  expect(fixture.seek).toHaveBeenLastCalledWith(3000)
  fixture.video.currentTime = 5.98
  fixture.clock.currentMs = 5980
  fixture.video.dispatchEvent(new Event('seeking'))
  await fixture.press('next')
  expect(fixture.seek).toHaveBeenLastCalledWith(6000)
})

it('discards replay and queued presses on a manual scrub during download even if the reply still arrives', async () => {
  const fixture = pendingSubtitleNavigation()
  onTestFinished(fixture.cleanup)
  const first = fixture.press('replay')
  const second = fixture.press('next')
  await fixture.waitForDownload()
  fixture.clock.currentMs = 9500
  fixture.video.currentTime = 9.5
  fixture.video.dispatchEvent(new Event('seeking'))
  fixture.deliver()
  await Promise.all([first, second])
  expect(fixture.seek).not.toHaveBeenCalled()
  expect(fixture.play).not.toHaveBeenCalled()
})

it('removes only disabled queued rows, even after re-enabling before delivery', async () => {
  const fixture = pendingSubtitleNavigation(500)
  onTestFinished(fixture.cleanup)
  const first = fixture.press('next')
  const replay = fixture.press('replay')
  const next = fixture.press('next')
  await fixture.waitForDownload()
  fixture.settings.subtitleNavigation.bindings.replay.enabled = false
  fixture.subtitleNavigation.updateSettings(fixture.settings)
  fixture.settings.subtitleNavigation.bindings.replay.enabled = true
  fixture.subtitleNavigation.updateSettings(fixture.settings)
  fixture.deliver()
  await Promise.all([first, replay, next])
  expect(fixture.seek.mock.calls).toEqual([[1000], [3000]])
  expect(fixture.play).not.toHaveBeenCalled()
})

it('drops the whole queue when a download finishes for a previous track', async () => {
  const fixture = pendingSubtitleNavigation(500)
  onTestFinished(fixture.cleanup)
  const first = fixture.press('next')
  const second = fixture.press('next')
  await fixture.waitForDownload()
  fixture.clock.key = '123:player:fr'
  fixture.deliver()
  await Promise.all([first, second])
  expect(fixture.seek).not.toHaveBeenCalled()
})

it('starts the newly selected track on the first press while the old download is outstanding', async () => {
  const fixture = pendingSubtitleNavigation(500)
  onTestFinished(fixture.cleanup)
  const english = fixture.press('replay')
  await fixture.waitForDownload()
  fixture.clock.key = '123:player:fr'
  fixture.clock.url = 'https://a.nflxvideo.net/fr.vtt'
  const french = fixture.press('next')
  await vi.waitFor(() => expect(fixture.fetch).toHaveBeenCalledWith(expect.objectContaining({ url: fixture.clock.url })))
  fixture.deliver('WEBVTT\n\n00:00:02.000 --> 00:00:03.000\nBonjour')
  await french
  fixture.deliver(captionText, 0)
  await Promise.all([english, french])
  expect(fixture.seek.mock.calls).toEqual([[2000]])
  expect(fixture.play).not.toHaveBeenCalled()
})

it('preserves a press received after a manual seek began when its completion arrives', async () => {
  const fixture = pendingSubtitleNavigation(500)
  onTestFinished(fixture.cleanup)
  fixture.video.dispatchEvent(new Event('seeking'))
  const press = fixture.press('next')
  await fixture.waitForDownload()
  fixture.video.dispatchEvent(new Event('seeked'))
  fixture.deliver()
  await press
  expect(fixture.seek).toHaveBeenCalledExactlyOnceWith(1000)
})

it('rechecks a cached selection if its press waited for an earlier seek', async () => {
  const fixture = pendingSubtitleNavigation(500)
  onTestFinished(fixture.cleanup)
  const warm = fixture.press('next')
  await fixture.waitForDownload()
  fixture.deliver()
  await warm

  let finishSeek!: () => void
  fixture.seek.mockImplementationOnce(() => new Promise(resolve => {
    finishSeek = () => resolve({ response: { success: true }, failureLabel: null })
  }))
  const first = fixture.press('next')
  await vi.waitFor(() => expect(finishSeek).toBeTypeOf('function'))
  const queued = fixture.press('previous')
  fixture.clock.key = '123:player:fr'
  finishSeek()
  await Promise.all([first, queued])
  expect(fixture.seek.mock.calls).toEqual([[1000], [3000]])
})

it('rechecks a Firefox selection that changed before its background reply arrived', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Firefox/156.0')
  const fixture = pendingSubtitleNavigation(500)
  onTestFinished(fixture.cleanup)
  let holdSelection = false
  let deliverSelection!: () => void
  fixture.fetch.mockImplementation((message: unknown, reply) => {
    if ((message as { type: string }).type === 'FETCH_NETFLIX_CAPTION') return Promise.resolve({ text: captionText }) as never
    const snapshot = { ...fixture.clock }
    const respond = () => { if (typeof reply === 'function') reply({ success: true, result: { captionMetadata: snapshot } }) }
    if (holdSelection) { holdSelection = false; deliverSelection = respond }
    else respond()
  })
  await fixture.press('next')
  holdSelection = true
  const pending = fixture.press('next')
  fixture.clock.key = '123:player:fr'
  deliverSelection()
  await pending
  expect(fixture.seek.mock.calls).toEqual([[1000]])
})

it('finishes an issued seek before seeking on a new track and skips the superseded replay', async () => {
  const fixture = pendingSubtitleNavigation(3500)
  onTestFinished(fixture.cleanup)
  let finishSeek!: () => void
  fixture.seek.mockImplementationOnce(() => new Promise(resolve => {
    finishSeek = () => resolve({ response: { success: true }, failureLabel: null })
  }))
  const replay = fixture.press('replay')
  await fixture.waitForDownload()
  fixture.deliver()
  await vi.waitFor(() => expect(fixture.seek).toHaveBeenCalledWith(3000))

  fixture.clock.key = '123:player:fr'
  fixture.fetch.mockImplementation(() => Promise.resolve({ text: captionText }) as never)
  const next = fixture.press('next')
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(fixture.seek.mock.calls).toEqual([[3000]])
  fixture.video.currentTime = 3
  fixture.video.dispatchEvent(new Event('seeking'))
  fixture.video.dispatchEvent(new Event('seeked'))
  finishSeek()
  await Promise.all([replay, next])
  expect(fixture.seek.mock.calls).toEqual([[3000], [6000]])
  expect(fixture.play).not.toHaveBeenCalled()
})

it('preserves press order when the second track lookup replies first', async () => {
  const fixture = pendingSubtitleNavigation(3500)
  onTestFinished(fixture.cleanup)
  let replyToFirst!: () => void
  window.addEventListener('shortcut-override:caption-request', event => {
    event.stopImmediatePropagation()
    const { id } = JSON.parse((event as CustomEvent<string>).detail)
    const detail = JSON.stringify({ source: 'shortcut-override', id, metadata: fixture.clock })
    replyToFirst = () => window.dispatchEvent(new CustomEvent('shortcut-override:caption-response', { detail }))
  }, { capture: true, once: true })
  const first = fixture.press('next')
  const second = fixture.press('previous')
  await Promise.resolve()
  expect(fixture.fetch).not.toHaveBeenCalled()
  replyToFirst()
  await fixture.waitForDownload()
  fixture.deliver()
  await Promise.all([first, second])
  expect(fixture.seek.mock.calls).toEqual([[6000], [3000]])
})

it('uses real playback when it reaches the original position after a confirmed backward seek', async () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const fixture = pendingSubtitleNavigation(3350)
  onTestFinished(fixture.cleanup)
  Object.defineProperty(fixture.video, 'paused', { configurable: true, value: false })
  const previous = fixture.press('previous')
  await fixture.waitForDownload()
  fixture.deliver('WEBVTT\n\n00:00:03.100 --> 00:00:03.300\nOne\n\n00:00:03.300 --> 00:00:03.600\nTwo\n\n00:00:03.600 --> 00:00:04.000\nThree')
  await previous
  fixture.video.currentTime = 3.1
  fixture.video.dispatchEvent(new Event('seeked'))
  await vi.advanceTimersByTimeAsync(250)
  fixture.video.currentTime = 3.35
  await fixture.press('next')
  expect(fixture.seek.mock.calls).toEqual([[3100], [3600]])
})

it('uses elapsed playback after landing, even within the rapid-press window', async () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const fixture = pendingSubtitleNavigation(500)
  onTestFinished(fixture.cleanup)
  Object.defineProperty(fixture.video, 'paused', { configurable: true, value: false })
  const first = fixture.press('next')
  await fixture.waitForDownload()
  fixture.deliver()
  await first
  fixture.video.currentTime = 1
  fixture.video.dispatchEvent(new Event('seeked'))
  await vi.advanceTimersByTimeAsync(2100)
  fixture.clock.currentMs = 3100
  await fixture.press('next')
  expect(fixture.seek.mock.calls).toEqual([[1000], [6000]])
})

it('discards the remaining presses on a rejected seek and retries from the player clock', async () => {
  const fixture = pendingSubtitleNavigation(500)
  onTestFinished(fixture.cleanup)
  fixture.seek.mockResolvedValueOnce({ response: { success: false }, failureLabel: 'seek failed' })
  const first = fixture.press('next')
  const second = fixture.press('next')
  await fixture.waitForDownload()
  fixture.deliver()
  await Promise.all([first, second])
  expect(fixture.seek.mock.calls).toEqual([[1000]])
  await fixture.press('next')
  expect(fixture.seek.mock.calls).toEqual([[1000], [1000]])
})

it('cancels replay when a manual scrub supersedes its own seek before the reply', async () => {
  const fixture = pendingSubtitleNavigation()
  onTestFinished(fixture.cleanup)
  let confirm!: () => void
  fixture.seek.mockImplementation(target => new Promise(resolve => {
    fixture.video.currentTime = target / 1000
    fixture.video.dispatchEvent(new Event('seeking'))
    fixture.video.dispatchEvent(new Event('seeked'))
    confirm = () => resolve({ response: { success: true }, failureLabel: null })
  }))
  const replay = fixture.press('replay')
  await fixture.waitForDownload()
  fixture.deliver()
  await vi.waitFor(() => expect(confirm).toBeTypeOf('function'))
  fixture.video.currentTime = 9.5
  fixture.video.dispatchEvent(new Event('seeking'))
  confirm()
  await replay
  expect(fixture.seek).toHaveBeenCalledExactlyOnceWith(3000)
  expect(fixture.play).not.toHaveBeenCalled()
})

it.each(['pause', 'play'])('cancels pending replay on a native video %s event and allows retry', async event => {
  const fixture = pendingSubtitleNavigation()
  try {
    const request = fixture.subtitleNavigation.execute('replay', document)
    await Promise.resolve()
    fixture.video.dispatchEvent(new Event(event))
    fixture.deliver()
    await request
    expect(fixture.seek).not.toHaveBeenCalled()
    expect(fixture.play).not.toHaveBeenCalled()
    expect(document.getElementById('shortcut-override-text-hint')).toBeNull()
    const retry = fixture.subtitleNavigation.execute('replay', document)
    await Promise.resolve()
    fixture.deliver()
    await retry
    expect(fixture.seek).toHaveBeenCalledWith(3000)
    expect(fixture.play).toHaveBeenCalledOnce()
    expect(document.querySelector('[id^="shortcut-override-"][id$="hint"]')).toBeNull()
    await fixture.subtitleNavigation.execute('next', document)
    expect(fixture.fetch).toHaveBeenCalledTimes(2)
    expect(fixture.seek).toHaveBeenLastCalledWith(6000)
  } finally { fixture.cleanup() }
})

it.each(['pause', 'play'])('cancels pending replay on a replacement video %s event and allows retry', async event => {
  const fixture = pendingSubtitleNavigation()
  const replacement = document.createElement('video')
  fixture.play.mockImplementation(async video => {
    video.dispatchEvent(new Event('play'))
    return { response: { success: true }, failureLabel: null }
  })
  try {
    const request = fixture.subtitleNavigation.execute('replay', document)
    await Promise.resolve()
    fixture.video.replaceWith(replacement)
    replacement.dispatchEvent(new Event(event))
    fixture.deliver()
    await request
    expect(fixture.seek).not.toHaveBeenCalled()
    expect(fixture.play).not.toHaveBeenCalled()
    expect(document.getElementById('shortcut-override-text-hint')).toBeNull()
    const retry = fixture.subtitleNavigation.execute('replay', document)
    await Promise.resolve()
    fixture.deliver()
    await retry
    expect(fixture.seek).toHaveBeenCalledWith(3000)
    expect(fixture.play).toHaveBeenCalledExactlyOnceWith(replacement)
    // Playback changes after completion preserve cached timings.
    replacement.dispatchEvent(new Event('pause'))
    await fixture.subtitleNavigation.execute('next', document)
    expect(fixture.fetch).toHaveBeenCalledTimes(2)
    expect(fixture.seek).toHaveBeenLastCalledWith(6000)
  } finally { replacement.remove(); fixture.cleanup() }
})

it('does not cancel pending replay for a pause event from an unrelated video', async () => {
  const fixture = pendingSubtitleNavigation()
  const unrelated = document.createElement('video')
  document.body.append(unrelated)
  try {
    const request = fixture.subtitleNavigation.execute('replay', document)
    await Promise.resolve()
    unrelated.dispatchEvent(new Event('pause'))
    fixture.deliver()
    await request
    expect(fixture.seek).toHaveBeenCalledWith(3000)
    expect(fixture.play).toHaveBeenCalledExactlyOnceWith(fixture.video)
  } finally { unrelated.remove(); fixture.cleanup() }
})

it('does not resume playback if the target window exits while a seek is pending', async () => {
  const fixture = pendingSubtitleNavigation()
  let finishSeek!: () => void
  fixture.seek.mockImplementation(() => new Promise(resolve => {
    finishSeek = () => resolve({ response: { success: true }, failureLabel: null })
  }))
  try {
    const request = fixture.subtitleNavigation.execute('replay', document)
    await Promise.resolve()
    fixture.deliver()
    await vi.waitFor(() => expect(finishSeek).toBeTypeOf('function'))
    window.dispatchEvent(new Event('pagehide'))
    finishSeek()
    await request
    expect(fixture.play).not.toHaveBeenCalled()
    expect(document.querySelector('[data-hint-loading]')).toBeNull()
  } finally { fixture.cleanup() }
})

it.each(['previous', 'next', 'replay'] as const)('does not execute pending %s when its row is disabled', async action => {
  const fixture = pendingSubtitleNavigation()
  try {
    const request = fixture.subtitleNavigation.execute(action, document)
    await Promise.resolve()
    fixture.settings.subtitleNavigation.bindings[action].enabled = false
    fixture.deliver()
    await request
    expect(fixture.seek).not.toHaveBeenCalled()
    expect(fixture.play).not.toHaveBeenCalled()
  } finally { fixture.cleanup() }
})

it('keeps a pending subtitle action when a different row is disabled', async () => {
  const fixture = pendingSubtitleNavigation()
  try {
    const request = fixture.subtitleNavigation.execute('next', document)
    await Promise.resolve()
    fixture.settings.subtitleNavigation.bindings.replay.enabled = false
    fixture.subtitleNavigation.updateSettings(fixture.settings)
    fixture.deliver()
    await request
    expect(fixture.seek).toHaveBeenCalledWith(6000)
    expect(fixture.play).not.toHaveBeenCalled()
  } finally { fixture.cleanup() }
})

it('shows a loading hint during delivery and no hint at the subtitle boundary', async () => {
  const fixture = pendingSubtitleNavigation(500)
  const showHint = vi.spyOn(getHintManager(document), 'show')
  try {
    const request = fixture.subtitleNavigation.execute('previous', document)
    await Promise.resolve()
    expect(document.getElementById('shortcut-override-loading-hint-label')).toHaveTextContent('Loading subtitles…')
    fixture.deliver()
    await request
    expect(fixture.seek).not.toHaveBeenCalled()
    expect(showHint).toHaveBeenCalledExactlyOnceWith({ type: 'text', label: 'Loading subtitles…', durationMs: null, loading: true })
    expect(document.getElementById('shortcut-override-loading-hint')).toBeNull()
  } finally { fixture.cleanup() }
})

it('keeps loading feedback visible beyond two seconds until delivery finishes', async () => {
  vi.useFakeTimers()
  const fixture = pendingSubtitleNavigation()
  try {
    const request = fixture.subtitleNavigation.execute('next', document)
    await vi.advanceTimersByTimeAsync(8000)
    const label = document.getElementById('shortcut-override-loading-hint-label')
    expect(label).toHaveTextContent('Loading subtitles…')
    expect(label?.style.opacity).toBe('1')
    expect(label?.querySelector('[data-hint-loading]')).toBeInTheDocument()
    fixture.deliver()
    await request
    expect(document.getElementById('shortcut-override-loading-hint')).toBeNull()
    expect(fixture.seek).toHaveBeenCalledWith(6000)
  } finally { fixture.cleanup(); vi.useRealTimers() }
})
