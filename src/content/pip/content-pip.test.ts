import { describe, expect, it, vi } from 'vitest'

import { DEFAULT_SETTINGS } from '@/shared/shortcut-settings'
import { getSettings, saveSettings, SETTINGS_STORAGE_KEY, UI_STYLE_STORAGE_KEY } from '@/shared/storage'

import { setupContentIndexTests } from '../shortcuts/content-script.test-support'

const createDocumentPipFixture = () => {
  const iframe = document.createElement('iframe')
  document.body.appendChild(iframe)
  const pipWindow = iframe.contentWindow
  if (!pipWindow) throw new Error('Expected iframe window for PiP test')

  const close = vi.fn()
  const requestWindow = vi.fn().mockResolvedValue(pipWindow)
  Object.defineProperty(pipWindow, 'close', {
    configurable: true,
    value: close,
  })
  Object.defineProperty(window, 'documentPictureInPicture', {
    configurable: true,
    value: { requestWindow },
  })

  return {
    pipWindow,
    cleanup: () => {
      pipWindow.dispatchEvent(new Event('pagehide'))
      pipWindow.close()
      iframe.remove()
      delete (window as Window & { documentPictureInPicture?: unknown })
        .documentPictureInPicture
    },
  }
}

describe('content PiP shortcuts', () => {
  setupContentIndexTests()

  it('cycles PiP sizes in the saved custom order without changing regular playback', async () => {
    const { pipWindow, cleanup } = createDocumentPipFixture()
    try {
      await saveSettings({ ...DEFAULT_SETTINGS, subtitleSize: 175, subtitleSizeCycle: [150, 100, 200] })
      document.body.append(document.createElement('video'))
      window.dispatchEvent(new KeyboardEvent('keydown', {
        code: 'KeyP', key: 'p', bubbles: true, cancelable: true,
      }))
      await vi.waitFor(() => expect(pipWindow.document.querySelector('[data-pip-control="subtitles-button"]')).not.toBeNull())
      for (const size of [200, 150, 'medium', 200] as const) {
        pipWindow.document.body.dispatchEvent(new KeyboardEvent('keydown', {
          code: 'KeyC', key: 'C', shiftKey: true, bubbles: true, cancelable: true,
        }))
        await vi.waitFor(async () => expect((await getSettings()).pip.subtitleSize).toBe(size))
        expect((await getSettings()).subtitleSize).toBe(175)
      }
    } finally { cleanup() }
  })

  it('cycles PiP caption size independently and keeps its subtitle menu synchronized', async () => {
    const { pipWindow, cleanup } = createDocumentPipFixture()
    try {
      await saveSettings({ ...DEFAULT_SETTINGS, subtitleSize: 'small' })
      document.body.append(document.createElement('video'))
      window.dispatchEvent(new KeyboardEvent('keydown', {
        code: 'KeyP', key: 'p', bubbles: true, cancelable: true,
      }))
      await vi.waitFor(() => expect(pipWindow.document.querySelector('[data-pip-control="subtitles-button"]')).not.toBeNull())
      for (const size of ['large', 'small', 'medium'] as const) {
        pipWindow.document.body.dispatchEvent(new KeyboardEvent('keydown', {
          code: 'KeyC', key: 'C', shiftKey: true, bubbles: true, cancelable: true,
        }))
        await vi.waitFor(async () => expect((await getSettings()).pip.subtitleSize).toBe(size))
        expect((await getSettings()).subtitleSize).toBe('small')
      }
      pipWindow.document.querySelector<HTMLButtonElement>('[data-pip-control="subtitles-button"]')?.click()
      pipWindow.document.querySelector<HTMLButtonElement>('[data-pip-subtitle-nav="size"]')?.click()
      expect(pipWindow.document.querySelector('[data-pip-subtitle-size="medium"]')).toBeChecked()
    } finally { cleanup() }
  })

  it('saves a custom PiP percentage independently and exposes it as the current menu choice', async () => {
    const { pipWindow, cleanup } = createDocumentPipFixture()
    try {
      const settings = structuredClone(DEFAULT_SETTINGS)
      settings.subtitleSize = 150
      settings.subtitleSizeShortcuts = [{ id: 'subtitle-size:fixed', kind: 'fixed', sizes: [175] }]
      settings.bindings['subtitle-size:fixed'] = { enabled: true, key: { code: 'KeyB', key: 'b', ctrl: false, alt: false, shift: false, meta: false } }
      await saveSettings(settings)
      document.body.append(document.createElement('video'))
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'p', bubbles: true, cancelable: true }))
      await vi.waitFor(() => expect(pipWindow.document.querySelector('[data-pip-control="subtitles-button"]')).not.toBeNull())
      pipWindow.document.body.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB', key: 'b', bubbles: true, cancelable: true }))
      await vi.waitFor(async () => expect((await getSettings()).pip.subtitleSize).toBe(175))
      expect((await getSettings()).subtitleSize).toBe(150)
      const sizeNav = pipWindow.document.querySelector<HTMLButtonElement>('[data-pip-subtitle-nav="size"]')!
      expect(sizeNav).toHaveTextContent('175%')
      pipWindow.document.querySelector<HTMLButtonElement>('[data-pip-control="subtitles-button"]')!.click()
      sizeNav.click()
      const current = pipWindow.document.querySelector<HTMLInputElement>('[data-pip-subtitle-size="custom"]')!
      expect(current).toBeChecked()
      expect(current).toHaveAccessibleName('175%')
      expect(pipWindow.document.activeElement).toBe(current)
      pipWindow.document.querySelector<HTMLInputElement>('[data-pip-subtitle-size="medium"]')!.click()
      await vi.waitFor(async () => expect((await getSettings()).pip.subtitleSize).toBe('medium'))
      expect((await getSettings()).subtitleSize).toBe(150)
      expect(current.closest('label')).not.toBeVisible()
      expect(pipWindow.getComputedStyle(current.closest('label')!).display).toBe('none')
    } finally { cleanup() }
  })

  it('lets the first Space press resume playback after an automatic episode transition', async () => {
    const { pipWindow, cleanup } = createDocumentPipFixture()

    try {
      const initialVideo = document.createElement('video')
      document.body.appendChild(initialVideo)

      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyP',
          key: 'p',
          bubbles: true,
          cancelable: true,
        })
      )
      await Promise.resolve()
      await Promise.resolve()

      initialVideo.dispatchEvent(new Event('ended'))

      let paused = true
      const nextVideo = document.createElement('video')
      nextVideo.getBoundingClientRect = () =>
        ({
          x: 0,
          y: 0,
          top: 0,
          right: 640,
          bottom: 360,
          left: 0,
          width: 640,
          height: 360,
          toJSON: () => ({}),
        }) as DOMRect
      Object.defineProperties(nextVideo, {
        paused: { configurable: true, get: () => paused },
        readyState: {
          configurable: true,
          value: HTMLMediaElement.HAVE_CURRENT_DATA,
        },
        play: {
          configurable: true,
          value: vi.fn(() => {
            paused = false
            nextVideo.dispatchEvent(new Event('playing'))
            return Promise.resolve()
          }),
        },
        pause: {
          configurable: true,
          value: vi.fn(() => {
            paused = true
          }),
        },
      })
      document.body.appendChild(nextVideo)
      await Promise.resolve()
      await Promise.resolve()

      expect(pipWindow.close).toHaveBeenCalledOnce()

      const keydown = new KeyboardEvent('keydown', {
        code: 'Space',
        key: ' ',
        bubbles: true,
        cancelable: true,
      })
      const keyup = new KeyboardEvent('keyup', {
        code: 'Space',
        key: ' ',
        bubbles: true,
        cancelable: true,
      })
      window.dispatchEvent(keydown)
      window.dispatchEvent(keyup)
      await Promise.resolve()
      await Promise.resolve()

      expect(keydown.defaultPrevented).toBe(true)
      expect(keyup.defaultPrevented).toBe(true)
      expect(nextVideo.play).toHaveBeenCalledOnce()
      expect(nextVideo.paused).toBe(false)
    } finally {
      cleanup()
    }
  })

  it('attempts the PiP shortcut without requiring the visible Netflix player root', async () => {
    window.history.replaceState(null, '', '/watch/123')

    const { pipWindow, cleanup } = createDocumentPipFixture()

    try {
      const video = document.createElement('video')
      document.body.append(video)

      const event = new KeyboardEvent('keydown', {
        code: 'KeyP',
        key: 'p',
        bubbles: true,
        cancelable: true,
      })
      window.dispatchEvent(event)
      await Promise.resolve()
      await Promise.resolve()

      expect(event.defaultPrevented).toBe(true)
      expect(pipWindow.document.querySelector('video')).toBe(video)
    } finally {
      cleanup()
    }
  })

  it('does not intercept the PiP shortcut outside playback pages even when a video exists', () => {
    window.history.replaceState(null, '', '/browse')

    const video = document.createElement('video')
    document.body.append(video)
    Object.defineProperty(window, 'documentPictureInPicture', {
      configurable: true,
      value: { requestWindow: vi.fn() },
    })

    const event = new KeyboardEvent('keydown', {
      code: 'KeyP',
      key: 'p',
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(video.parentElement).toBe(document.body)
    delete (window as Window & { documentPictureInPicture?: unknown }).documentPictureInPicture
  })

  it('does not intercept the PiP shortcut when PiP cannot start', () => {
    const event = new KeyboardEvent('keydown', {
      code: 'KeyP',
      key: 'p',
      bubbles: true,
      cancelable: true,
    })
    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
  })

  it('uses P as a toggle shortcut for entering and exiting PiP', async () => {
    const { pipWindow, cleanup } = createDocumentPipFixture()

    try {
      const video = document.createElement('video')
      document.body.appendChild(video)

      const enterEvent = new KeyboardEvent('keydown', {
        code: 'KeyP',
        key: 'p',
        bubbles: true,
        cancelable: true,
      })
      window.dispatchEvent(enterEvent)
      await Promise.resolve()
      await Promise.resolve()

      expect(enterEvent.defaultPrevented).toBe(true)
      expect(pipWindow.document.querySelector('video')).toBe(video)
      expect(document.getElementById('shortcut-override-media-hint')).toBeNull()

      const exitEvent = new KeyboardEvent('keydown', {
        code: 'KeyP',
        key: 'p',
        bubbles: true,
        cancelable: true,
      })
      pipWindow.dispatchEvent(exitEvent)
      await Promise.resolve()
      await Promise.resolve()

      expect(exitEvent.defaultPrevented).toBe(true)
      expect(video.parentElement).toBe(document.body)
      expect(document.getElementById('shortcut-override-media-hint')).toBeNull()
    } finally {
      cleanup()
    }
  })

  it('does not keep a Space fallback in PiP when play/pause is disabled', async () => {
    const { pipWindow, cleanup } = createDocumentPipFixture()

    try {
      const video = document.createElement('video')
      let paused = false
      const pause = vi.fn(() => {
        paused = true
      })
      Object.defineProperty(video, 'paused', { configurable: true, get: () => paused })
      Object.defineProperty(video, 'pause', { configurable: true, value: pause })
      document.body.appendChild(video)

      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyP',
          key: 'p',
          bubbles: true,
          cancelable: true,
        })
      )
      await Promise.resolve()
      await Promise.resolve()

      await saveSettings({
        ...DEFAULT_SETTINGS,
        holdSpeed: { ...DEFAULT_SETTINGS.holdSpeed, enabled: false },
        bindings: {
          ...DEFAULT_SETTINGS.bindings,
          playPause: { ...DEFAULT_SETTINGS.bindings.playPause, enabled: false },
        },
      })
      await Promise.resolve()

      const keydown = new KeyboardEvent('keydown', {
        code: 'Space',
        key: ' ',
        bubbles: true,
        cancelable: true,
      })
      const keyup = new KeyboardEvent('keyup', {
        code: 'Space',
        key: ' ',
        bubbles: true,
        cancelable: true,
      })
      pipWindow.dispatchEvent(keydown)
      pipWindow.dispatchEvent(keyup)

      expect(keydown.defaultPrevented).toBe(false)
      expect(keyup.defaultPrevented).toBe(false)
      expect(pause).not.toHaveBeenCalled()
      expect(paused).toBe(false)
      expect(
        pipWindow.document.getElementById('shortcut-override-playback-hint')
      ).toBeNull()
    } finally {
      cleanup()
    }
  })

  it('uses the configured play/pause key in PiP without a Space fallback', async () => {
    const { pipWindow, cleanup } = createDocumentPipFixture()

    try {
      const video = document.createElement('video')
      let paused = false
      const pause = vi.fn(() => {
        paused = true
      })
      Object.defineProperty(video, 'paused', { configurable: true, get: () => paused })
      Object.defineProperty(video, 'pause', { configurable: true, value: pause })
      document.body.appendChild(video)

      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyP',
          key: 'p',
          bubbles: true,
          cancelable: true,
        })
      )
      await Promise.resolve()
      await Promise.resolve()

      await saveSettings({
        ...DEFAULT_SETTINGS,
        holdSpeed: { ...DEFAULT_SETTINGS.holdSpeed, enabled: false },
        bindings: {
          ...DEFAULT_SETTINGS.bindings,
          playPause: {
            enabled: true,
            key: {
              code: 'KeyX',
              key: 'x',
              ctrl: false,
              alt: false,
              shift: false,
              meta: false,
            },
          },
        },
      })
      await Promise.resolve()

      const space = new KeyboardEvent('keydown', {
        code: 'Space',
        key: ' ',
        bubbles: true,
        cancelable: true,
      })
      pipWindow.dispatchEvent(space)
      expect(space.defaultPrevented).toBe(true)
      expect(pause).not.toHaveBeenCalled()

      const configuredKey = new KeyboardEvent('keydown', {
        code: 'KeyX',
        key: 'x',
        bubbles: true,
        cancelable: true,
      })
      pipWindow.dispatchEvent(configuredKey)

      expect(configuredKey.defaultPrevented).toBe(true)
      expect(pause).toHaveBeenCalledOnce()
      expect(paused).toBe(true)
    } finally {
      cleanup()
    }
  })

  it.each(['video', 'control', 'close', 'timeline'])('cancels pending subtitle replay on PiP %s', async target => {
    const { pipWindow, cleanup } = createDocumentPipFixture()
    let finish!: (reply: { text: string }) => void
    vi.mocked(chrome.runtime.sendMessage).mockImplementation((message, callback) => {
      const request = message as unknown as { type?: string }
      if (request.type === 'FETCH_NETFLIX_CAPTION') return new Promise(resolve => { finish = resolve }) as never
      const reply = { success: true, result: { seekCalled: true, subtitlesEnabled: true } }
      if (typeof callback === 'function') callback(reply)
      return Promise.resolve(reply) as never
    })
    const respond = (event: Event) => window.dispatchEvent(new CustomEvent('shortcut-override:caption-response', { detail: JSON.stringify({
      source: 'shortcut-override',
      id: JSON.parse((event as CustomEvent<string>).detail).id,
      metadata: { key: `123:player:${target}`, watchId: '123', url: 'https://a.nflxvideo.net/sub.vtt', currentMs: 3500 },
    }) }))
    window.addEventListener('shortcut-override:caption-request', respond)
    try {
      await saveSettings({ ...DEFAULT_SETTINGS, bindings: { ...DEFAULT_SETTINGS.bindings, skipIntro: { ...DEFAULT_SETTINGS.bindings.skipIntro, enabled: false } }, subtitleNavigation: { ...DEFAULT_SETTINGS.subtitleNavigation, enabled: true, bindings: { ...DEFAULT_SETTINGS.subtitleNavigation.bindings, replay: { enabled: true, key: { ...DEFAULT_SETTINGS.bindings.skipIntro.key } } } } })
      const video = document.createElement('video')
      let paused = target === 'timeline'
      const play = vi.fn(() => { paused = false; return Promise.resolve() })
      const pause = vi.fn(() => { paused = true })
      Object.defineProperties(video, {
        duration: { configurable: true, value: 60 },
        paused: { configurable: true, get: () => paused },
        play: { configurable: true, value: play },
        pause: { configurable: true, value: pause },
      })
      document.body.append(video)
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'p', bubbles: true, cancelable: true }))
      await vi.waitFor(() => expect(pipWindow.document.querySelector('video')).toBe(video))
      pipWindow.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', key: 's', bubbles: true, cancelable: true }))
      await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
      if (target === 'close') pipWindow.dispatchEvent(new Event('pagehide'))
      else if (target === 'timeline') {
        const timeline = pipWindow.document.querySelector<HTMLInputElement>('[data-pip-control="timeline"]')!
        timeline.dispatchEvent(new Event('pointerdown'))
        timeline.value = '9.5'
        timeline.dispatchEvent(new Event('input'))
      }
      else if (target === 'video') pipWindow.dispatchEvent(new MouseEvent('click', { button: 0, bubbles: true, cancelable: true }))
      else pipWindow.document.querySelector<HTMLButtonElement>('[data-pip-control="playback"]')?.click()
      if (target === 'close') {
        expect(document.querySelector('video')).toBe(video)
        expect(pause).not.toHaveBeenCalled()
      } else if (target !== 'timeline') expect(pause).toHaveBeenCalledOnce()
      finish({ text: 'WEBVTT\n\n00:00:03.000 --> 00:00:04.000\nTwo' })
      // Flush the bounded metadata/seek/play promise chain after the late delivery.
      for (let index = 0; index < 12; index++) await Promise.resolve()
      expect(play).not.toHaveBeenCalled()
      expect(paused).toBe(target !== 'close')
      expect(pipWindow.document.querySelector('[data-hint-loading]')).toBeNull()
      if (target === 'timeline') {
        pipWindow.document.querySelector('[data-pip-control="timeline"]')!.dispatchEvent(new Event('pointerup'))
      }
      const seeks = vi.mocked(chrome.runtime.sendMessage).mock.calls.flatMap(([message]) => {
        const { action, value } = message as unknown as { action?: string; value?: number }
        return action === 'seekTo' ? [value] : []
      })
      expect(seeks).toEqual(target === 'timeline' ? [9500] : [])
    } finally { window.removeEventListener('shortcut-override:caption-request', respond); cleanup() }
  })

  it('toggles playback on the first PiP click, including after refocus', async () => {
    const { pipWindow, cleanup } = createDocumentPipFixture()

    try {
      const video = document.createElement('video')
      let paused = true
      const play = vi.fn(() => {
        paused = false
        return Promise.resolve()
      })
      const pause = vi.fn(() => {
        paused = true
      })
      Object.defineProperty(video, 'paused', { configurable: true, get: () => paused })
      Object.defineProperty(video, 'play', { configurable: true, value: play })
      Object.defineProperty(video, 'pause', { configurable: true, value: pause })
      document.body.appendChild(video)

      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyP',
          key: 'p',
          bubbles: true,
          cancelable: true,
        })
      )
      await Promise.resolve()
      await Promise.resolve()

      const firstClick = new MouseEvent('click', { button: 0, bubbles: true, cancelable: true })
      pipWindow.dispatchEvent(firstClick)

      expect(firstClick.defaultPrevented).toBe(true)
      expect(play).toHaveBeenCalledOnce()
      expect(pause).not.toHaveBeenCalled()
      expect(paused).toBe(false)

      const secondClick = new MouseEvent('click', { button: 0, bubbles: true, cancelable: true })
      pipWindow.dispatchEvent(secondClick)

      expect(secondClick.defaultPrevented).toBe(true)
      expect(play).toHaveBeenCalledOnce()
      expect(pause).toHaveBeenCalledOnce()
      expect(paused).toBe(true)

      pipWindow.dispatchEvent(new Event('blur'))
      pipWindow.dispatchEvent(new Event('focus'))

      const refocusClick = new MouseEvent('click', {
        button: 0,
        bubbles: true,
        cancelable: true,
      })
      pipWindow.dispatchEvent(refocusClick)

      expect(refocusClick.defaultPrevented).toBe(true)
      expect(play).toHaveBeenCalledTimes(2)
      expect(pause).toHaveBeenCalledOnce()
      expect(paused).toBe(false)
    } finally {
      cleanup()
    }
  })

  it('initializes PiP subtitle visibility from the Netflix API state', async () => {
    const { pipWindow, cleanup } = createDocumentPipFixture()

    try {
      vi.mocked(chrome.runtime.sendMessage).mockImplementation((message, callback) => {
        const request = message as unknown as { action?: string }
        if (request.action === 'getSubtitleState' && typeof callback === 'function') {
          callback({
            success: true,
            result: {
              action: 'getSubtitleState',
              playerApiFound: true,
              playerFound: true,
              seekCalled: false,
              sessionIds: ['session-id'],
              subtitlesEnabled: false,
              subtitleTrack: 'Off',
            },
          })
        }
        return undefined as never
      })

      await saveSettings({
        ...DEFAULT_SETTINGS,
        pip: { ...DEFAULT_SETTINGS.pip, subtitlesEnabled: true },
      })
      const video = document.createElement('video')
      document.body.appendChild(video)

      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyP',
          key: 'p',
          bubbles: true,
          cancelable: true,
        })
      )

      await vi.waitFor(() => {
        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
          expect.objectContaining({ action: 'getSubtitleState' }),
          expect.any(Function)
        )
      })
      await vi.waitFor(() => {
        expect(
          pipWindow.document.querySelector('[data-pip-control="subtitle-switch"]')
        ).toHaveAttribute('aria-checked', 'false')
      })
      expect((await getSettings()).pip.subtitlesEnabled).toBe(false)
    } finally {
      cleanup()
    }
  })

  it('uses shared shortcut feedback and persists live PiP control settings', async () => {
    const { pipWindow, cleanup } = createDocumentPipFixture()

    try {
      let nativeSubtitlesEnabled = true
      vi.mocked(chrome.runtime.sendMessage).mockImplementation((message, callback) => {
        const request = message as unknown as { action?: string }
        if (
          request.action === 'toggleSubtitles'
        ) {
          nativeSubtitlesEnabled = !nativeSubtitlesEnabled
          if (typeof callback === 'function') {
            callback({
              success: true,
              result: {
                action: 'toggleSubtitles',
                playerApiFound: true,
                playerFound: true,
                seekCalled: false,
                sessionIds: ['session-id'],
                subtitleToggleCalled: true,
                subtitlesEnabled: nativeSubtitlesEnabled,
              },
            })
          }
        }
        return undefined as never
      })

      await saveSettings({ ...DEFAULT_SETTINGS, locale: 'zh-TW', seek: { seconds: 5 } })
      await Promise.resolve()
      const video = document.createElement('video')
      video.volume = 0.05
      let paused = false
      const pause = vi.fn(() => {
        paused = true
      })
      Object.defineProperty(video, 'paused', { configurable: true, get: () => paused })
      Object.defineProperty(video, 'pause', { configurable: true, value: pause })
      document.body.appendChild(video)

      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyP',
          key: 'p',
          bubbles: true,
          cancelable: true,
        })
      )
      await Promise.resolve()
      await Promise.resolve()

      const rewind = pipWindow.document.querySelector<HTMLButtonElement>(
        '[data-pip-control="seek-backward"]'
      )
      expect(rewind).toHaveAccessibleName('倒轉 5 秒')

      rewind?.focus()
      rewind?.click()
      expect(pipWindow.document.activeElement).toBe(pipWindow.document.body)

      const shortcutTarget = pipWindow.document.activeElement ?? pipWindow.document.body
      shortcutTarget.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'Space',
          key: ' ',
          bubbles: true,
          cancelable: true,
        })
      )
      shortcutTarget.dispatchEvent(
        new KeyboardEvent('keyup', {
          code: 'Space',
          key: ' ',
          bubbles: true,
          cancelable: true,
        })
      )
      expect(pause).toHaveBeenCalledOnce()

      pipWindow.document.querySelector<HTMLButtonElement>('[data-pip-control="mute"]')?.click()
      expect(video.muted).toBe(true)
      expect(
        pipWindow.document.querySelector(
          '[data-pip-control="mute"] [data-hint-icon="volume-mute"]'
        )
      ).not.toBeNull()
      expect(
        pipWindow.document.getElementById('shortcut-override-volume-hint-label')
      ).toHaveTextContent('0%')
      expect(pipWindow.document.querySelector('[data-pip-control="volume"]')).toHaveValue('0')

      const volumeSlider = pipWindow.document.querySelector<HTMLInputElement>(
        '[data-pip-control="volume"]'
      )
      if (!volumeSlider) throw new Error('Expected PiP volume slider')
      volumeSlider.value = '40'
      volumeSlider.dispatchEvent(new Event('change', { bubbles: true }))
      expect(
        pipWindow.document.getElementById('shortcut-override-volume-hint-label')
      ).toHaveTextContent('40%')
      expect(
        pipWindow.document.querySelector('[data-hint-icon="volume-up"]')
      ).not.toBeNull()

      await saveSettings({ ...DEFAULT_SETTINGS, locale: 'zh-TW', seek: { seconds: 25 } })
      await Promise.resolve()
      expect(rewind).toHaveAccessibleName('倒轉 25 秒')

      pipWindow.document
        .querySelector<HTMLButtonElement>('[data-pip-control="subtitles-button"]')
        ?.click()
      pipWindow.document
        .querySelector<HTMLButtonElement>('[data-pip-control="subtitle-switch"]')
        ?.click()
      await vi.waitFor(async () => {
        expect((await getSettings()).pip.subtitlesEnabled).toBe(false)
      })

      pipWindow.document.body.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyC',
          key: 'c',
          bubbles: true,
          cancelable: true,
        })
      )
      await vi.waitFor(async () => {
        expect((await getSettings()).pip.subtitlesEnabled).toBe(true)
      })
      expect(
        pipWindow.document.querySelector('[data-pip-control="subtitle-switch"]')
      ).toHaveAttribute('aria-checked', 'true')
      expect(
        pipWindow.document.getElementById('shortcut-override-playback-hint')
      ).toHaveStyle({
        borderRadius: '50%',
        background: 'rgba(0, 0, 0, 0.68)',
      })
      expect(
        pipWindow.document.querySelector(
          '#shortcut-override-playback-hint [data-pip-icon="subtitles"]'
        )
      ).not.toBeNull()

      pipWindow.document
        .querySelector<HTMLButtonElement>('[data-pip-subtitle-nav="background"]')
        ?.click()
      pipWindow.document
        .querySelector<HTMLInputElement>('[data-pip-subtitle-background="dark"]')
        ?.click()
      await vi.waitFor(async () => {
        expect((await getSettings()).pip.subtitleBackground).toBe('dark')
      })
    } finally {
      cleanup()
    }
  })

  it('preserves newer settings when a PiP save completes after a global disable', async () => {
    const { pipWindow, cleanup } = createDocumentPipFixture()
    const originalGet = vi.mocked(chrome.storage.sync.get).getMockImplementation()
    if (!originalGet) throw new Error('Missing storage mock')
    let finishRead: (() => void) | undefined
    try {
      await saveSettings({ ...DEFAULT_SETTINGS, uiStyle: 'markdown' })
      document.body.appendChild(document.createElement('video'))
      window.dispatchEvent(new KeyboardEvent('keydown', {
        code: 'KeyP', key: 'p', bubbles: true, cancelable: true,
      }))
      await vi.waitFor(() => {
        expect(pipWindow.document.querySelector('[data-pip-control="subtitles-button"]')).not.toBeNull()
      })
      pipWindow.document.querySelector<HTMLButtonElement>('[data-pip-control="subtitles-button"]')?.click()
      pipWindow.document.querySelector<HTMLButtonElement>('[data-pip-subtitle-nav="background"]')?.click()
      const darkBackground = pipWindow.document.querySelector<HTMLInputElement>('[data-pip-subtitle-background="dark"]')
      if (!darkBackground) throw new Error('Missing dark background option')
      vi.spyOn(chrome.storage.sync, 'get').mockImplementationOnce((keys, callback) => {
        originalGet(keys, values => { finishRead = () => callback?.(values) })
        return Promise.resolve({})
      })
      vi.mocked(chrome.storage.sync.set).mockClear()
      darkBackground.click()
      await vi.waitFor(() => expect(finishRead).toBeTypeOf('function'))
      const newerSettings = {
        ...DEFAULT_SETTINGS,
        enabled: false,
        locale: 'zh-TW' as const,
        uiStyle: 'classic' as const,
        bindings: {
          ...DEFAULT_SETTINGS.bindings,
          seekBackward: { ...DEFAULT_SETTINGS.bindings.seekBackward, enabled: false },
        },
        seek: { seconds: 17 },
        pip: { ...DEFAULT_SETTINGS.pip, subtitleSize: 'large' as const },
      }
      await new Promise<void>(resolve => chrome.storage.sync.set({
        [SETTINGS_STORAGE_KEY]: newerSettings,
        [UI_STYLE_STORAGE_KEY]: newerSettings.uiStyle,
      }, () => resolve()))
      expect((await getSettings()).enabled).toBe(false)
      finishRead?.()
      finishRead = undefined
      await vi.waitFor(() => expect(chrome.storage.sync.set).toHaveBeenCalledTimes(2))
      expect(await getSettings()).toEqual({
        ...newerSettings,
        pip: { ...newerSettings.pip, subtitleBackground: 'dark' },
      })
    } finally {
      finishRead?.()
      cleanup()
      vi.restoreAllMocks()
    }
  })

  it.each([false, true])('persists rapid PiP preference edits in order when an earlier appearance read is delayed (read failure: %s)', async failFirstRead => {
    const { pipWindow, cleanup } = createDocumentPipFixture()
    const originalGet = vi.mocked(chrome.storage.sync.get).getMockImplementation()
    if (!originalGet) throw new Error('Missing storage mock')
    let finishRead: (() => void) | undefined
    try {
      document.body.appendChild(document.createElement('video'))
      window.dispatchEvent(new KeyboardEvent('keydown', {
        code: 'KeyP', key: 'p', bubbles: true, cancelable: true,
      }))
      await vi.waitFor(() => {
        expect(pipWindow.document.querySelector('[data-pip-control="subtitles-button"]')).not.toBeNull()
      })
      pipWindow.document.querySelector<HTMLButtonElement>('[data-pip-control="subtitles-button"]')?.click()
      pipWindow.document.querySelector<HTMLButtonElement>('[data-pip-subtitle-nav="background"]')?.click()
      const darkBackground = pipWindow.document.querySelector<HTMLInputElement>('[data-pip-subtitle-background="dark"]')
      const noBackground = pipWindow.document.querySelector<HTMLInputElement>('[data-pip-subtitle-background="none"]')
      if (!darkBackground || !noBackground) throw new Error('Missing subtitle background options')
      vi.spyOn(chrome.storage.sync, 'get').mockImplementationOnce((keys, callback) => {
        originalGet(keys, values => {
          finishRead = () => {
            if (failFirstRead) Object.assign(chrome.runtime, { lastError: { message: 'Read failed' } })
            try {
              callback?.(values)
            } finally {
              Reflect.deleteProperty(chrome.runtime, 'lastError')
            }
          }
        })
        return Promise.resolve({})
      })
      vi.mocked(chrome.storage.sync.set).mockClear()
      darkBackground.click()
      await vi.waitFor(() => expect(finishRead).toBeTypeOf('function'))
      noBackground.click()
      finishRead?.()
      await vi.waitFor(() => expect(chrome.storage.sync.set).toHaveBeenCalledTimes(failFirstRead ? 1 : 2))
      expect((await getSettings()).pip.subtitleBackground).toBe('none')
    } finally {
      finishRead?.()
      cleanup()
      vi.restoreAllMocks()
    }
  })

  it('persists a PiP subtitle shortcut result after PiP closes', async () => {
    const { pipWindow, cleanup } = createDocumentPipFixture()

    try {
      let respondToSubtitleToggle: ((response: unknown) => void) | undefined
      vi.mocked(chrome.runtime.sendMessage).mockImplementation((message, callback) => {
        const request = message as unknown as { action?: string }
        if (request.action === 'toggleSubtitles' && typeof callback === 'function') {
          respondToSubtitleToggle = callback as (response: unknown) => void
        }
        return undefined as never
      })

      const video = document.createElement('video')
      document.body.appendChild(video)
      window.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyP',
          key: 'p',
          bubbles: true,
          cancelable: true,
        })
      )
      await Promise.resolve()
      await Promise.resolve()

      pipWindow.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyC',
          key: 'c',
          bubbles: true,
          cancelable: true,
        })
      )
      expect(respondToSubtitleToggle).toBeTypeOf('function')

      pipWindow.dispatchEvent(
        new KeyboardEvent('keydown', {
          code: 'KeyP',
          key: 'p',
          bubbles: true,
          cancelable: true,
        })
      )
      await Promise.resolve()
      await Promise.resolve()
      expect(video.parentElement).toBe(document.body)

      respondToSubtitleToggle?.({
        success: true,
        result: {
          action: 'toggleSubtitles',
          playerApiFound: true,
          playerFound: true,
          seekCalled: false,
          sessionIds: ['session-id'],
          subtitleToggleCalled: true,
          subtitlesEnabled: false,
        },
      })

      await vi.waitFor(async () => {
        expect((await getSettings()).pip.subtitlesEnabled).toBe(false)
      })
    } finally {
      cleanup()
    }
  })
})
