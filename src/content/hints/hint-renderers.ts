import {
  HINT_ENTER_TRANSITION,
  HINT_EXIT_TRANSFORM,
  HINT_EXIT_TRANSITION,
  HINT_HIDDEN_TRANSFORM,
  HINT_SURFACE_BACKGROUND,
  HINT_VISIBLE_OPACITY,
  HINT_VISIBLE_TRANSFORM,
  MEDIA_HINT_ID,
  LOADING_HINT_ID,
  LOADING_HINT_LABEL_ID,
  TEXT_HINT_ID,
  TEXT_HINT_LABEL_ID,
  TEXT_HINT_VISIBLE_DURATION_MS,
  PLAYBACK_HINT_ENTER_TRANSITION,
  PLAYBACK_HINT_EXIT_MS,
  PLAYBACK_HINT_EXIT_TRANSFORM,
  PLAYBACK_HINT_EXIT_TRANSITION,
  PLAYBACK_HINT_HIDDEN_TRANSFORM,
  PLAYBACK_HINT_ID,
  PLAYBACK_HINT_TOTAL_DURATION_MS,
  PLAYBACK_HINT_VISIBLE_TRANSFORM,
  SEEK_ACCUMULATION_WINDOW_MS,
  SEEK_HINT_ENTER_TRANSITION,
  SEEK_HINT_EXIT_TRANSITION,
  SEEK_HINT_ID,
  SEEK_HINT_OUTER_TRANSFORM,
  HOLD_SPEED_HINT_ENTER_TRANSITION,
  HOLD_SPEED_HINT_HIDDEN_TRANSFORM,
  HOLD_SPEED_HINT_ID,
  HOLD_SPEED_HINT_VISIBLE_TRANSFORM,
  SPEED_HINT_ID,
  SPEED_HINT_LABEL_ID,
  POSITION_HINT_ID,
  POSITION_HINT_LABEL_ID,
  TRANSIENT_HINT_VISIBLE_DURATION_MS,
  VOLUME_HINT_ID,
  VOLUME_HINT_LABEL_ENTER_TRANSITION,
  VOLUME_HINT_LABEL_EXIT_TRANSFORM,
  VOLUME_HINT_LABEL_EXIT_TRANSITION,
  VOLUME_HINT_LABEL_HIDDEN_TRANSFORM,
  VOLUME_HINT_LABEL_ID,
  VOLUME_HINT_LABEL_VISIBLE_TRANSFORM,
} from './hint-constants'
import {
  createHintIcon,
  mediaHintIcons,
  renderHintIcon,
  type HintIcon,
  type HintRequest,
} from './hint-definitions'
import {
  getHintTransform,
  positionCenteredHint,
  positionLabeledHintLabel,
  positionSeekHint,
  positionHoldSpeedHint,
  setStyles,
  type StyleMap,
} from './hint-layout'

export type SeekSeries = {
  direction: -1 | 1
  seconds: number
  updatedAt: number
}

export type HintRendererContext = {
  readonly renderDoc: Document
  readonly responsive: boolean
  getRoot: () => HTMLElement | null
  createRoot: (id: string, styles: StyleMap) => HTMLElement
  scheduleExit: (delay: number, callback: () => void) => void
}

const getTransform = (context: HintRendererContext, transform: string): string =>
  getHintTransform(context.responsive, transform, true)

const isHTMLElementInDocument = (
  element: Element | null,
  ownerDocument: Document
): element is HTMLElement => {
  const HTMLElementConstructor = ownerDocument.defaultView?.HTMLElement
  return Boolean(HTMLElementConstructor && element instanceof HTMLElementConstructor)
}

const scheduleMediaExit = (
  context: HintRendererContext, root: HTMLElement, durationMs = TRANSIENT_HINT_VISIBLE_DURATION_MS,
): void => {
  context.scheduleExit(durationMs, () => {
    root.style.transition = HINT_EXIT_TRANSITION
    root.style.opacity = '0'
    root.style.transform = getTransform(context, HINT_EXIT_TRANSFORM)
  })
}

