import { useEffect, useEffectEvent } from 'react'
import { guidanceAnchor } from './guidance'
import { registeredGuidanceAnchors, visibleGuidanceBox } from './guidance-anchors'
import type { LearningObservation } from './runner'

export function LearningInspection({ observation, prefixPresent, onObserve, diagnostic = false }: {
  observation: LearningObservation
  prefixPresent: boolean
  onObserve?: (event: LearningObservation) => void
  diagnostic?: boolean
}) {
  const report = useEffectEvent((event: LearningObservation) => onObserve?.(event))
  const observerPresent = useEffectEvent(() => !!onObserve)
  useEffect(() => {
    const configuration = observation.hubId && observation.vnetId && observation.prefix === 'connection-routing'
    const key = observation.view ? guidanceAnchor(observation.view, observation.prefix)
      : configuration ? guidanceAnchor('connection-routing', observation.hubId!, observation.vnetId!)
      : observation.vnetId && observation.subnetId
      ? prefixPresent ? guidanceAnchor('effective-prefix', observation.vnetId, observation.subnetId, observation.prefix)
        : guidanceAnchor('effective-table', observation.vnetId, observation.subnetId)
      : observation.hubId && observation.tableId
        ? prefixPresent ? guidanceAnchor('hub-effective-prefix', observation.hubId, observation.tableId, observation.prefix)
          : guidanceAnchor('hub-effective-table', observation.hubId, observation.tableId)
        : observation.siteId
          ? prefixPresent ? guidanceAnchor('site-effective-prefix', observation.siteId, observation.prefix)
            : guidanceAnchor('site-effective-table', observation.siteId)
          : observation.vnetId && observation.gatewayId
            ? prefixPresent ? guidanceAnchor('gateway-effective-prefix', observation.vnetId, observation.gatewayId, observation.prefix)
              : guidanceAnchor('gateway-effective-table', observation.vnetId, observation.gatewayId)
            : observation.locationId
              ? prefixPresent ? guidanceAnchor('er-effective-prefix', observation.locationId, observation.prefix)
                : guidanceAnchor('er-effective-table', observation.locationId)
              : observation.vnetId
                ? guidanceAnchor('packet-result', observation.vnetId, observation.prefix)
          : undefined
    let visibleSince: number | undefined
    const timer = setInterval(() => {
      let reason = document.visibilityState !== 'visible' ? 'document-hidden' : 'anchor-missing'
      let width: number | undefined, height: number | undefined
      const visible = document.visibilityState === 'visible' && key && registeredGuidanceAnchors().some((element) => {
        if (element.getAttribute('data-learning-anchor') !== key) return false
        if (configuration) {
          const fields = Array.from(element.querySelectorAll('[data-learning-evidence]'))
          return fields.length === 2 && fields.every((field) => {
            const box = visibleGuidanceBox(field), bounds = field.getBoundingClientRect()
            return box && box.width + 1 >= bounds.width && box.height + 1 >= bounds.height
          })
        }
        const evidence = prefixPresent ? Array.from(element.querySelectorAll('code'))
          .find((candidate) => candidate.textContent === observation.prefix) : element
        if (!evidence) return false
        const box = visibleGuidanceBox(evidence), bounds = evidence.getBoundingClientRect()
        width = box?.width; height = box?.height
        reason = !box ? 'no-native-visible-box' : 'native-visible-box-too-small'
        return box && (prefixPresent ? box.width + 1 >= bounds.width && box.height + 1 >= bounds.height
          : box.width >= 80 && box.height >= 18)
      })
      if (diagnostic) console.debug('LEARNING_DIAG', JSON.stringify({
        phase: 'visibility', view: observation.view, token: observation.token, atMs: Math.round(performance.now()),
        hasObserver: observerPresent(),
        visible: !!visible, reason: visible ? 'visible' : reason, documentVisibility: document.visibilityState,
        width, height, dwellMs: visibleSince === undefined ? 0 : Math.round(performance.now() - visibleSince),
      }))
      if (!visible) { visibleSince = undefined; return }
      visibleSince ??= performance.now()
      if (performance.now() - visibleSince < 750) return
      clearInterval(timer)
      if (diagnostic) console.debug('LEARNING_DIAG', JSON.stringify({
        phase: 'emit', view: observation.view, token: observation.token, atMs: Math.round(performance.now()),
      }))
      report(observation)
    }, 150)
    return () => {
      clearInterval(timer)
      if (diagnostic) console.debug('LEARNING_DIAG', JSON.stringify({
        phase: 'unmount', view: observation.view, token: observation.token, atMs: Math.round(performance.now()),
        dwellMs: visibleSince === undefined ? 0 : Math.round(performance.now() - visibleSince),
      }))
    }
  }, [observation, prefixPresent, diagnostic])
  return null
}
