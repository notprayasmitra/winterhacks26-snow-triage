// GPU (MapLibre) layers for large scenarios. The SVG overlay in Network.tsx re-projects every road
// on each map move, which is fine for the 22-road demo but not for a statewide network. Here the
// map draws roads, clustered settlements and facilities itself and React only pushes state changes.
import type { GeoJSONSource, Map as MapGL, MapGeoJSONFeature } from 'maplibre-gl'
import type { Feature, FeatureCollection, Point } from 'geojson'
import { classRank, type Road, type Scenario } from './model'

export const GLYPHS = 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf'
const FONT = ['Noto Sans Regular']
type FC = FeatureCollection
const empty: FC = { type: 'FeatureCollection', features: [] }
export const HIT_LAYERS = ['facility-hub', 'facility', 'villages-point', 'villages-cluster', 'roads-hit']

function line(s: Scenario, e: Road, properties: Record<string, unknown>): Feature {
  const a = s.nodes[e.u],
    b = s.nodes[e.v]
  return {
    type: 'Feature',
    properties: { id: e.id, ...properties },
    geometry: {
      type: 'LineString',
      coordinates: [[a.lon, a.lat], ...(e.path ?? []), [b.lon, b.lat]],
    },
  }
}
export function villageData(s: Scenario, served: Set<string>): FC {
  return {
    type: 'FeatureCollection',
    features: s.villages.map((v) => ({
      type: 'Feature',
      properties: {
        node: v.node,
        name: v.name,
        population: v.population,
        iso: served.has(v.node) ? 0 : 1,
      },
      geometry: { type: 'Point', coordinates: [s.nodes[v.node]?.lon ?? v.lon, s.nodes[v.node]?.lat ?? v.lat] },
    })),
  }
}
export function attentionData(
  s: Scenario,
  byId: Map<string, Road>,
  closed: Set<string>,
  working: Set<string>,
  reopened: Set<string>,
): FC {
  const features: Feature[] = []
  for (const [ids, state] of [
    [reopened, 'restored'],
    [closed, 'blocked'],
    [working, 'clearing'],
  ] as const)
    for (const id of ids) {
      const e = byId.get(id)
      if (e && (state !== 'blocked' || !working.has(id))) features.push(line(s, e, { state }))
    }
  return { type: 'FeatureCollection', features }
}
export function focusData(s: Scenario, road?: Road): FC {
  return road ? { type: 'FeatureCollection', features: [line(s, road, {})] } : empty
}
// Hospital, supply and combined markers drawn once onto canvases, matching the SVG symbols.
function icon(kinds: ('hospital' | 'supply')[]) {
  const scale = 2,
    size = 22,
    gap = 3
  const canvas = document.createElement('canvas')
  canvas.width = (kinds.length * size + (kinds.length - 1) * gap + 4) * scale
  canvas.height = (size + 4) * scale
  const g = canvas.getContext('2d')!
  g.scale(scale, scale)
  kinds.forEach((kind, i) => {
    const x = 2 + i * (size + gap),
      y = 2
    g.beginPath()
    g.roundRect(x, y, size, size, 3)
    g.fillStyle = kind === 'hospital' ? '#487eca' : '#ffda64'
    g.fill()
    g.lineWidth = 2
    g.strokeStyle = '#171715'
    g.stroke()
    g.beginPath()
    if (kind === 'hospital') {
      g.strokeStyle = '#fff'
      g.lineWidth = 4
      g.moveTo(x + 4, y + 11)
      g.lineTo(x + 18, y + 11)
      g.moveTo(x + 11, y + 4)
      g.lineTo(x + 11, y + 18)
    } else {
      g.lineWidth = 2
      g.rect(x + 5.5, y + 6.5, 11, 9)
      g.moveTo(x + 5.5, y + 9.5)
      g.lineTo(x + 16.5, y + 9.5)
    }
    g.stroke()
  })
  return { image: g.getImageData(0, 0, canvas.width, canvas.height), pixelRatio: scale }
}
export function addNetworkLayers(m: MapGL, s: Scenario, served: Set<string>, labels: boolean) {
  const kinds = new Map<string, Set<string>>()
  for (const [list, kind] of [
    [s.hospitals, 'hospital'],
    [s.supply, 'supply'],
  ] as const)
    for (const p of list) kinds.set(p.node, (kinds.get(p.node) ?? new Set()).add(kind))
  const facilities: FC = {
    type: 'FeatureCollection',
    features: [...kinds].map(([node, set]) => ({
      type: 'Feature',
      properties: { node, kind: set.size > 1 ? 'both' : [...set][0] },
      geometry: { type: 'Point', coordinates: [s.nodes[node].lon, s.nodes[node].lat] },
    })),
  }
  for (const [name, list] of [
    ['fac-hospital', ['hospital']],
    ['fac-supply', ['supply']],
    ['fac-both', ['hospital', 'supply']],
  ] as const)
    if (!m.hasImage(name)) {
      const { image, pixelRatio } = icon([...list])
      m.addImage(name, image, { pixelRatio })
    }
  addDistricts(m, s)
  m.addSource('roads', {
    type: 'geojson',
    data: {
      type: 'FeatureCollection',
      features: s.edges.map((e) => line(s, e, { rank: classRank(e.highway) })),
    },
  })
  m.addSource('attention', { type: 'geojson', data: empty })
  m.addSource('focus', { type: 'geojson', data: empty })
  m.addSource('villages', {
    type: 'geojson',
    data: villageData(s, served),
    cluster: true,
    clusterRadius: 38,
    clusterMaxZoom: 10,
    clusterProperties: { isolated: ['+', ['get', 'iso']], people: ['+', ['coalesce', ['get', 'population'], 0]] },
  })
  m.addSource('facilities', { type: 'geojson', data: facilities })
  // Width grows with zoom and road class (rank 0 = motorway ... 6 = residential).
  const width = (major: number, minor: number) =>
    [
      'interpolate',
      ['linear'],
      ['zoom'],
      6,
      ['case', ['<=', ['coalesce', ['get', 'rank'], 6], 2], major * 0.5, ['<=', ['coalesce', ['get', 'rank'], 6], 4], minor * 0.5, minor * 0.25],
      10,
      ['case', ['<=', ['coalesce', ['get', 'rank'], 6], 2], major, ['<=', ['coalesce', ['get', 'rank'], 6], 4], minor, minor * 0.6],
      13,
      ['case', ['<=', ['coalesce', ['get', 'rank'], 6], 2], major * 1.6, minor * 1.6],
    ] as const
  // Zoom may only feed a top-level interpolate, so the casing offset is added per stop.
  const stateWidth = (add = 0) => ['interpolate', ['linear'], ['zoom'], 6, 2.2 + add, 10, 4 + add, 13, 6 + add]
  const colour = ['match', ['get', 'state'], 'clearing', '#e69212', 'restored', '#1b8e57', '#e94436'] as const
  m.addLayer({
    id: 'roads-casing',
    type: 'line',
    source: 'roads',
    filter: ['<=', ['coalesce', ['get', 'rank'], 6], 2],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#fff9ec', 'line-width': width(6, 3) as never },
  })
  m.addLayer({
    id: 'roads-line',
    type: 'line',
    source: 'roads',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#226d69',
      'line-width': width(3.5, 2) as never,
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.55, 9, 0.9],
    },
  })
  // Selection outline sits under the coloured lines so a blocked road stays red when selected.
  m.addLayer({
    id: 'focus-casing',
    type: 'line',
    source: 'focus',
    layout: { 'line-cap': 'round' },
    paint: { 'line-color': '#161612', 'line-width': stateWidth(6) as never },
  })
  m.addLayer({
    id: 'attention-casing',
    type: 'line',
    source: 'attention',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#fff9ec', 'line-width': stateWidth(2.5) as never },
  })
  m.addLayer({
    id: 'attention-line',
    type: 'line',
    source: 'attention',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': colour as never, 'line-width': stateWidth() as never },
  })
  m.addLayer({
    id: 'attention-dash',
    type: 'line',
    source: 'attention',
    filter: ['==', ['get', 'state'], 'blocked'],
    minzoom: 9,
    paint: { 'line-color': '#fff6dc', 'line-width': 1.4, 'line-dasharray': [1.5, 4] },
  })
  m.addLayer({
    id: 'roads-hit',
    type: 'line',
    source: 'roads',
    paint: { 'line-color': 'rgba(0,0,0,0)', 'line-width': 12 },
  })
  m.addLayer({
    id: 'villages-cluster',
    type: 'circle',
    source: 'villages',
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': ['case', ['>', ['coalesce', ['get', 'isolated'], 0], 0], '#ffb5a4', '#fffdf4'],
      'circle-radius': ['step', ['get', 'point_count'], 11, 20, 14, 80, 18, 250, 23],
      'circle-stroke-color': '#191913',
      'circle-stroke-width': 2,
    },
  })
  m.addLayer({
    id: 'villages-point',
    type: 'circle',
    source: 'villages',
    filter: ['!', ['has', 'point_count']],
    paint: {
      'circle-color': ['case', ['==', ['get', 'iso'], 1], '#ffb5a4', '#fffdf4'],
      'circle-radius': ['interpolate', ['linear'], ['coalesce', ['get', 'population'], 0], 0, 3.5, 2500, 6, 25000, 9],
      'circle-stroke-color': '#191913',
      'circle-stroke-width': 1.8,
    },
  })
  // Depots and combined hubs always show; stand-alone health centres appear once zoomed in,
  // otherwise they bury the statewide view.
  for (const [id, filter, minzoom] of [
    ['facility-hub', ['!=', ['get', 'kind'], 'hospital'], 0],
    ['facility', ['==', ['get', 'kind'], 'hospital'], 8.5],
  ] as const)
    m.addLayer({
      id,
      type: 'symbol',
      source: 'facilities',
      filter: filter as never,
      minzoom,
      layout: {
        'icon-image': ['match', ['get', 'kind'], 'hospital', 'fac-hospital', 'supply', 'fac-supply', 'fac-both'],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 6, 0.6, 10, 1],
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    })
  if (labels) {
    // Text needs a glyph server; without one these two layers simply render nothing.
    m.addLayer({
      id: 'villages-count',
      type: 'symbol',
      source: 'villages',
      filter: ['has', 'point_count'],
      layout: {
        'text-field': [
          'case',
          ['>', ['coalesce', ['get', 'isolated'], 0], 0],
          ['concat', ['to-string', ['coalesce', ['get', 'isolated'], 0]], '/', ['get', 'point_count_abbreviated']],
          ['get', 'point_count_abbreviated'],
        ],
        'text-font': FONT,
        'text-size': 11,
        'text-allow-overlap': true,
      },
      paint: { 'text-color': '#191913' },
    })
    m.addLayer({
      id: 'villages-label',
      type: 'symbol',
      source: 'villages',
      filter: ['!', ['has', 'point_count']],
      minzoom: 9,
      layout: {
        'text-field': ['get', 'name'],
        'text-font': FONT,
        'text-size': 12,
        'text-anchor': 'left',
        'text-offset': [0.8, 0],
        'text-optional': true,
        'symbol-sort-key': ['-', 0, ['coalesce', ['get', 'population'], 0]],
      },
      paint: { 'text-color': '#201e17', 'text-halo-color': '#fffcf0', 'text-halo-width': 2 },
    })
  }
  addDistrictLabels(m, s, labels)
}
// District outlines (public/districts.json, from scripts/district_outlines.py) for scenarios with regions:
// a light tint, a dashed border and a name label so it is clear which part of the map is which district.
// Drawn beneath the roads; the label sits above them but yields to settlement markers.
const DISTRICT_TINTS = ['#f3c86b', '#8fc8e8', '#b9a6e8', '#9ed6a8', '#f0a58c', '#d8c8a0']
const inScenario = (s: Scenario) => ['in', ['get', 'name'], ['literal', (s.regions ?? []).map((r) => r.name)]] as const
function addDistricts(m: MapGL, s: Scenario) {
  const names = (s.regions ?? []).map((r) => r.name)
  if (!names.length || m.getSource('districts')) return
  const tint = ['match', ['get', 'name'], ...names.flatMap((n, i) => [n, DISTRICT_TINTS[i % DISTRICT_TINTS.length]]), '#ddd'] as const
  m.addSource('districts', { type: 'geojson', data: new URL('/districts.json', location.href).href })
  m.addLayer({
    id: 'district-fill',
    type: 'fill',
    source: 'districts',
    filter: ['all', ['==', ['geometry-type'], 'Polygon'], inScenario(s)] as never,
    paint: { 'fill-color': tint as never, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 6, 0.32, 10, 0.1] },
  })
  m.addLayer({
    id: 'district-line',
    type: 'line',
    source: 'districts',
    filter: ['all', ['==', ['geometry-type'], 'Polygon'], inScenario(s)] as never,
    paint: { 'line-color': '#3d3a30', 'line-width': 1.4, 'line-dasharray': [3, 2], 'line-opacity': 0.75 },
  })
}
// District names go on top of everything so settlement circles never hide them.
function addDistrictLabels(m: MapGL, s: Scenario, builtinFonts: boolean) {
  if (!s.regions?.length || !m.getSource('districts')) return
  m.addLayer({
    id: 'district-label',
    type: 'symbol',
    source: 'districts',
    filter: ['all', ['has', 'label'], inScenario(s)] as never,
    maxzoom: 10,
    layout: {
      'text-field': ['upcase', ['get', 'name']],
      // The Amazon style serves its own glyphs; the built-in basemaps use the MapLibre demo glyphs.
      'text-font': builtinFonts ? FONT : ['Amazon Ember Bold,Noto Sans Bold'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 6, 12, 9, 16],
      'text-letter-spacing': 0.12,
      'text-max-width': 8,
      'text-allow-overlap': true,
    },
    paint: { 'text-color': '#2b2920', 'text-halo-color': '#fffcf0', 'text-halo-width': 2, 'text-opacity': 0.85 },
  })
}
export function setData(m: MapGL, source: string, data: FC) {
  ;(m.getSource(source) as GeoJSONSource | undefined)?.setData(data)
}
export function setVisible(m: MapGL, ids: string[], visible: boolean) {
  for (const id of ids)
    if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none')
}
export async function expandCluster(m: MapGL, f: MapGeoJSONFeature) {
  const source = m.getSource('villages') as GeoJSONSource
  const zoom = await source.getClusterExpansionZoom(f.properties.cluster_id)
  const [lon, lat] = (f.geometry as Point).coordinates
  m.easeTo({ center: [lon, lat], zoom, duration: 300 })
}
