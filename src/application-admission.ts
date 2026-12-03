export const fail = (reason: string): never => { throw new Error(`Application: ${reason}`) }
export function object(value: unknown, fields: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return fail('plain object required')
  const record = value as Record<string, unknown>
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(record))) {
    if (!fields.includes(key) || !('value' in descriptor)) fail(`unknown or unsafe field ${key}`)
  }
  return record
}
export function text(value: unknown, max = 120): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
    || ['__proto__', 'constructor', 'prototype'].includes(value)) return fail('bounded nonempty text required')
  return value
}
export function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max || Object.keys(value).length !== value.length) return fail(`dense array of at most ${max} entries required`)
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
    if (!descriptor || !('value' in descriptor)) fail('plain array values required')
  }
  return value
}
export function normalizeApplicationHost(value: unknown): string {
  const host = text(value, 253).toLowerCase().replace(/\.$/, '')
  if (!host || host.split('.').some((label) => label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))
    || /^\d+(?:\.\d+){3}$/.test(host)) return fail('explicit DNS hostname required; URLs, IP literals and wildcards are not request hosts')
  return host
}