export const renderMediaHint = (
  context: HintRendererContext,
  request: Extract<HintRequest, { type: 'media' }>
): void => {
  const root = context.getRoot()
  const visibleRoot =
    root?.isConnected && root.id === MEDIA_HINT_ID && root.style.opacity === HINT_VISIBLE_OPACITY
      ? root
      : null
  const existingIcon = visibleRoot?.firstElementChild as HTMLElement | null
  const existingLabel = visibleRoot?.lastElementChild as HTMLElement | null
  const compact = request.compact ?? request.icon === mediaHintIcons.subtitles
  const applySize = (root: HTMLElement, label: HTMLElement): void => {
    setStyles(root, {
      gap: compact ? '4px' : '8px',
      padding: compact ? '12px 20px' : '20px 32px',
      borderRadius: compact ? '10px' : '12px',
    })
    label.style.fontSize = compact ? '12px' : '13px'
  }

  if (visibleRoot && existingIcon && existingLabel) {
    existingIcon.replaceChildren(renderHintIcon(context.renderDoc, request.icon))
    existingIcon.style.transform = compact ? 'scale(0.82)' : ''
    existingLabel.textContent = request.label
    applySize(visibleRoot, existingLabel)
    positionCenteredHint(visibleRoot, context.renderDoc)
    scheduleMediaExit(context, visibleRoot, request.durationMs)
    return
  }

  const nextRoot = context.createRoot(MEDIA_HINT_ID, {
    position: 'fixed',
    top: '0',
    left: '0',
    transform: getTransform(context, HINT_HIDDEN_TRANSFORM),
    display: 'flex',
    alignItems: 'center',
    flexDirection: 'column',
    gap: '8px',
    padding: '20px 32px',
    borderRadius: '12px',
    background: HINT_SURFACE_BACKGROUND,
    color: 'white',
    fontFamily: 'sans-serif',
    pointerEvents: 'none',
    zIndex: '2147483647',
    opacity: '0',
    transition: HINT_ENTER_TRANSITION,
    willChange: 'opacity,transform',
  })
  const icon = context.renderDoc.createElement('div')
  icon.appendChild(renderHintIcon(context.renderDoc, request.icon))
  icon.style.color = 'white'
  icon.style.transform = compact ? 'scale(0.82)' : ''
  const label = context.renderDoc.createElement('span')
  label.textContent = request.label
  setStyles(label, { fontSize: '13px', fontWeight: '600', letterSpacing: '0.03em' })
  applySize(nextRoot, label)
  nextRoot.replaceChildren(icon, label)
  positionCenteredHint(nextRoot, context.renderDoc)
  nextRoot.style.visibility = 'visible'
  nextRoot.style.opacity = '0'
  nextRoot.style.transform = getTransform(context, HINT_HIDDEN_TRANSFORM)
  void nextRoot.offsetWidth
  nextRoot.style.opacity = HINT_VISIBLE_OPACITY
  nextRoot.style.transform = getTransform(context, HINT_VISIBLE_TRANSFORM)
  scheduleMediaExit(context, nextRoot, request.durationMs)
}

export const renderPlaybackHint = (
  context: HintRendererContext,
  request: Extract<HintRequest, { type: 'playback' }>
): void => {
  const root = context.createRoot(PLAYBACK_HINT_ID, {
    position: 'fixed',
    top: '0',
    left: '0',
    transform: getTransform(context, PLAYBACK_HINT_HIDDEN_TRANSFORM),
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '92px',
    height: '92px',
    boxSizing: 'border-box',
    borderRadius: '50%',
    background: HINT_SURFACE_BACKGROUND,
    color: request.color ?? 'white',
    pointerEvents: 'none',
    zIndex: '2147483647',
    opacity: '0',
    transition: PLAYBACK_HINT_ENTER_TRANSITION,
    willChange: 'opacity,transform',
  })
  const icon = context.renderDoc.createElement('div')
  icon.appendChild(renderHintIcon(context.renderDoc, request.icon))
  setStyles(icon, {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    lineHeight: '0',
    transform: 'scale(0.82)',
    transformOrigin: 'center',
  })
  root.replaceChildren(icon)
  positionCenteredHint(root, context.renderDoc)
  root.style.visibility = 'visible'
  root.style.opacity = '0'
  root.style.transform = getTransform(context, PLAYBACK_HINT_HIDDEN_TRANSFORM)
  void root.offsetWidth
  root.style.opacity = HINT_VISIBLE_OPACITY
  root.style.transform = getTransform(context, PLAYBACK_HINT_VISIBLE_TRANSFORM)
  context.scheduleExit(PLAYBACK_HINT_TOTAL_DURATION_MS - PLAYBACK_HINT_EXIT_MS, () => {
    root.style.transition = PLAYBACK_HINT_EXIT_TRANSITION
    root.style.opacity = '0'
    root.style.transform = getTransform(context, PLAYBACK_HINT_EXIT_TRANSFORM)
  })
}

