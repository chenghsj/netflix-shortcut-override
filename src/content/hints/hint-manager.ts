import {
  HINT_IDS,
  LOADING_HINT_ID,
  TEXT_HINT_LABEL_ID,
  HOLD_SPEED_HINT_ID,
  POSITION_HINT_LABEL_ID,
  SPEED_HINT_LABEL_ID,
  VOLUME_HINT_LABEL_ID,
} from './hint-constants'
import {
  createHintIcon,
  mediaHintIcons,
  type HintIcon,
  type HintManager,
  type HintRequest,
} from './hint-definitions'
import {
  getHintRenderDocument,
  getHintRenderHost,
  positionCenteredHint,
  positionLabeledHintLabel,
  positionSeekHint,
  positionHoldSpeedHint,
  updateHintScale,
  type StyleMap,
} from './hint-layout'
import { isPipDocument } from '@/content/pip/pip-document'
import {
  renderMediaHint,
  renderTextHint,
  renderPlaybackHint,
  renderPositionHint,
  renderSeekHint,
  renderHoldSpeedHint,
  renderSpeedHint,
  renderVolumeHint,
  type HintRendererContext,
  type SeekSeries,
} from './hint-renderers'

export {
  createHintIcon,
  mediaHintIcons,
  type HintIcon,
  type HintManager,
  type HintRequest,
}

class DocumentHintManager implements HintManager {
  private root: HTMLElement | null = null
  private loadingRoot: HTMLElement | null = null
  private loadingRequest: HintRequest | null = null
  private holdSpeedRoot: HTMLElement | null = null
  private timer: number | null = null
  private generation = 0
  private activeRequest: HintRequest | null = null
  private seekSeries: SeekSeries | null = null
  private readonly responsive: boolean
  private readonly renderDoc: Document
  private resizeHandler: (() => void) | null = null

  constructor(renderDoc: Document) {
    this.renderDoc = renderDoc
    this.responsive = isPipDocument(renderDoc)
    this.attachResizeListener()
  }

  show(request: HintRequest): void {
    this.attachResizeListener()
    if (request.type === 'text' && request.loading && request.durationMs === null) {
      this.loadingRequest = request
      renderTextHint({
        ...this.rendererContext,
        getRoot: () => this.loadingRoot,
        createRoot: (id, styles) => this.loadingRoot = this.createIndependentRoot(id, styles),
      }, request)
      return
    }
    if (request.type === 'holdSpeed') {
      renderHoldSpeedHint(this.holdSpeedRendererContext, request)
      return
    }

    this.clearTimer()
    if (request.type !== 'seek') this.seekSeries = null
    this.activeRequest = request

    switch (request.type) {
      case 'text':
        renderTextHint(this.rendererContext, request)
        return
      case 'media':
        renderMediaHint(this.rendererContext, request)
        return
      case 'playback':
        renderPlaybackHint(this.rendererContext, request)
        return
      case 'volume':
        renderVolumeHint(this.rendererContext, request)
        return
      case 'speed':
        renderSpeedHint(this.rendererContext, request)
        return
      case 'position':
        renderPositionHint(this.rendererContext, request)
        return
      case 'seek':
        this.seekSeries = renderSeekHint(this.rendererContext, request, this.seekSeries)
        return
    }
  }

  dismiss(request: HintRequest): void {
    if (this.loadingRequest === request) {
      this.loadingRoot?.remove()
      this.loadingRoot = null
      this.loadingRequest = null
      return
    }
    // A completed operation must not dismiss feedback from a newer action.
    if (this.activeRequest !== request) return
    this.clearTimer()
    this.root?.remove()
    this.root = null
    this.activeRequest = null
    this.seekSeries = null
  }

  hideHoldSpeed(): void {
    this.holdSpeedRoot?.style.setProperty('opacity', '0')
    this.holdSpeedRoot?.style.setProperty('visibility', 'hidden')
    this.renderDoc
      .querySelectorAll<HTMLElement>(`[id="${HOLD_SPEED_HINT_ID}"]`)
      .forEach(node => node.remove())
    this.holdSpeedRoot = null
  }

  hide(): void {
    this.clearTimer()
    this.loadingRequest = null
    this.loadingRoot = null
    this.activeRequest = null
    this.seekSeries = null
    this.root?.style.setProperty('opacity', '0')
    this.root?.style.setProperty('visibility', 'hidden')
    this.holdSpeedRoot?.style.setProperty('opacity', '0')
    this.holdSpeedRoot?.style.setProperty('visibility', 'hidden')
    this.root = null
    this.holdSpeedRoot = null
    this.removeAllHintNodes()
  }

  destroy(): void {
    this.hide()
    const renderWindow = this.renderDoc.defaultView
    if (renderWindow && this.resizeHandler) {
      renderWindow.removeEventListener('resize', this.resizeHandler)
    }
    this.resizeHandler = null
  }

  private get rendererContext(): HintRendererContext {
    return {
      renderDoc: this.renderDoc,
      responsive: this.responsive,
      getRoot: () => this.root,
      createRoot: (id, styles) => this.createRoot(id, styles),
      scheduleExit: (delay, callback) => this.scheduleExit(delay, callback),
    }
  }

