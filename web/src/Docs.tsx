import {
  ArrowRight,
  ClipboardCheck,
  Construction,
  Timer,
  UsersRound,
  Compass,
  Flag,
  Lightbulb,
  MousePointerClick,
  ShieldAlert,
  Settings2,
  Target,
} from 'lucide-react'

// In-app guide: what Snow Triage is for, why it exists and how to run a plan. Plain language on purpose.
const steps = [
  [
    'Pick a scenario',
    'The app opens on the real road network of Kullu, Lahaul and Spiti, Kinnaur and Shimla, closed by the 2 Feb 2024 storm. Use the Storm menu in Scenario controls to replay another real storm, or the scenario button for all 12 districts and the small Manali demo (or add ?demo to the URL). The ? next to the scenario button says what is real and what is simulated.',
  ],
  [
    'Mark which roads are blocked',
    'Click a road on the map and choose Block road or Reopen road, or find one by name or district in Roads. You can also use Close random (optionally in one district) or Clear all to start from open roads.',
  ],
  [
    'Set your crews and shift',
    'Choose how many clearance crews you have and how many hours they can work. Pick By district to keep crews in their own district and set each district\'s crews in the Regions table.',
  ],
  [
    'Run optimization',
    'Press Run optimization. Snow Triage works out two plans: the usual "highway first" approach, and an optimized plan that aims to reconnect the most people for each crew-hour. On a real network the Python optimizer takes about 10 to 30 seconds; the button counts the seconds.',
  ],
  [
    'Review the recovery plan or Storm map',
    'Open Recovery plan to compare strategies step by step, scrub the timeline, check Regions and search in Find a village. Or open Storm map (/map) for a full-screen map with a floating sidebar that plays precomputed Python optimizer plans for any of the 6 storms immediately.',
  ],
  [
    'Analyse and export',
    'Open Analytics (/analytics) to benchmark all 6 historical storms side by side and inspect blocked roads by road class and district. Every stat bar, chart and table states which storm, crew count and planner produced it. Use Export to download the full report as a CSV.',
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
  ['Dashed district border', 'District boundary and name label (toggle in Layers)'],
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
    'District crew pools',
    'With By district, each district keeps its own crews and they never cross into another district. A district with no crews has all its blocked roads deferred.',
  ],
  [
    'Access at shift end',
    'Shown instead of a time when a plan cannot reconnect everyone within the shift: the share of people who can reach both services when the shift ends.',
  ],
  [
    'Full access',
    'Every settlement can reach both a hospital and a supply centre. A plan can reach this without clearing every road.',
  ],
  [
    'Precomputed plan',
    'A Python optimizer plan calculated ahead of time for a historical storm (20 shared crews, 72 h shift) so Storm map and Analytics play immediately without waiting on the API.',
  ],
  [
    'Simulation bar',
    'The summary strip above stat cards, charts and tables showing which network, storm, closures, crew count, shift hours and planner produced those numbers.',
  ],
] as const

const modes = [
  ['Demo mode', 'Everything runs in your browser with a simple built-in planner. Nothing is sent anywhere.'],
  ['Local backend', 'The real Python optimizer runs on your computer during development.'],
  ['API mode', 'The plan is calculated by the deployed cloud backend.'],
] as const

// Same card strip as the Dashboard and Recovery plan, summarising the project at a glance.
const facts = [
  ['The question', 'Which road first?', Construction],
  ['Who it helps', 'Clearance planners', UsersRound],
  ['It measures', 'People per crew\u2011hour', Timer],
  ['It gives you', 'A plan to review', ClipboardCheck],
] as const

export function Docs({ back }: { back: () => void }) {
  return (
    <article className="docs-page">
      <div className="intro">
        <div className="title">
          <h1>Docs</h1>
          <p className="lede">
            <small>What Snow Triage is · Why it exists · How to use it</small>
          </p>
        </div>
      </div>

      <div className="cards">
        {facts.map(([label, value, Icon]) => (
          <div className="stat panel" key={label}>
            <div>
              <small>{label}</small>
              <strong>{value}</strong>
            </div>
            <span className="stat-icon" aria-hidden="true">
              <Icon />
            </span>
          </div>
        ))}
      </div>

      <div className="docs-grid">
        <section className="panel">
          <div className="panel-head">
            <h2>
              <Target />
              What it aims to do
            </h2>
          </div>
          <div className="docs-body">
            <p>
              When snow closes many roads and there are only a few crews, the order of the work decides
              how quickly villages get back to a hospital and to supplies. Snow Triage suggests that
              order, explains it and compares it with the usual approach. People make the decision.
            </p>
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
            Use <b>Roads</b> to search or filter roads, and <b>Layers</b> to switch basemaps (Road map,
            Terrain, Satellite) or toggle Labels, Facilities and Settlements.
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
              <Settings2 />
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
                <b>Real:</b> snowfall totals and storm dates (ERA5-Land reanalysis); on the district and
                statewide networks, the roads, settlements, hospitals and shops (OpenStreetMap), district
                boundaries (geoBoundaries) and road elevations (Mapzen Terrain Tiles).
              </li>
              <li>
                <b>Estimated:</b> village populations on the OSM networks (WorldPop 2020 1 km grid split to
                the nearest settlement, not census counts).
              </li>
              <li>
                <b>Simulated assumptions:</b> which roads a storm closes (from road elevation, with an
                assumed snowline), how long each takes to clear, crews needed per road, the number of
                crews, depots in districts without an OSM supply centre, and all populations in the Manali
                demo.
              </li>
              <li>
                <b>Manali demo (fallback):</b> 22 hand-drawn roads with made-up villages. It is shown only
                when the real network can't load, in offline Demo mode, and as the backend's built-in
                default scenario.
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