const scheduleLabeledHintExit = (
  context: HintRendererContext,
  root: HTMLElement,
  circle: HTMLElement,
  label: HTMLElement
): void => {
  context.scheduleExit(TRANSIENT_HINT_VISIBLE_DURATION_MS, () => {
    root.style.transition = PLAYBACK_HINT_EXIT_TRANSITION
    root.style.opacity = '0'
    circle.style.transition = PLAYBACK_HINT_EXIT_TRANSITION
    circle.style.transform = getTransform(context, PLAYBACK_HINT_EXIT_TRANSFORM)
    label.style.transition = VOLUME_HINT_LABEL_EXIT_TRANSITION
    label.style.opacity = '0'
    label.style.transform = getTransform(context, VOLUME_HINT_LABEL_EXIT_TRANSFORM)
  })
}

const createLabeledHintLabel = (context: HintRendererContext, labelId: string, text: string): HTMLElement => {
  const label = context.renderDoc.createElement('div')
  label.id = labelId
  label.textContent = text
  setStyles(label, {
    position: 'absolute',
    left: '50%',
    top: '10%',
    transform: getTransform(context, VOLUME_HINT_LABEL_HIDDEN_TRANSFORM),
    transformOrigin: 'top center',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    boxSizing: 'border-box',
    minWidth: '68px',
    minHeight: '38px',
    padding: '6px 10px',
    borderRadius: '4px',
    background: HINT_SURFACE_BACKGROUND,
    color: 'white',
    fontFamily: 'Arial,sans-serif',
    fontSize: '16px',
    fontWeight: '400',
    lineHeight: '22px',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
    zIndex: '2147483647',
    opacity: '0',
    transition: VOLUME_HINT_LABEL_ENTER_TRANSITION,
    willChange: 'opacity,transform',
  })
  return label
}

const renderLabeledHint = (
  context: HintRendererContext,
  request: { icon: HintIcon; label: string },
  hintId: string,
  labelId: string,
  zIndex = '2147483647'
): void => {
  const root = context.getRoot()
  const visibleRoot =
    root?.isConnected && root.id === hintId && root.style.opacity === HINT_VISIBLE_OPACITY
      ? root
      : null
  const existingCircle = visibleRoot?.firstElementChild ?? null
  const existingIcon = existingCircle?.firstElementChild as HTMLElement | null
  const existingLabel = visibleRoot?.querySelector<HTMLElement>(`#${labelId}`)

  if (
    visibleRoot &&
    isHTMLElementInDocument(existingCircle, context.renderDoc) &&
    existingIcon &&
    existingLabel
  ) {
    existingIcon.replaceChildren(renderHintIcon(context.renderDoc, request.icon))
    existingLabel.textContent = request.label
    positionCenteredHint(existingCircle, context.renderDoc)
    positionLabeledHintLabel(existingLabel)
    scheduleLabeledHintExit(context, visibleRoot, existingCircle, existingLabel)
    return
  }

  const nextRoot = context.createRoot(hintId, {
    position: 'fixed',
    top: '0',
    left: '0',
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    background: 'transparent',
    color: 'white',
    pointerEvents: 'none',
    zIndex,
    opacity: '0',
    transition: PLAYBACK_HINT_ENTER_TRANSITION,
    willChange: 'opacity,transform',
  })

  const circle = context.renderDoc.createElement('div')
  setStyles(circle, {
    position: 'absolute',
    top: '0',
    left: '0',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '92px',
    height: '92px',
    boxSizing: 'border-box',
    borderRadius: '50%',
    background: HINT_SURFACE_BACKGROUND,
    color: 'white',
    pointerEvents: 'none',
    opacity: '1',
    transform: getTransform(context, PLAYBACK_HINT_HIDDEN_TRANSFORM),
    transition: PLAYBACK_HINT_ENTER_TRANSITION,
    willChange: 'opacity,transform',
  })
  const icon = context.renderDoc.createElement('div')
  icon.appendChild(renderHintIcon(context.renderDoc, request.icon))
  setStyles(icon, {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    lineHeight: '0',
    transform: 'scale(0.82)',
    transformOrigin: 'center',
  })
  circle.append(icon)

  const label = createLabeledHintLabel(context, labelId, request.label)
  nextRoot.replaceChildren(circle, label)

  positionCenteredHint(circle, context.renderDoc)
  positionLabeledHintLabel(label)
  nextRoot.style.visibility = 'visible'
  nextRoot.style.opacity = '0'
  circle.style.transform = getTransform(context, PLAYBACK_HINT_HIDDEN_TRANSFORM)
  label.style.opacity = '0'
  label.style.transform = getTransform(context, VOLUME_HINT_LABEL_HIDDEN_TRANSFORM)
  void nextRoot.offsetWidth
  nextRoot.style.opacity = HINT_VISIBLE_OPACITY
  circle.style.transform = getTransform(context, PLAYBACK_HINT_VISIBLE_TRANSFORM)
  label.style.opacity = '1'
  label.style.transform = getTransform(context, VOLUME_HINT_LABEL_VISIBLE_TRANSFORM)
  scheduleLabeledHintExit(context, nextRoot, circle, label)
}

