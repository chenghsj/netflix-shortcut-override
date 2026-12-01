import { afterEach, expect, it, vi } from 'vitest'
import { getCaptionMetadata } from './netflix-caption-metadata'
import { executeNetflixPageApi } from './netflix-page-api-executor'

afterEach(() => { vi.unstubAllGlobals(); window.history.replaceState(null, '', '/') })

function installCaptionPlayer(player: object, MediaSession: unknown) {
  window.history.replaceState(null, '', '/watch/123')
  const videoPlayer = { getAllPlayerSessionIds: () => ['current'], getVideoPlayerBySessionId: () => player }
  vi.stubGlobal('netflix', {
    appContext: { state: { playerApp: { getAPI: () => ({ videoPlayer }) } } },
    player: { MediaSession },
  })
}

it('resolves a reused track ID only for the current episode, including in shared catalogues', () => {
  const ref = { trackId: 'fr-main' }
  const current = { ...ref, url: 'https://a.nflxvideo.net/current.xml' }
  const other = { ...ref, url: 'https://a.nflxvideo.net/previous.xml' }
  const shared = { unlabelled: [other], sessions: [{ movieId: 111, tracks: [other] }] }
  const player = {
    getCurrentTime: () => 3500, getTimedTextTrack: () => ref.trackId,
    getTimedTextTrackList: () => [ref], getInternalPlayer: () => ({ shared, tracks: player.internalTracks }),
    internalTracks: [current],
  }
  installCaptionPlayer(player, shared)
  expect(getCaptionMetadata().url).toBe(current.url)
  player.internalTracks = []
  expect(() => getCaptionMetadata()).toThrow('document')
  shared.sessions.push({ movieId: 123, tracks: [current] })
  expect(getCaptionMetadata().url).toBe(current.url)
  shared.sessions.length = 0
  expect(() => getCaptionMetadata()).toThrow('document')
})

it.each([{ isNoneTrack: true }, { isForcedNarrative: true }])('rejects off tracks returned by string reference (%o)', flag => {
  const track = { trackId: 'off', ...flag, url: 'https://a.nflxvideo.net/off.xml' }
  const player = {
    getCurrentTime: () => 3500, getTextTrack: () => track.trackId,
    getTextTrackList: () => [{ trackId: track.trackId, url: track.url }],
    getTimedTextTrackList: () => [track], internalTracks: [track],
  }
  installCaptionPlayer(player, {})
  expect(() => getCaptionMetadata()).toThrow('track')
  player.getTimedTextTrackList = () => []
  // Only the internal representation identifies the public URL as an Off track.
  expect(() => getCaptionMetadata()).toThrow('track')
  expect(() => getCaptionMetadata('getCaptionSelection')).toThrow('track')
  player.getTextTrackList = () => []
  expect(() => getCaptionMetadata()).toThrow('track')
})

it('rejects stale sessions and aliases into an unlabelled shared catalogue', () => {
  const previous = { trackId: 'fr', url: 'https://a.nflxvideo.net/previous.xml' }
  const current = { trackId: 'fr', url: 'https://a.nflxvideo.net/current.xml' }
  const shared = { unlabelled: [previous], episodes: { '123': [current] } }
  const sessions = [{ sessionId: 'previous', tracks: [previous] }, { sessionId: 'current', tracks: [current] }]
  const player = { getCurrentTime: () => 500, getTextTrack: () => 'fr', getInternalPlayer: () => ({ sessions }) }
  installCaptionPlayer(player, {})
  expect(getCaptionMetadata().url).toBe(current.url)
  sessions.pop()
  expect(() => getCaptionMetadata()).toThrow('document')

  installCaptionPlayer({ ...player, getInternalPlayer: () => ({ tracks: shared.unlabelled }) }, shared)
  expect(getCaptionMetadata().url).toBe(current.url)
  shared.episodes['123'] = []
  expect(() => getCaptionMetadata()).toThrow('document')

  const keyed = { previous: [previous], current: [current] }
  const facade = { ...player, getInternalPlayer: () => ({ sessions: keyed }) }
  installCaptionPlayer(facade, { players: [facade] })
  expect(getCaptionMetadata().url).toBe(current.url)
})

it.each(['public', { trackId: 'public' }])('follows a public ID alias from %j to an internal forced narrative flag', selected => {
  const reference = { trackId: 'public', new_track_id: 'internal', url: 'https://a.nflxvideo.net/forced.xml' }
  const player = {
    getCurrentTime: () => 500, getTextTrack: () => selected, getTextTrackList: () => [reference],
    getInternalPlayer: () => ({ tracks: [{ id: 'internal', rawTrackType: 'FORCED_NARRATIVE' }] }),
  }
  installCaptionPlayer(player, {})
  expect(() => getCaptionMetadata()).toThrow('track')
  expect(() => getCaptionMetadata('getCaptionSelection')).toThrow('track')
})

