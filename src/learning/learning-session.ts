import { runBrowserSimulation } from '../platform/browser'
import { createCourseRunner, type RunnerOptions } from './runner'
import { curriculumV2Bundle } from './curriculum-v2'

export const createLearningSession = (options: Omit<RunnerOptions, 'evaluate'>) =>
  createCourseRunner(curriculumV2Bundle, { ...options, evaluate: runBrowserSimulation })