export const renderTextHint = (
  context: HintRendererContext,
  request: Extract<HintRequest, { type: 'text' }>
): void => {
  const persistentLoading = request.loading && request.durationMs === null
  const rootId = persistentLoading ? LOADING_HINT_ID : TEXT_HINT_ID
  const labelId = persistentLoading ? LOADING_HINT_LABEL_ID : TEXT_HINT_LABEL_ID
  const current = context.getRoot()
  const visible = current?.isConnected && current.id === rootId && current.style.opacity === HINT_VISIBLE_OPACITY
  const root = visible ? current : context.createRoot(rootId, {
    position: 'fixed', top: '0', left: '0', width: '100%', height: '100%',
    background: 'transparent', pointerEvents: 'none', zIndex: '2147483647',
    transition: PLAYBACK_HINT_ENTER_TRANSITION,
  })
  let label = root.querySelector<HTMLElement>(`#${labelId}`)
  if (!label) {
    label = createLabeledHintLabel(context, labelId, request.label)
    setStyles(label, { maxWidth: 'calc(100% - 32px)', width: 'max-content', whiteSpace: 'normal', overflowWrap: 'anywhere', textAlign: 'center' })
    label.setAttribute('role', 'status')
    root.replaceChildren(label)
  }
  if (request.loading) {
    const styleId = 'shortcut-override-hint-loading-style'
    if (!context.renderDoc.getElementById(styleId)) {
      const style = context.renderDoc.createElement('style')
      style.id = styleId
      style.textContent = `
        @keyframes shortcut-override-hint-spin { to { transform: rotate(360deg); } }
        :is(#${LOADING_HINT_LABEL_ID}, #${TEXT_HINT_LABEL_ID}) [data-hint-loading] { animation: shortcut-override-hint-spin 1600ms linear infinite; }
        @media (prefers-reduced-motion: reduce) {
          :is(#${LOADING_HINT_LABEL_ID}, #${TEXT_HINT_LABEL_ID}) [data-hint-loading] { animation: none; }
        }
      `
      context.renderDoc.head.append(style)
    }
    const spinner = context.renderDoc.createElement('span')
    spinner.dataset.hintLoading = 'true'
    spinner.setAttribute('aria-hidden', 'true')
    setStyles(spinner, { width: '14px', height: '14px', boxSizing: 'border-box', flexShrink: '0', border: '2px solid rgba(255,255,255,0.3)', borderTopColor: 'white', borderRadius: '50%' })
    const text = context.renderDoc.createElement('span')
    text.textContent = request.label
    text.style.minWidth = '0'
    label.style.gap = '8px'
    label.replaceChildren(spinner, text)
  } else {
    label.style.gap = ''
    label.textContent = request.label
  }
  positionLabeledHintLabel(label)
  if (persistentLoading) label.style.top = 'calc(10% + 44px)'
  root.style.visibility = 'visible'
  root.style.opacity = HINT_VISIBLE_OPACITY
  if (!visible) {
    label.style.transition = VOLUME_HINT_LABEL_ENTER_TRANSITION
    label.style.opacity = '0'
    label.style.transform = getTransform(context, VOLUME_HINT_LABEL_HIDDEN_TRANSFORM)
    void label.offsetWidth
    label.style.opacity = HINT_VISIBLE_OPACITY
    label.style.transform = getTransform(context, VOLUME_HINT_LABEL_VISIBLE_TRANSFORM)
  }
  if (request.durationMs === null) return
  context.scheduleExit(request.durationMs ?? TEXT_HINT_VISIBLE_DURATION_MS, () => {
    label.style.transition = VOLUME_HINT_LABEL_EXIT_TRANSITION
    label.style.opacity = '0'
    label.style.transform = getTransform(context, VOLUME_HINT_LABEL_EXIT_TRANSFORM)
    root.style.transition = PLAYBACK_HINT_EXIT_TRANSITION
    root.style.opacity = '0'
  })
}

