import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const output = process.argv[2]
if (!output || process.argv.length !== 3) throw new Error('Usage: node scripts/export-quiz-review.mjs <output.html>')
const root = fileURLToPath(new URL('../', import.meta.url))
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const dirty = execFileSync('git', ['status', '--porcelain', '--', 'src/learning'], { cwd: root, encoding: 'utf8' }).trim()
const result = await build({
  stdin: {
    contents: `export { renderQuizReview } from './src/learning/quiz-review.ts';
      export { exampleCourse } from './src/learning/course-examples.ts';
      export { scenarioBundle } from './src/learning/scenario-course.ts';
      export { curriculumV2Bundle } from './src/learning/curriculum-v2.ts';`,
    resolveDir: root,
  },
  bundle: true, format: 'esm', platform: 'node', write: false,
})
const { renderQuizReview, exampleCourse, scenarioBundle, curriculumV2Bundle } = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`)
await writeFile(output, renderQuizReview([exampleCourse, scenarioBundle, curriculumV2Bundle],
  `${revision}${dirty ? ' + uncommitted learning changes' : ''}`), 'utf8')
console.log(`Wrote offline EN/JA quiz review to ${output}`)
