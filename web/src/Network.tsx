import { useRef, useState, useEffect, useLayoutEffect, useMemo } from 'react'
import {
  Box,
  Layers,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  Scan,
  Map as MapIcon,
  X,
  Check,
  List,
  Mountain,
  Route as RouteIcon,
} from 'lucide-react'
import type { Map as MapGL, StyleSpecification } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import roadGeometry from './roadGeometry.json'
import {
  LARGE,
  filterRoads,
  fmt,
  roadName,
  regionName,
  type Bounds,
  type Point,
  type RoadFilter,
  type Scenario,
  type Road,
  type Result,
} from './model'
import {
  GLYPHS,
  HIT_LAYERS,
  addNetworkLayers,
  attentionData,
  expandCluster,
  focusData,
  setData,
  setVisible,
  villageData,
} from './mapLayers'

// Amazon Location v2 styles can draw shaded relief and contour lines. Terrain mode asks for both
// unless the configured URL already chooses; road mode uses the style as configured.
function detailed(url?: string) {
  if (!url || !/^https:\/\/maps\.geo\.[\w-]+\.amazonaws\.com\/v2\/styles\//.test(url)) return url
  const u = new URL(url)
  if (!u.searchParams.has('terrain')) u.searchParams.set('terrain', 'Hillshade')
  if (!u.searchParams.has('contour-density')) u.searchParams.set('contour-density', 'Medium')
  return u.href
}
// Amazon Standard layers revealed EARLIER zoom levels sooner in Road map mode.
const DETAIL =
  /^(road_(?!label_service|service|path|oneway)|rail_road|water_waterway|water_label|landuse_(?!public-complex$)|shield_|place_label|poi_|airport_label|nationalpark_label)/
const EARLIER = 4
const mapKey = import.meta.env.VITE_MAP_API_KEY?.trim()
const styleSetting: string | undefined = import.meta.env.VITE_MAP_STYLE_URL
const configuredStyle =
  !mapKey && /^https:\/\/maps\.geo\.[\w-]+\.amazonaws\.com\//.test(styleSetting ?? '')
    ? undefined
    : styleSetting

const west = 75.9375,
  east = 78.3984375,
  north = 33.13755119234615,
  south = 31.653381399663985
type Coordinate = [number, number]
const corners: [Coordinate, Coordinate, Coordinate, Coordinate] = [
  [west, north],
  [east, north],
  [east, south],
  [west, south],
]
const xy = ({ lon, lat }: Point) => [lon, (-180 / Math.PI) * Math.asinh(Math.tan((lat * Math.PI) / 180))]
type Base = 'osm' | 'topo' | 'satellite' | 'relief'
const bases: [Base, string][] = [
  ['osm', 'Road map'],
  ['topo', 'Terrain'],
  ['satellite', 'Satellite'],
]
// The two main map modes. Road map: streets, highways and places, like a navigation map.
// Terrain: relief, contours and peaks for reading the geography of passes and valleys.
type Mode = 'roads' | 'terrain'
const modes: [Mode, string][] = [
  ['roads', 'Road map'],
  ['terrain', 'Terrain'],
]
const tileSources = {
  osm: {
    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    maxzoom: 19,
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
  },
  topo: {
    tiles: ['a', 'b', 'c'].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`),
    maxzoom: 17,
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors, SRTM · © <a href="https://opentopomap.org" target="_blank" rel="noreferrer">OpenTopoMap</a> (CC-BY-SA)',
  },
  satellite: {
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    maxzoom: 17,
    attribution: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
  },
} as const
// Basemap for the default (no custom style) case: raster tiles over the whole globe, or the
// bundled relief image (offline fallback). All get the Himachal Pradesh outline
// (geoBoundaries ADM1, simplified).
function basemap(base: Base): StyleSpecification {
  return {
    version: 8,
    glyphs: GLYPHS,
    sources: {
      base:
        base === 'relief'
          ? { type: 'image', url: '/relief.webp', coordinates: corners }
          : { type: 'raster', tileSize: 256, ...tileSources[base], tiles: [...tileSources[base].tiles] },
      himachal: { type: 'geojson', data: new URL('/himachal.json', location.href).href },
    },
    layers: [
      { id: 'base', type: 'raster', source: 'base', paint: { 'raster-fade-duration': 0 } },
      {
        id: 'himachal-fill',
        type: 'fill',
        source: 'himachal',
        paint: { 'fill-color': '#2f6f62', 'fill-opacity': base === 'satellite' ? 0 : 0.07 },
      },
      {
        id: 'himachal-line',
        type: 'line',
        source: 'himachal',
        paint: {
          'line-color': base === 'satellite' ? '#ffffff' : '#1b1a14',
          'line-width': 2,
          'line-dasharray': [4, 2],
        },
      },
    ],
  }
}
function extent(s: Scenario) {
  const nodes = Object.values(s.nodes)
  const x = nodes.map((n) => n.lon),
    y = nodes.map((n) => n.lat)
  return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)] as [
    number,
    number,
    number,
    number,
  ]
}
const labels: Record<string, [number, number]> = {
  N_MANALI: [-15, 5],
  N_NAGGAR: [-9, 5],
  N_KOTHI: [14, 12],
  N_SOLANG: [-9, 4],
  N_SISSU: [12, -2],
  N_MARHI: [10, 5],
  N_KOKSAR: [12, -8],
  N_ROHTANG: [12, 22],
  N_KEYLONG: [-13, -18],
  N_KARDANG: [10, 19],
  N_DARCHA: [10, 4],
  N_JISPA: [14, 7],
  N_TANDI: [-13, -10],
  N_MOORING: [-12, 15],
  N_GONDHLA: [-10, 20],
  N_UDAIPUR: [10, 4],
  N_THIROT: [-11, 13],
  N_BATAL: [-4, 20],
  N_LOSAR: [-12, -7],
}
const priority = [
  'N_MANALI',
  'N_KEYLONG',
  'N_UDAIPUR',
  'N_LOSAR',
  'N_DARCHA',
  'N_SISSU',
  'N_BATAL',
  'N_NAGGAR',
  'N_ROHTANG',
  'N_KOKSAR',
  'N_SOLANG',
  'N_THIROT',
  'N_JISPA',
  'N_GONDHLA',
  'N_TANDI',
  'N_MARHI',
  'N_KOTHI',
]
// Schematic bends for the small demo network. Always preserve graph endpoints.
// Real road shapes for the demo roads, from OpenStreetMap via scripts/road_geometry.py. Used only
// when a road's end places match, so other scenarios that reuse an ID keep the schematic curve.
const realRoads = roadGeometry.roads as Record<string, { u: string; v: string; coordinates: number[][] }>
function realRoute(e: Road, project: (p: Point) => number[], a: number[], b: number[]) {
  // A scenario's own road shape (e.g. statewide networks built from OSM) wins over the demo file.
  const g = realRoads[e.id]
  const pts = e.path?.length
    ? e.path
    : g && ((g.u === e.u && g.v === e.v) || (g.u === e.v && g.v === e.u))
      ? g.u === e.u
        ? g.coordinates
        : [...g.coordinates].reverse()
      : undefined
  if (!pts) return
  // Start and end at the place markers: some sit off the mapped road (e.g. a portal or village).
  let d = 'M' + a
  for (const [lon, lat] of pts) d += ' L' + project({ lon, lat })
  return d + ' L' + b
}
function route(a: number[], b: number[], id: string, illustrated: boolean) {
  const [x, y] = a,
    dx = b[0] - x,
    dy = b[1] - y
  if (!illustrated) return 'M' + a + ' L' + b
  const knots = (
    {
      R17: [-0.036, -0.065, -0.025, -0.04, 0.02, 0.046, 0.022, 0.065, 0.06, 0.038, 0.06],
      R21: [-0.04, 0.02, -0.06, 0.01],
      R5: [-0.09, -0.16, -0.1, -0.14, -0.09],
      R11: [-0.24, -0.22, -0.12],
      R12: [-0.06, 0.02, -0.07, -0.03, -0.1],
      R2: [-0.11, 0.02, -0.08, 0.04],
      R18: [-0.02, 0.13, 0.04, 0.09],
      R6: [0.02, -0.06, 0.02, -0.04],
      R14: [-0.12, -0.02, -0.07],
      R20: [0.13, 0.09, 0.17, 0.08],
    } as Record<string, number[]>
  )[id] ?? [0.08, -0.06]
  const pts = knots.map((v, i) => {
    const f = (i + 1) / (knots.length + 1)
    return [x + dx * f - v * dy, y + dy * f + v * dx]
  })
  let d = 'M' + a
  pts.forEach(([u, v], i) => {
    const [p, q] = pts[i + 1] ?? b
    d += ' Q' + u + ' ' + v + ' ' + (u + p) / 2 + ' ' + (v + q) / 2
  })
  return d + ' L' + b
}
type Props = {
  s: Scenario
  closed: Set<string>
  working: Set<string>
  reopened: Set<string>
  served: Set<string>
  onToggle: (id: string) => void
  selected: string
  select: (id: string) => void
  schedule?: Result
  preview: boolean
  // Zoom request from outside the map (e.g. a region row); `n` re-triggers the same bounds.
  area?: { bounds: Bounds; n: number }
  // Full-viewport map mode (/map): omit the panel header and keep room for a floating sidebar.
  embedded?: boolean
  sidebarOpen?: boolean
}
export function Network({
  s,
  closed,
  working,
  reopened,
  served,
  onToggle,
  selected,
  select,
  preview,
  schedule,
  area,
  embedded = false,
  sidebarOpen = false,
}: Props) {
  const job = schedule?.steps.find((t) => t.road_id === selected)
  const element = useRef<HTMLDivElement>(null)
  const gl = useRef<MapGL | null>(null)
  const [style, setStyle] = useState<string | undefined>(configuredStyle)
  const [base, setBase] = useState<Base>('osm')
  // Amazon styles switch by URL; the built-in basemap switches tile sets.
  const [mode, setMode] = useState<Mode>('roads')
  const styleUrl = style && (mode === 'terrain' ? detailed(style) : style)
  const currentMode: Mode | undefined = style
    ? mode
    : base === 'osm'
      ? 'roads'
      : base === 'topo'
        ? 'terrain'
        : undefined
  function chooseMode(next: Mode) {
    setMode(next)
    if (!style) setBase(next === 'roads' ? 'osm' : 'topo')
  }
  const tiles = base !== 'relief'
  const [expanded, expand] = useState(false)
  const [layers, setLayers] = useState({
    Labels: true,
    Facilities: true,
    Settlements: true,
  })
  const [menu, setMenu] = useState(''),
    [query, search] = useState('')
  const [roadFilter, filter] = useState<RoadFilter>({ status: 'all', region: '' })
  // Large networks draw with MapLibre layers; the SVG overlay remains for small ones and for
  // browsers without WebGL 2.
  const large = s.edges.length > LARGE
  const [ready, setReady] = useState(false)
  const byId = useMemo(() => new Map(s.edges.map((e) => [e.id, e])), [s])
  const bridge = useRef({ served, act: { road: (_: Road) => {}, place: (_: string) => {}, clear: () => {} } })
  bridge.current.served = served
  const [hover, setHover] = useState(''),
    [place, pick] = useState('')
  const [size, resize] = useState([0, 0]),
    [, draw] = useState(0)
  const [fallback, setFallback] = useState(false),
    [zoom, setZoom] = useState(1)
  const [offset, setOffset] = useState([0, 0])
  const drag = useRef<number[]>([])
  const [width, height] = size,
    small = width < 560
  const bounds = extent(s)
  const [l, b, r, t] = bounds
  const demo = s.scenario_id === 'himachal_dec18'
  const pad = small ? 29 : 42
  function fit() {
    setOffset([0, 0])
    setZoom(1)
    gl.current?.fitBounds(bounds, { padding: pad, duration: 0, maxZoom: 14 })
  }
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      resize([entry.contentRect.width, entry.contentRect.height]),
    )
    observer.observe(element.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    let live = true
    async function init() {
      if (!document.createElement('canvas').getContext('webgl2')) {
        setFallback(true)
        return
      }
      const { Map } = await import('maplibre-gl')
      if (!live) return
      const m = new Map({
        container: element.current!,
        transformRequest: (url) => {
          // Never forward the public Location key to unrelated style resources.
          if (
            style &&
            mapKey &&
            /^https:\/\/maps\.geo\.[\w-]+\.amazonaws\.com\//.test(url) &&
            new URL(url).origin === new URL(style, location.href).origin
          ) {
            const target = new URL(url)
            target.searchParams.set('key', mapKey)
            return { url: target.href }
          }
          return { url }
        },
        style: styleUrl || basemap(base),
        minZoom: style || !tiles ? undefined : 3,
        bounds,
        fitBoundsOptions: { padding: element.current!.clientWidth < 560 ? 29 : 42, maxZoom: 14 },
        dragRotate: false,
        touchPitch: false,
        pitchWithRotate: false,
        attributionControl: style || tiles ? { compact: true } : false,
        renderWorldCopies: false,
      })
      gl.current = m
      let loaded = false
      m.on('load', () => (loaded = true))
      m.on('error', () => {
        if (!live || loaded) return
        // Basemap failed to load (offline?): fall back to the bundled relief image.
        if (style) setStyle(undefined)
        else if (tiles) setBase('relief')
      })
      if (style)
        m.on('load', () => {
          // Road map detail: the Amazon tiles at state scale already carry villages, rivers,
          // rail and smaller roads, but the style hides them until zoom 10-12. Show them earlier.
          if (mode === 'roads')
            for (const l of m.getStyle().layers ?? []) {
              if (!DETAIL.test(l.id) || !('source' in l)) continue
              const min = l.minzoom ?? 0
              if (min > 6) m.setLayerZoomRange(l.id, Math.max(6, min - EARLIER), l.maxzoom ?? 24)
            }
          // Draw the state outline under the style's labels, as the built-in basemaps do.
          const below = m.getStyle().layers?.find((l) => l.type === 'symbol')?.id
          m.addSource('himachal', {
            type: 'geojson',
            data: new URL('/himachal.json', location.href).href,
          })
          m.addLayer(
            {
              id: 'himachal-fill',
              type: 'fill',
              source: 'himachal',
              paint: { 'fill-color': '#2f6f62', 'fill-opacity': 0.05 },
            },
            below,
          )
          m.addLayer(
            {
              id: 'himachal-line',
              type: 'line',
              source: 'himachal',
              paint: { 'line-color': '#1b1a14', 'line-width': 2, 'line-dasharray': [4, 2] },
            },
            below,
          )
        })
      m.touchZoomRotate.disableRotation()
      m.keyboard.disableRotation()
      if (large) {
        m.on('load', () => {
          addNetworkLayers(m, s, bridge.current.served, !style)
          setReady(true)
        })
        m.on('click', (e) => {
          const [f] = m.queryRenderedFeatures(e.point, {
            layers: HIT_LAYERS.filter((id) => m.getLayer(id)),
          })
          if (!f) return bridge.current.act.clear()
          if (f.layer.id === 'villages-cluster') return void expandCluster(m, f)
          if (f.layer.id === 'roads-hit') {
            const road = byId.get(String(f.properties.id))
            if (road) bridge.current.act.road(road)
          } else bridge.current.act.place(String(f.properties.node))
        })
        m.on('mousemove', (e) => {
          const [f] = m.queryRenderedFeatures(e.point, {
            layers: HIT_LAYERS.filter((id) => m.getLayer(id)),
          })
          m.getCanvas().style.cursor = f ? 'pointer' : ''
          setHover(f?.layer.id === 'roads-hit' ? String(f.properties.id) : '')
        })
        m.on('mouseout', () => setHover(''))
      } else m.on('move', () => draw((n) => n + 1))
      m.on('load', () => draw((n) => n + 1))
      if (!embedded) m.scrollZoom.disable()
      draw((n) => n + 1)
    }
    init().catch(() => {
      if (live) {
        setStyle(undefined)
        setBase('relief')
        setFallback(true)
      }
    })
    return () => {
      live = false
      setReady(false)
      gl.current?.remove()
      gl.current = null
    }
  }, [s.scenario_id, styleUrl, base])
  // Push road, settlement and selection state into the GPU layers.
  const attention = useRef<{ s: Scenario; closed: Set<string>; working: Set<string>; reopened: Set<string> } | null>(null)
  useEffect(() => {
    const m = gl.current
    if (!large || !ready || !m) {
      attention.current = null
      return
    }
    const prev = attention.current
    if (prev && prev.s === s && prev.closed === closed && prev.working === working && prev.reopened === reopened) return
    attention.current = { s, closed, working, reopened }
    setData(m, 'attention', attentionData(s, byId, closed, working, reopened))
  }, [ready, s, byId, closed, working, reopened])
  const isolatedKey = useRef<{ s: Scenario; served: Set<string> } | null>(null)
  useEffect(() => {
    const m = gl.current
    if (!large || !ready || !m) {
      isolatedKey.current = null
      return
    }
    const prev = isolatedKey.current
    if (prev && prev.s === s && prev.served === served) return
    isolatedKey.current = { s, served }
    setData(m, 'villages', villageData(s, served))
  }, [ready, s, served])
  useEffect(() => {
    const m = gl.current
    if (large && ready && m) setData(m, 'focus', focusData(s, byId.get(selected || hover)))
  }, [ready, selected, hover])
  useEffect(() => {
    const m = gl.current
    if (!large || !ready || !m) return
    setVisible(m, ['villages-cluster', 'villages-point', 'villages-count'], layers.Settlements)
    setVisible(m, ['villages-label'], layers.Settlements && layers.Labels)
    setVisible(m, ['district-label'], layers.Labels)
    setVisible(m, ['facility-hub', 'facility'], layers.Facilities)
  }, [ready, layers])
  useEffect(() => {
    if (area) gl.current?.fitBounds(area.bounds, { padding: pad, duration: 400, maxZoom: 12 })
  }, [area?.n])
  useLayoutEffect(() => {
    if (width && height) {
      gl.current?.resize()
      fit()
    }
  }, [width, height, s.scenario_id])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenu('')
        expand(false)
        select('')
        pick('')
      }
    }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [select])
  useEffect(() => {
    if (expanded) {
      document.body.style.overflow = 'hidden'
      return () => {
        document.body.style.overflow = ''
      }
    }
  }, [expanded])
  const [minX, minY] = xy({ lon: l, lat: t }),
    [maxX, maxY] = xy({ lon: r, lat: b })
  const ratio =
    Math.min((width - 2 * pad) / (maxX - minX || 0.001), (height - pad * 2) / (maxY - minY || 0.001)) *
    zoom
  function project(n: Point) {
    if (gl.current) {
      const p = gl.current.project([n.lon, n.lat])
      return [p.x, p.y]
    }
    const [x, y] = xy(n)
    return [
      width / 2 + offset[0] + (x - (minX + maxX) / 2) * ratio,
      height / 2 + offset[1] + (y - (minY + maxY) / 2) * ratio,
    ]
  }
  const [x1, y1] = project({ lon: west, lat: north }),
    [x2, y2] = project({ lon: east, lat: south })
  // With GPU layers active nothing below is drawn, so skip projecting thousands of nodes.
  const svg = !large || fallback
  const positions: Record<string, number[]> = svg
    ? Object.fromEntries(Object.entries(s.nodes).map(([id, p]) => [id, project(p)]))
    : {}
  const services = new Map<string, string[]>()
  for (const p of [...s.hospitals, ...s.supply])
    services.set(p.node, [...(services.get(p.node) ?? []), p.name])
  const nodes = Object.entries(positions).sort(
    ([a], [b]) => (priority.indexOf(a) + 1 || 99) - (priority.indexOf(b) + 1 || 99),
  )
  const occupied: number[][] = [[width - (small ? 46 : 58), 0, width, small ? 110 : 161]]
  if (layers.Facilities && svg)
    for (const id of services.keys()) {
      const [x, y] = positions[id]
      occupied.push([x - 12, y - 12, x + 38, y + 12])
    }
  if (layers.Settlements) for (const [, [x, y]] of nodes) occupied.push([x - 4, y - 4, x + 4, y + 4])
  const villages = new Map(s.villages.map((v) => [v.node, v]))
  const names = (large ? [] : nodes).map(([id, [x, y]]) => {
    const name = (s.nodes[id].name || villages.get(id)?.name || '').replace(' (Spiti)', '')
    if (!name || x < 0 || y < 0 || x > width || y > height) return
    const [dx, dy] = labels[id] ?? [9, 3],
      w = name.length * 7 + 4
    const left = x + dx - (dx < 0 ? w : 0),
      top = y + dy - 12
    if (
      left < 0 ||
      top < 0 ||
      left + w > width ||
      top + 20 > height ||
      occupied.some(([a, b, c, d]) => left < c && left + w > a && top < d && top + 16 > b)
    )
      return
    occupied.push([left, top, left + w, top + 19])
    return (
      <text
        key={id}
        x={x + dx}
        y={y + dy}
        textAnchor={dx < 0 ? 'end' : 'start'}
        className={services.has(id) ? 'major' : ''}
      >
        {name}
      </text>
    )
  })
  function roadClick(e: Road) {
    setMenu('')
    pick('')
    select(e.id === selected ? '' : e.id)
  }
  bridge.current.act = {
    road: roadClick,
    place: (id) => {
      pick(id)
      select('')
      setMenu('')
    },
    clear: () => {
      pick('')
      select('')
      setMenu('')
    },
  }
  const matches = filterRoads(s, closed, { ...roadFilter, query })
  const road = byId.get(selected)
  useEffect(() => {
    if (!road) return
    pick('')
    setMenu('')
    setHover('')
    const pts = [s.nodes[road.u], s.nodes[road.v]]
    const [a, b] = pts.map(project)
    const outside = [a, b].some(([x, y]) => x < 20 || x > width - 20 || y < 20 || y > height - 20)
    // On a statewide map a single road is a few pixels long, so zoom to it rather than refit.
    if (large && gl.current && (outside || gl.current.getZoom() < 9))
      gl.current.fitBounds(
        [
          [Math.min(pts[0].lon, pts[1].lon), Math.min(pts[0].lat, pts[1].lat)],
          [Math.max(pts[0].lon, pts[1].lon), Math.max(pts[0].lat, pts[1].lat)],
        ],
        { padding: 80, maxZoom: 11, duration: 400 },
      )
    else if (outside) fit()
  }, [selected])
  function magnify(f: number) {
    if (gl.current) gl.current.zoomTo(gl.current.getZoom() + f, { duration: 220 })
    else setZoom((z) => Math.max(0.65, Math.min(10, z * 2 ** f)))
  }
  function menuClick(name: string) {
    setMenu(menu === name ? '' : name)
    select('')
    pick('')
    search('')
  }
  const point = place && s.nodes[place],
    village = villages.get(place)
  return (
    <section
      className={
        'panel map-panel ' +
        (expanded ? 'expanded ' : '') +
        (embedded ? 'embedded ' : '') +
        (sidebarOpen ? 'with-sidebar' : '')
      }
      aria-label="Road network"
    >
      {!embedded && (
        <div className="panel-head">
          <h2>
            <MapIcon />
            Road network
          </h2>
          <div className="row map-actions">
            <button
              className="small"
              aria-label="Roads"
              onClick={() => menuClick('roads')}
              aria-expanded={menu === 'roads'}
            >
              <List /> <span>Roads</span>
            </button>
            <button
              className="small"
              aria-label="Layers"
              onClick={() => menuClick('layers')}
              aria-expanded={menu === 'layers'}
            >
              <Layers /> <span>Layers</span>
            </button>
            <button
              className="square"
              onClick={() => expand(!expanded)}
              title={expanded ? 'Exit full screen' : 'Full screen'}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </button>
          </div>
        </div>
      )}
      <div
        className="viewport"
        onPointerDown={(e) => {
          if (fallback) drag.current = [e.clientX - offset[0], e.clientY - offset[1]]
        }}
        onPointerMove={(e) => {
          if (fallback && drag.current.length && e.buttons)
            setOffset([e.clientX - drag.current[0], e.clientY - drag.current[1]])
        }}
        onPointerUp={() => (drag.current = [])}
        onClick={(e) => {
          // GPU mode handles its own clicks (see the map 'click' handler).
          if (svg && ((e.target as HTMLElement).tagName === 'CANVAS' || e.target === element.current)) {
            pick('')
            select('')
            setMenu('')
          }
        }}
      >
        <div className="map-gl" ref={element} />
        {width > 0 && svg && (
          <svg className="network" width={width} height={height}>
            {fallback && (
              <image href="/relief.webp" x={x1} y={y1} width={x2 - x1} height={y2 - y1} />
            )}
            {demo &&
              !style &&
              !tiles &&
              !small &&
              layers.Labels &&
              [
                ['L A H A U L', 76.73, 32.41],
                ['S P I T I', 77.57, 32.55],
                ['K U L L U', 76.92, 32.22],
              ].map(([name, lon, lat]) => {
                const [x, y] = project({ lon: +lon, lat: +lat })
                return (
                  <text className="region" key={name} x={x} y={y} textAnchor="middle">
                    {name}
                  </text>
                )
              })}
            {s.edges.map((e) => {
              const d =
                realRoute(e, project, positions[e.u], positions[e.v]) ??
                route(positions[e.u], positions[e.v], e.id, demo)
              const color = working.has(e.id)
                ? '#e69212'
                : closed.has(e.id)
                  ? '#e94436'
                  : reopened.has(e.id)
                    ? '#1b8e57'
                    : '#226d69'
              const active = selected === e.id || hover === e.id
              return (
                <g key={e.id} fill="none" strokeLinejoin="round" strokeLinecap="round">
                  <path d={d} stroke={active ? '#161612' : '#fff9ec'} strokeWidth={active ? 10 : 7} />
                  <path d={d} stroke={color} strokeWidth={active ? 6 : 4.5} />
                  {closed.has(e.id) && !working.has(e.id) && (
                    <path d={d} stroke="#fff6dc" strokeDasharray="3 8" strokeWidth="1.6" />
                  )}
                  <path
                    className="hit"
                    d={d}
                    strokeWidth="16"
                    stroke="transparent"
                    onPointerEnter={() => setHover(e.id)}
                    onPointerLeave={() => setHover('')}
                    onClick={() => roadClick(e)}
                  />
                </g>
              )
            })}
            {layers.Settlements &&
              nodes.map(([id, [x, y]]) => (
                <circle
                  key={id}
                  className="hit"
                  cx={x}
                  cy={y}
                  r={villages.has(id) ? 5 : 3}
                  fill={served.has(id) || !villages.has(id) ? '#fffdf4' : '#ffb5a4'}
                  stroke="#191913"
                  strokeWidth="2"
                  onClick={() => {
                    pick(id)
                    select('')
                    setMenu('')
                  }}
                />
              ))}
            {layers.Facilities &&
              [...services.keys()].map((id) => {
                const [x, y] = positions[id]
                return (
                  <g
                    key={id}
                    className="hit"
                    transform={`translate(${x} ${y})`}
                    onClick={() => {
                      pick(id)
                      select('')
                      setMenu('')
                    }}
                  >
                    {s.hospitals.some((h) => h.node === id) && (
                      <g>
                        <rect
                          x="-11"
                          y="-11"
                          rx="3"
                          width="22"
                          height="22"
                          fill="#487eca"
                          stroke="#171715"
                          strokeWidth="2"
                        />
                        <path d="M-7 0H7M0-7V7" stroke="white" strokeWidth="4" />
                      </g>
                    )}
                    {s.supply.some((p) => p.node === id) && (
                      <g transform={s.hospitals.some((h) => h.node === id) ? 'translate(25 0)' : ''}>
                        <rect
                          x="-11"
                          y="-11"
                          width="22"
                          height="22"
                          rx="3"
                          stroke="#181816"
                          strokeWidth="2"
                          fill="#ffda64"
                        />
                        <Box x="-8" y="-8" size={16} strokeWidth={2.5} />
                      </g>
                    )}
                  </g>
                )
              })}
            {layers.Labels && <g className="place-names">{names}</g>}
          </svg>
        )}
        <div className="zoom">
          <button title="Zoom in" onClick={() => magnify(1)}>
            <Plus />
          </button>
          <button title="Zoom out" onClick={() => magnify(-1)}>
            <Minus />
          </button>
          <button title="Fit network" onClick={fit}>
            <Scan />
          </button>
        </div>
        {!fallback && (
          <div className="map-mode" role="group" aria-label="Map type">
            {modes.map(([k, label]) => (
              <button
                key={k}
                aria-pressed={currentMode === k}
                title={label}
                onClick={() => chooseMode(k)}
              >
                {k === 'roads' ? <RouteIcon /> : <Mountain />}
                <span>{label}</span>
              </button>
            ))}
          </div>
        )}
        <div className="north">
          N
          <svg viewBox="0 0 22 24">
            <path d="M11 1 2 22l9-6 9 6Z" stroke="currentColor" strokeWidth="2" fill="#fff" />
            <path d="M11 1v15l9 6Z" />
          </svg>
        </div>
        {embedded && (
          <div className="row map-floating-tools">
            <button
              className="small"
              aria-label="Roads"
              onClick={() => menuClick('roads')}
              aria-expanded={menu === 'roads'}
            >
              <List /> <span>Roads</span>
            </button>
            <button
              className="small"
              aria-label="Layers"
              onClick={() => menuClick('layers')}
              aria-expanded={menu === 'layers'}
            >
              <Layers /> <span>Layers</span>
            </button>
          </div>
        )}
        {((!style && !tiles) || fallback) && (
          <a
            className="attribution"
            href="https://registry.opendata.aws/terrain-tiles/"
            target="_blank"
            rel="noreferrer"
          >
            Terrain · Mapzen / USGS
          </a>
        )}
        {menu && (
          <div className="map-menu panel">
            <div className="row between">
              <b>{menu === 'roads' ? 'Roads' : 'Map layers'}</b>
              <button className="plain" title="Close menu" onClick={() => setMenu('')}>
                <X />
              </button>
            </div>
            {menu === 'layers' ? (
              <>
                {!style && tiles && (
                  <>
                    <small>Basemap</small>
                    {bases.map(([k, label]) => (
                      <label key={k}>
                        <input type="radio" name="basemap" checked={base === k} onChange={() => (k === 'satellite' ? setBase(k) : chooseMode(k === 'osm' ? 'roads' : 'terrain'))} />
                        {label}
                      </label>
                    ))}
                    <small>Overlays</small>
                  </>
                )}
                {Object.entries(layers).map(([k, v]) => (
                  <label key={k}>
                    <input
                      type="checkbox"
                      checked={v}
                      onChange={() => setLayers({ ...layers, [k]: !v })}
                    />
                    {k}
                  </label>
                ))}
              </>
            ) : (
              <>
                <input
                  placeholder="Find road or ID"
                  aria-label="Search roads"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                <div className="road-filters">
                  <div className="chips" role="group" aria-label="Road status">
                    {(['all', 'blocked', 'open'] as const).map((k) => (
                      <button
                        key={k}
                        className="small"
                        aria-pressed={roadFilter.status === k}
                        onClick={() => filter({ ...roadFilter, status: k })}
                      >
                        {k === 'all' ? 'All' : k === 'blocked' ? 'Blocked' : 'Open'}
                      </button>
                    ))}
                  </div>
                  {!!s.regions?.length && (
                    <select
                      aria-label="Region"
                      value={roadFilter.region}
                      onChange={(e) => filter({ ...roadFilter, region: e.target.value })}
                    >
                      <option value="">All regions</option>
                      {s.regions.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                {!matches.total && <p>No matching roads.</p>}
                {matches.items.map((e) => (
                  <button className="road-option" key={e.id} onClick={() => roadClick(e)}>
                    <i className={closed.has(e.id) ? 'blocked' : ''} />
                    <span>
                      {e.id} · {roadName(e)}
                      {e.region && <small> · {regionName(s, e.region)}</small>}
                    </span>
                  </button>
                ))}
                {matches.total > matches.items.length && (
                  <p className="more">
                    Showing {matches.items.length} of {fmt(matches.total)}. Search or filter to narrow
                    the list.
                  </p>
                )}
              </>
            )}
          </div>
        )}
        {hover && byId.has(hover) && !road && !point && !menu && (
          <div className="hover-label">
            {hover} · {roadName(byId.get(hover)!)}
          </div>
        )}
        {(road || point) && (
          <div className="map-info panel">
            <button
              className="plain"
              title="Close details"
              onClick={() => {
                select('')
                pick('')
              }}
            >
              <X />
            </button>
            {road ? (
              <>
                <small>
                  {road.id} /{' '}
                  {working.has(road.id)
                    ? 'Clearing'
                    : closed.has(road.id)
                      ? 'Blocked'
                      : reopened.has(road.id)
                        ? 'Reopened'
                        : 'Open'}
                </small>
                <h3>{roadName(road)}</h3>
                <p>
                  {fmt(+(road.length_m / 1000).toFixed(1))} km ·{' '}
                  {job ? job.start_hour + '–' + job.end_hour : (road.clearance_hours ?? 2)} h ·{' '}
                  {job?.crews_used ?? road.crews_required ?? 1} crew
                  {(job?.crews_used ?? road.crews_required ?? 1) > 1 ? 's' : ''}
                </p>
                {job?.reason && (
                  <p>
                    <b>Priority</b> · {job.reason}
                  </p>
                )}
                {!!job?.villages_reconnected?.length && (
                  <p>
                    <b>Reconnected</b> · {job.villages_reconnected.join(', ')}
                  </p>
                )}
                {schedule?.deferred_road_ids?.includes(road.id) && <p>Deferred for this shift.</p>}
                {road.last_bulletin_reason && <p>{road.last_bulletin_reason}</p>}
                {!preview && (
                  <button
                    className="small yellow"
                    onClick={() => {
                      onToggle(road.id)
                      select('')
                    }}
                  >
                    {closed.has(road.id) ? (
                      <>
                        <Check />
                        Reopen road
                      </>
                    ) : (
                      <>
                        <X />
                        Block road
                      </>
                    )}
                  </button>
                )}
              </>
            ) : (
              point && (
                <>
                  <small>{served.has(place) ? 'Connected' : 'Isolated'}</small>
                  <h3>{point.name || village?.name || place}</h3>
                  {village && <p>{fmt(village.population)} residents</p>}
                  {services.get(place)?.map((n) => (
                    <p key={n}>{n}</p>
                  ))}
                </>
              )
            )}
          </div>
        )}
      </div>
      <div className="legend">
        <span>
          <i className="blocked" />
          Blocked
        </span>
        <span>
          <i />
          Open
        </span>
        {preview && (
          <>
            <span>
              <i className="clearing" />
              Clearing
            </span>
            <span>
              <i className="restored" />
              Restored
            </span>
          </>
        )}
        <span>
          <b />
          Isolated
        </span>
        <span>
          <b className="connected" />
          Connected
        </span>
        {large && !fallback && (
          <span>
            <b className="cluster" />
            Group (red: some isolated)
          </span>
        )}
        <span>
          <Plus />
          Hospital
        </span>
        <span>
          <Box />
          Supply centre
        </span>
        {large && !fallback && !!s.regions?.length && (
          <span>
            <i className="district" />
            District border
          </span>
        )}
      </div>
    </section>
  )
}