  private get holdSpeedRendererContext(): HintRendererContext {
    return {
      renderDoc: this.renderDoc,
      responsive: this.responsive,
      getRoot: () => this.holdSpeedRoot,
      createRoot: (id, styles) => this.holdSpeedRoot = this.createIndependentRoot(id, styles),
      scheduleExit: (delay, callback) => this.scheduleExit(delay, callback),
    }
  }

  private attachResizeListener(): void {
    if (!this.responsive || this.resizeHandler) return

    const renderWindow = this.renderDoc.defaultView
    if (!renderWindow) return

    this.resizeHandler = () => {
      this.updateScale()
      this.repositionActiveHint()
    }
    renderWindow.addEventListener('resize', this.resizeHandler)
  }

  private updateScale(): void {
    if (!this.responsive) return
    if (this.loadingRoot) updateHintScale(this.loadingRoot, this.renderDoc, true)
    if (this.root) updateHintScale(this.root, this.renderDoc, true)
    if (this.holdSpeedRoot) updateHintScale(this.holdSpeedRoot, this.renderDoc, true)
  }

  private repositionActiveHint(): void {
    if (this.holdSpeedRoot) positionHoldSpeedHint(this.holdSpeedRoot, this.renderDoc)

    const root = this.root
    const request = this.activeRequest
    if (!root || !request) return

    switch (request.type) {
      case 'text': {
        const label = root.querySelector<HTMLElement>(`#${TEXT_HINT_LABEL_ID}`)
        if (label) positionLabeledHintLabel(label)
        return
      }
      case 'media':
      case 'playback':
        positionCenteredHint(root, this.renderDoc)
        return
      case 'volume':
      case 'speed':
      case 'position': {
        const circle = root.firstElementChild as HTMLElement | null
        const labelId =
          request.type === 'volume'
            ? VOLUME_HINT_LABEL_ID
            : request.type === 'speed'
              ? SPEED_HINT_LABEL_ID
              : POSITION_HINT_LABEL_ID
        const label = root.querySelector<HTMLElement>(`#${labelId}`)
        if (circle) positionCenteredHint(circle, this.renderDoc)
        if (label) positionLabeledHintLabel(label)
        return
      }
      case 'seek':
        positionSeekHint(root, this.renderDoc, this.responsive, request.direction)
        return
      case 'holdSpeed':
        positionHoldSpeedHint(root, this.renderDoc)
        return
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      const timerWindow = this.renderDoc.defaultView ?? window
      timerWindow.clearTimeout(this.timer)
    }
    this.timer = null
    this.generation += 1
  }

  private scheduleExit(delay: number, callback: () => void): void {
    const timerWindow = this.renderDoc.defaultView ?? window
    const generation = this.generation
    this.timer = timerWindow.setTimeout(() => {
      if (generation !== this.generation) return
      this.timer = null
      callback()
    }, delay)
  }

  private removeAllHintNodes(): void {
    for (const id of HINT_IDS) {
      this.renderDoc.querySelectorAll<HTMLElement>(`[id="${id}"]`).forEach(node => {
        node.style.opacity = '0'
        node.style.visibility = 'hidden'
        node.style.pointerEvents = 'none'
        node.remove()
      })
    }
    this.root = null
    this.holdSpeedRoot = null
  }

  private createRoot(id: string, styles: StyleMap): HTMLElement {
    const host = getHintRenderHost(this.renderDoc)
    let root: HTMLElement | null = null

    for (const hintId of HINT_IDS) {
      if (hintId === HOLD_SPEED_HINT_ID || hintId === LOADING_HINT_ID) continue
      for (const node of this.renderDoc.querySelectorAll<HTMLElement>(`[id="${hintId}"]`)) {
        if (hintId === id && root === null) {
          root = node
          continue
        }

        node.style.opacity = '0'
        node.style.visibility = 'hidden'
        node.style.pointerEvents = 'none'
        node.remove()
      }
    }

    if (root === null) root = this.renderDoc.createElement('div')
    root.id = id
    Object.assign(root.style, styles)
    updateHintScale(root, this.renderDoc, this.responsive)
    if (root.parentElement !== host) host.appendChild(root)
    this.root = root
    return root
  }

  private createIndependentRoot(id: string, styles: StyleMap): HTMLElement {
    const host = getHintRenderHost(this.renderDoc)
    let root: HTMLElement | null = null

    for (const node of this.renderDoc.querySelectorAll<HTMLElement>(
      `[id="${id}"]`
    )) {
      if (root === null) {
        root = node
        continue
      }

      node.remove()
    }

    if (root === null) root = this.renderDoc.createElement('div')
    root.id = id
    Object.assign(root.style, styles)
    updateHintScale(root, this.renderDoc, this.responsive)
    if (root.parentElement !== host) host.appendChild(root)
    return root
  }
}

const managersByDocument = new WeakMap<Document, DocumentHintManager>()

export const getHintManager = (targetDoc: Document): HintManager => {
  const renderDoc = getHintRenderDocument(targetDoc)
  const existing = managersByDocument.get(renderDoc)
  if (existing) return existing

  const manager = new DocumentHintManager(renderDoc)
  managersByDocument.set(renderDoc, manager)
  return manager
}