it('resolves a string selection without inspecting the contents of media buffers', () => {
  const bytes = new Uint8Array(1024)
  const track = { trackId: 'en', url: 'https://a.nflxvideo.net/en.vtt' }
  installCaptionPlayer({ getCurrentTime: () => 500, getTextTrack: () => 'en' }, {
    sessionId: 'current', buffer: bytes, tracks: [track],
  })
  const descriptors = vi.spyOn(Object, 'getOwnPropertyDescriptors')
  try {
    expect(getCaptionMetadata('getCaptionSelection')).toMatchObject({ key: '123:current:en', url: track.url })
    expect(descriptors.mock.calls.some(([object]) => object === bytes)).toBe(false)
  } finally { descriptors.mockRestore() }
})

it('resolves the selected track reference through the complete subtitle catalogue', () => {
  window.history.replaceState(null, '', '/watch/123')
  const selected = { trackId: 'ja-main', bcp47: 'ja' }
  const catalogue = { ...selected, ttDownloadables: { 'webvtt-lssdh': { downloadUrls: { main: 'https://a.nflxvideo.net/sub.vtt' } } } }
  const player = { getCurrentTime: () => 10000, getTextTrack: () => selected, getTextTrackList: () => [catalogue] }
  vi.stubGlobal('netflix', { appContext: { state: { playerApp: { getAPI: () => ({ videoPlayer: { getAllPlayerSessionIds: () => ['session'], getVideoPlayerBySessionId: () => player } }) } } } })
  const expected = { key: '123:session:ja-main', url: 'https://a.nflxvideo.net/sub.vtt', currentMs: 10000 }
  expect(getCaptionMetadata()).toMatchObject(expected)
  // executeScript transfers the function body, not its imports or closures.
  const injected = Function(`return (${executeNetflixPageApi.toString()})`)() as typeof executeNetflixPageApi
  expect(injected('getCaptionMetadata').captionMetadata).toMatchObject(expected)
})

it.each(['nflximg.net', 'nflxext.com'])('rejects %s subtitle URLs in both bridge and serialized execution', domain => {
  window.history.replaceState(null, '', '/watch/123')
  const track = { trackId: 'en', url: `https://a.${domain}/sub.vtt` }
  const player = { getCurrentTime: () => 10000, getTextTrack: () => track, getTextTrackList: () => [track] }
  vi.stubGlobal('netflix', { appContext: { state: { playerApp: { getAPI: () => ({ videoPlayer: { getAllPlayerSessionIds: () => ['session'], getVideoPlayerBySessionId: () => player } }) } } } })
  expect(() => getCaptionMetadata()).toThrow('document')
  const injected = Function(`return (${executeNetflixPageApi.toString()})`)() as typeof executeNetflixPageApi
  expect(injected('getCaptionMetadata')).toMatchObject({ error: 'document' })
  // A supported alternative on the same selected track must remain usable.
  Object.assign(track, { downloadUrls: { main: 'https://a.nflxvideo.net/sub.vtt' } })
  expect(getCaptionMetadata()).toMatchObject({ url: 'https://a.nflxvideo.net/sub.vtt' })
  expect(injected('getCaptionMetadata').captionMetadata).toMatchObject({ url: 'https://a.nflxvideo.net/sub.vtt' })
})

it('matches internal tracks across id and new_track_id and rejects forced narrative off tracks', () => {
  window.history.replaceState(null, '', '/watch/82000745')
  const selected = { trackId: 'T:2:0;1;fr;1;1;0;0;', bcp47: 'fr' }
  const internalCatalogue = [
    {
      id: '1762750366',
      new_track_id: 'T:2:0;1;fr;1;1;0;0;',
      ttDownloadables: {
        'imsc1.1': { downloadUrls: { main: 'https://c001.nflxvideo.net/sub.xml' } },
      },
    },
  ]
  const player = {
    getCurrentTime: () => 3902864,
    getTimedTextTrack: () => selected,
    getTimedTextTrackList: () => [selected],
    internalTracks: internalCatalogue,
  }
  vi.stubGlobal('netflix', {
    appContext: {
      state: {
        playerApp: {
          getAPI: () => ({
            videoPlayer: {
              getAllPlayerSessionIds: () => ['session'],
              getVideoPlayerBySessionId: () => player,
            },
          }),
        },
      },
    },
  })
  expect(getCaptionMetadata()).toMatchObject({
    key: '82000745:session:T:2:0;1;fr;1;1;0;0;',
    url: 'https://c001.nflxvideo.net/sub.xml',
    currentMs: 3902864,
  })

  // When subtitles are turned off onto a forced narrative track, treat it as off ('track').
  Object.assign(selected, { isForcedNarrative: true })
  expect(() => getCaptionMetadata()).toThrow('track')
  expect(() => getCaptionMetadata('getCaptionSelection')).toThrow('track')
})