export const renderVolumeHint = (
  context: HintRendererContext,
  request: Extract<HintRequest, { type: 'volume' }>
): void => renderLabeledHint(context, request, VOLUME_HINT_ID, VOLUME_HINT_LABEL_ID)

export const renderSpeedHint = (
  context: HintRendererContext,
  request: Extract<HintRequest, { type: 'speed' }>
): void =>
  renderLabeledHint(
    context,
    request,
    SPEED_HINT_ID,
    SPEED_HINT_LABEL_ID,
    context.responsive ? '9' : '2147483647'
  )

export const renderPositionHint = (
  context: HintRendererContext,
  request: Extract<HintRequest, { type: 'position' }>
): void => renderLabeledHint(context, request, POSITION_HINT_ID, POSITION_HINT_LABEL_ID)

const updateSeekLabel = (
  renderDoc: Document,
  label: HTMLElement,
  direction: -1 | 1,
  seconds: number
): void => {
  let sign = label.querySelector<HTMLElement>('[data-seek-sign]')
  let value = label.querySelector<HTMLElement>('[data-seek-value]')

  if (!sign || !value) {
    sign = renderDoc.createElement('span')
    value = renderDoc.createElement('span')
    sign.dataset.seekSign = 'true'
    value.dataset.seekValue = 'true'
    label.replaceChildren(sign, value)
  }

  setStyles(sign, {
    display: 'inline-block',
    fontSize: direction > 0 ? '24px' : '22px',
    lineHeight: '1',
    transform: 'none',
  })
  sign.textContent = direction > 0 ? '+' : '−'
  value.textContent = seconds.toString()
}

const scheduleSeekExit = (context: HintRendererContext, root: HTMLElement): void => {
  context.scheduleExit(TRANSIENT_HINT_VISIBLE_DURATION_MS, () => {
    root.style.transition = SEEK_HINT_EXIT_TRANSITION
    root.style.opacity = '0'
  })
}

