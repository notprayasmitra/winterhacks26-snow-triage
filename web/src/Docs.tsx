import {
  ArrowRight,
  BookOpen,
  Compass,
  Flag,
  Lightbulb,
  MousePointerClick,
  ShieldAlert,
  Target,
} from 'lucide-react'

// In-app guide: what Snow Triage is for, why it exists and how to run a plan. Plain language on purpose.
const steps = [
  [
    'Pick a scenario',
    'Use the scenario button at the top of the Dashboard. The built-in one is Himachal Pradesh on 18 December. Historical storms replay real snowfall sizes with simulated closures.',
  ],
  [
    'Mark which roads are blocked',
    'Click a road on the map and choose Block road or Reopen road. You can also use Close random to try a quick example, or Clear all to start from open roads.',
  ],
  [
    'Set your crews and shift',
    'Choose how many clearance crews you have and how many hours they can work. These two numbers change the plan a lot.',
  ],
  [
    'Run optimization',
    'Press Run optimization. Snow Triage works out two plans: the usual "highway first" approach, and an optimized plan that aims to reconnect the most people for each crew-hour.',
  ],
  [
    'Review the recovery plan',
    'Open Recovery plan. Switch between the two strategies, press play or drag the slider, and watch roads turn from red (blocked) to amber (being cleared) to green (restored). Click a step to see why it was chosen.',
  ],
  [
    'Compare and export',
    'The comparison chart and table show how much sooner people get back to a hospital and a supply centre. Use Export to download everything as a CSV for your report.',
  ],
] as const

const legend = [
  ['Teal road', 'Open'],
  ['Red dashed road', 'Blocked by snow'],
  ['Amber road', 'Crews are clearing it right now'],
  ['Green road', 'Cleared during the plan'],
  ['Blue square with +', 'Hospital'],
  ['Yellow square with a box', 'Supply centre'],
  ['Salmon dot', 'Settlement cut off from a hospital or supply centre'],
  ['Light dot', 'Settlement that can reach both'],
] as const

const terms = [
  [
    'Isolated',
    'A settlement that cannot reach a hospital, a supply centre, or both over open roads.',
  ],
  [
    'People affected',
    'Everyone living in an isolated settlement, including towns and small hamlets.',
  ],
  [
    'Crew-hours',
    'One crew working for one hour. Using fewer crew-hours for the same result means the plan is more efficient.',
  ],
  [
    'Deferred road',
    'A blocked road the plan chose not to clear: either it is not needed to restore access, or the shift ends first.',
  ],
  [
    'Full access',
    'Every settlement can reach both a hospital and a supply centre. A plan can reach this without clearing every road.',
  ],
] as const

const modes = [
  ['Demo mode', 'Everything runs in your browser with a simple built-in planner. Nothing is sent anywhere.'],
  ['Local backend', 'The real Python optimizer runs on your computer during development.'],
  ['API mode', 'The plan is calculated by the deployed cloud backend.'],
] as const

export function Docs({ back }: { back: () => void }) {
  return (
    <article className="docs">
      <div className="intro">
        <div className="title">
          <h1>Docs</h1>
          <p className="lede">
            <small>What Snow Triage is, why it exists and how to use it</small>
          </p>
        </div>
      </div>

      <section className="panel docs-hero">
        <BookOpen aria-hidden="true" />
        <p>
          <strong>Which snowed-in road should we clear first?</strong> When snow closes many roads and
          there are only a few crews, the order of the work decides how quickly villages get back to a
          hospital and to food and supplies. Snow Triage suggests that order, shows its reasoning and
          compares it with the usual approach. It helps people decide. It does not make the decision.
        </p>
      </section>

      <div className="docs-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>
              <Target />
              What it aims to do
            </h2>
          </div>
          <div className="docs-body">
            <ul>
              <li>
                <b>Reconnect the most people, fastest.</b> Every possible next road is scored by how
                many people would regain a route to a hospital <em>and</em> a supply centre for each
                crew-hour spent.
              </li>
              <li>
                <b>Spot the roads that only pay off together.</b> Some roads help nobody until a second
                one is also open. The planner looks ahead for these.
              </li>
              <li>
                <b>Be explainable.</b> Every step says why it was chosen, such as &ldquo;reconnects
                4,500 people&rdquo;.
              </li>
              <li>
                <b>Be honest.</b> Estimated numbers are labelled as simulated, and every plan is meant
                for a person to review.
              </li>
              <li>
                <b>Not navigation.</b> It does not give driving directions. It ranks which roads to
                reopen.
              </li>
            </ul>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>
              <Lightbulb />
              Inspiration
            </h2>
          </div>
          <div className="docs-body">
            <p>
              Every winter, snowstorms bury the high roads of Himachal Pradesh. In late February 2025,
              the Manali and Lahaul-Spiti area received about 135 mm of water-equivalent snow in 72
              hours, and hundreds of roads closed across the state. Crews and machines are limited, and
              each road takes hours to open.
            </p>
            <p>
              The obvious rule, &ldquo;clear the biggest road first&rdquo;, often wastes those hours.
              A highway section does nothing if the next section stays blocked, while a short link road
              can reconnect a whole valley. We wanted a tool that shows the difference clearly.
            </p>
            <p>
              Snow Triage was built for the Winter Hacks x Amazon 2026 hackathon.
            </p>
          </div>
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <h2>
            <MousePointerClick />
            How to use it
          </h2>
        </div>
        <ol className="docs-steps">
          {steps.map(([title, text]) => (
            <li key={title}>
              <div>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="docs-cta">
          <button className="plain" onClick={back}>
            Go to the dashboard <ArrowRight />
          </button>
        </div>
      </section>

      <div className="docs-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>
              <Compass />
              Reading the map
            </h2>
          </div>
          <dl className="docs-list">
            {legend.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <p className="docs-note">
            Roads are drawn as simple connections between places, not exact driving routes.
          </p>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>
              <Flag />
              Words used in the app
            </h2>
          </div>
          <dl className="docs-list">
            {terms.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>

      <div className="docs-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>
              <Target />
              Modes
            </h2>
          </div>
          <dl className="docs-list">
            {modes.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <p className="docs-note">
            The current mode is shown at the bottom of the sidebar. Click it to see which planning
            engine produced the plan.
          </p>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>
              <ShieldAlert />
              What is real and what is simulated
            </h2>
          </div>
          <div className="docs-body">
            <ul>
              <li>
                <b>Real:</b> snowfall totals (ERA5-Land reanalysis), road corridor names and approximate
                geography.
              </li>
              <li>
                <b>Simulated assumptions:</b> village populations, which roads close, how long each takes
                to clear, and the number of crews.
              </li>
              <li>
                <b>Synthetic:</b> the statewide stress-test network is entirely generated, apart from the
                district names.
              </li>
            </ul>
            <p>
              Results show that the method works. They are not a claim about real-world savings. Always
              have a person who runs snow clearance review a plan before acting on it.
            </p>
          </div>
        </section>
      </div>
    </article>
  )
}
