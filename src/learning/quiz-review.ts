import type { CourseBundle } from './course-contract'

const escape = (value: string) => value.replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]!)

/** Offline editorial output only; never imports a runner or reads learner storage. */
export function renderQuizReview(bundles: readonly CourseBundle[], revision: string): string {
  const sections: string[] = []
  for (const bundle of bundles) for (const language of ['en', 'ja'] as const) {
    const edition = `${bundle.course.id}-${language}`
    const navigation: string[] = []
    const lessons: string[] = []
    for (const lessonId of bundle.course.lessonOrder) {
      const lesson = bundle.lessons.find((entry) => entry.id === lessonId)!
      const tasks: string[] = []
      for (const taskId of lesson.taskOrder) {
        const task = lesson.tasks.find((entry) => entry.id === taskId)!
        const check = bundle.checks.find((entry) => entry.id === task.checkId)!
        if (check.kind !== 'quiz.answered') {
          tasks.push(`<li><strong>${escape(task.id)}</strong>: ${escape(task.instruction[language])}</li>`)
          continue
        }
        const anchor = `${edition}-${task.id}`
        navigation.push(`<a href="#${escape(anchor)}">${escape(task.id)}</a>`)
        const { question, choices, correctChoiceId } = check.params
        tasks.push(`<li id="${escape(anchor)}" data-quiz="${escape(task.id)}">
<h4>${escape(task.id)}: ${escape(task.title[language])}</h4>
<p>${escape(task.instruction[language])}</p>
<p><strong>${escape(question[language])}</strong></p>
<ol type="A">${choices.map((choice) => `<li>${escape(choice.text[language])}</li>`).join('')}</ol>
<details class="answer"><summary>Reveal key, stable choice IDs and feedback / 正解・選択肢 ID・解説を表示</summary>
<p>Correct / 正解: ${String.fromCharCode(65 + choices.findIndex((choice) => choice.id === correctChoiceId))}</p>
<ul>${choices.map((choice, index) => `<li>${String.fromCharCode(65 + index)} (${escape(choice.id)}): ${escape(choice.feedback[language])}</li>`).join('')}</ul>
</details></li>`)
      }
      const scenario = bundle.scenarios.find((entry) => entry.id === lesson.scenarioId)!
      lessons.push(`<section><h3>${escape(lesson.title[language])}</h3>
<p>${escape(lesson.context?.[language] ?? lesson.objective[language])}</p>
<details><summary>Starter topology facts (JSON) / 初期トポロジーの構成情報 (JSON)</summary>
<p>This is the lesson starter, not the state after the steps below. / 以下の手順を実施する前の初期構成です。</p>
<pre>${escape(JSON.stringify(scenario.document, null, 2))}</pre></details>
<ol>${tasks.join('\n')}</ol></section>`)
    }
    sections.push(`<section id="${escape(edition)}" lang="${language}">
<h2>${escape(bundle.course.id)} / ${language.toUpperCase()} / content ${bundle.course.contentVersion}</h2>
<nav>${navigation.join(' · ')}</nav>${lessons.join('\n')}</section>`)
  }
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>EN/JA quiz editorial review</title>
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:76rem;margin:auto;padding:2rem;color:#17212b;background:#fff}h2{border-top:2px solid #576574;padding-top:1rem}li{margin:.65rem 0}nav{line-height:2}details{border:1px solid #888;padding:.6rem;margin:1rem 0}summary{cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.8rem}h4{margin-bottom:.4rem}a{color:#0645ad}</style>
<h1>EN/JA quiz editorial review</h1>
<p>Source revision: <code>${escape(revision)}</code>. Generated from all three shipped course bundles.</p>
<p>Read the scenario, starter facts and preceding steps before each question. Steps describe the expected learner actions, not a live evaluated snapshot. Compare the options before opening Reveal; choice IDs can be mnemonic and are deliberately hidden until then. Hints, debriefs and other quiz keys are not prerequisites for this pass. Record a provisional answer and style concerns before revealing feedback.</p>
<p>シナリオ、初期構成、各質問までの手順を読んでください。手順は学習者が行う操作を示し、評価済みの実行状態ではありません。選択肢を比較し、仮の回答と表現上の懸念を記録してから正解と解説を表示してください。選択肢 ID は答えを連想させる場合があるため、表示時まで隠しています。</p>
<p>This static, offline document has no scripts, forms, network requests or learner storage. It awards no XP and cannot change progress. Model/automated review is not independent human SME, native-speaker or learner acceptance. Routing snapshots do not establish security enforcement, live convergence or session continuity.</p>
${sections.join('\n')}</html>`
}
