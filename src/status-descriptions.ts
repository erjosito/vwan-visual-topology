export const findingSeverityDescriptions = {
  error: 'Error: the model found a configuration or routing fault. This is not a live Azure health check.',
  warning: 'Warning: the model found a potential risk or missing information that needs attention, not a confirmed outage.',
  info: 'Information: guidance or a model limitation, not a detected fault.',
  unknown: 'Not assessed: the inputs, ownership, scope or analysis do not justify a decision. A missing route is not automatically a verified deny.',
} as const

export const assessmentStatusDescriptions = {
  satisfied: 'Satisfied: the explicit requirement or configuration check passed in the modeled snapshot.',
  violated: 'Violated: the engine found evidence contrary to the explicit requirement or configuration check.',
  'not-assessed': findingSeverityDescriptions.unknown,
} as const