export const renderSeekHint = (
  context: HintRendererContext,
  request: Extract<HintRequest, { type: 'seek' }>,
  previousSeries: SeekSeries | null
): SeekSeries => {
  const now = Date.now()
  const continuesSeries =
    previousSeries !== null &&
    previousSeries.direction === request.direction &&
    now - previousSeries.updatedAt <= SEEK_ACCUMULATION_WINDOW_MS
  const seconds = continuesSeries
    ? previousSeries.seconds + Math.abs(request.seconds)
    : Math.abs(request.seconds)
  const nextSeries = { direction: request.direction, seconds, updatedAt: now }

  const root = context.getRoot()
  const visibleRoot =
    continuesSeries &&
    root?.isConnected &&
    root.id === SEEK_HINT_ID &&
    root.dataset.seekDirection === request.direction.toString()
      ? root
      : null
  const existingContent = visibleRoot?.querySelector<HTMLElement>('[data-hint-content="seek"]')
  const existingLabel = existingContent?.querySelector<HTMLElement>('span')

  if (visibleRoot && existingContent && existingLabel) {
    visibleRoot.dataset.seekAccumulatedSeconds = seconds.toString()
    updateSeekLabel(context.renderDoc, existingLabel, request.direction, seconds)
    positionSeekHint(visibleRoot, context.renderDoc, context.responsive, request.direction)
    visibleRoot.style.visibility = 'visible'
    visibleRoot.style.transition = SEEK_HINT_ENTER_TRANSITION
    visibleRoot.style.opacity = '1'
    scheduleSeekExit(context, visibleRoot)
    return nextSeries
  }

  const nextRoot = context.createRoot(SEEK_HINT_ID, {
    position: 'fixed',
    top: '0',
    left: '0',
    transform: getTransform(context, SEEK_HINT_OUTER_TRANSFORM),
    transformOrigin: request.direction > 0 ? 'right center' : 'left center',
    display: 'block',
    color: 'white',
    pointerEvents: 'none',
    zIndex: '2147483647',
    opacity: '0',
    transition: SEEK_HINT_ENTER_TRANSITION,
    willChange: 'opacity',
  })
  nextRoot.dataset.seekDirection = request.direction.toString()
  nextRoot.dataset.seekAccumulatedSeconds = seconds.toString()
  const content = context.renderDoc.createElement('div')
  content.dataset.hintContent = 'seek'
  setStyles(content, {
    display: 'flex',
    alignItems: 'center',
    gap: '14px',
    flexDirection: request.direction > 0 ? 'row' : 'row-reverse',
    fontFamily: 'Arial,sans-serif',
    fontSize: '22px',
    fontWeight: '700',
    lineHeight: '28px',
    whiteSpace: 'nowrap',
  })
  const label = context.renderDoc.createElement('span')
  setStyles(label, {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    fontSize: '24px',
    fontWeight: '700',
    lineHeight: '28px',
    textShadow: '0 1px 3px rgba(0,0,0,0.5)',
  })
  updateSeekLabel(context.renderDoc, label, request.direction, seconds)
  const icon = context.renderDoc.createElement('div')
  setStyles(icon, {
    display: 'flex',
    alignItems: 'center',
    lineHeight: '0',
    filter: 'drop-shadow(0 1px 3px rgba(0,0,0,0.45))',
  })
  const path = request.direction > 0 ? 'M2 3l9 9-9 9' : 'M13 3l-9 9 9 9'
  const seekIcon = createHintIcon(
    {
      'data-hint-icon': request.direction > 0 ? 'seek-forward' : 'seek-backward',
      'data-seek-arrow-count': 1,
      viewBox: '0 0 17 24',
      width: 21,
      height: 30,
      fill: 'none',
      stroke: 'white',
      'stroke-width': 3.25,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
    },
    [{ tag: 'path', attributes: { d: path } }]
  )
  icon.appendChild(renderHintIcon(context.renderDoc, seekIcon))
  content.append(label, icon)
  nextRoot.replaceChildren(content)
  positionSeekHint(nextRoot, context.renderDoc, context.responsive, request.direction)
  nextRoot.style.visibility = 'visible'
  nextRoot.style.opacity = '0'
  void nextRoot.offsetWidth
  nextRoot.style.opacity = '1'
  scheduleSeekExit(context, nextRoot)
  return nextSeries
}

export const renderHoldSpeedHint = (
  context: HintRendererContext,
  request: Extract<HintRequest, { type: 'holdSpeed' }>
): void => {
  const root = context.createRoot(HOLD_SPEED_HINT_ID, {
    position: 'fixed',
    top: '0',
    left: '0',
    transform: getTransform(context, HOLD_SPEED_HINT_HIDDEN_TRANSFORM),
    transformOrigin: 'top center',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '5px',
    boxSizing: 'border-box',
    minHeight: '32px',
    padding: '6px 14px',
    borderRadius: '999px',
    background: HINT_SURFACE_BACKGROUND,
    color: 'white',
    fontFamily: 'Arial,sans-serif',
    fontSize: '13px',
    fontWeight: '600',
    lineHeight: '18px',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
    zIndex: context.responsive ? '9' : '2147483647',
    opacity: '0',
    transition: HOLD_SPEED_HINT_ENTER_TRANSITION,
    willChange: 'opacity,transform',
  })
  const label = context.renderDoc.createElement('span')
  label.textContent = request.label
  const icon = context.renderDoc.createElement('div')
  icon.appendChild(renderHintIcon(context.renderDoc, mediaHintIcons.holdSpeed))
  setStyles(icon, {
    display: 'flex',
    alignItems: 'center',
    lineHeight: '0',
    transform: 'scale(0.9)',
    transformOrigin: 'center',
  })
  root.replaceChildren(label, icon)
  positionHoldSpeedHint(root, context.renderDoc)
  root.style.visibility = 'visible'
  root.style.opacity = '0'
  root.style.transform = getTransform(context, HOLD_SPEED_HINT_HIDDEN_TRANSFORM)
  void root.offsetWidth
  root.style.opacity = HINT_VISIBLE_OPACITY
  root.style.transform = getTransform(context, HOLD_SPEED_HINT_VISIBLE_TRANSFORM)
}
