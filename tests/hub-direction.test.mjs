import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const elements = new Map();
class ElementStub {
  attachShadow() {
    this.shadowRoot = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
  }
}
vm.runInNewContext(fs.readFileSync(path.join(root, 'dist/tesla-style-energy-flow.js'), 'utf8'), {
  HTMLElement: ElementStub,
  customElements: { get: (name) => elements.get(name), define: (name, ctor) => elements.set(name, ctor) },
  window: { customCards: [] },
  document: { documentElement: { lang: 'en' } },
  navigator: { language: 'en' },
  console
});
const Card = elements.get('tesla-style-energy-flow');
const Editor = elements.get('tesla-style-energy-flow-editor');
const W = (value) => ({ state: String(value), attributes: { unit_of_measurement: 'W' } });
const scene = 'scene_day_clear_idle.png';
const inverter = { x: 346.36, y: 323.18 };
const wires = {
  'line-solar-load': 'M 346.36 323.18 L 285.29 320.26 L 284.63 259.6 L 355.83 229.75',
  'line-grid-load': 'M 346.36 323.18 L 279.37 333.09 L 212.9 246.9 Q 120.46 321.13 14.56 247.86',
  'line-battery-load': 'M 230.36 349.18 Q 353 339 352 338',
  'line-junction-home-load': 'M 274.36 339.18 Q 386 330 408 324',
  'line-heat-pump': 'M 272.36 346.18 L 447 323',
  'line-wallbox-ev': 'M 164 322 Q 160 368 182 344',
  'line-wallbox-ev2': 'M 148 312 Q 126 310 112 316'
};
const config = {
  language: 'en',
  layout_extras: true,
  background: `/local/community/tesla-style-energy-flow/backgrounds/${scene}`,
  background_asset_base: '/local/community/tesla-style-energy-flow/backgrounds',
  entities: {
    solar_power: 'sensor.solar',
    grid_power: 'sensor.grid',
    battery_power: 'sensor.battery',
    battery_level: 'sensor.soc',
    load_power: 'sensor.home',
    heat_pump_power: 'sensor.heat',
    ev_power: 'sensor.ev',
    ev2_power: 'sensor.ev2'
  },
  scene_node_map: { '*': { inverter }, [scene]: { inverter } },
  scene_path_map: { '*': { ...wires }, [scene]: { ...wires } },
  wire_hub_links: {
    'line-solar-load': true,
    'line-grid-load': true,
    'line-battery-load': true,
    'line-junction-home-load': true,
    'line-heat-pump': true,
    'line-wallbox-ev': false,
    'line-wallbox-ev2': false
  }
};

function ends(d) {
  const nums = String(d).match(/-?\d+(?:\.\d+)?/g).map(Number);
  return {
    start: { x: nums[0], y: nums[1] },
    end: { x: nums[nums.length - 2], y: nums[nums.length - 1] }
  };
}
function near(a, b, tol = 0.5) {
  return Math.hypot(a.x - b.x, a.y - b.y) <= tol;
}

const card = new Card();
card.setConfig(config);
const profile = card._initialPathProfile();
['line-solar-load', 'line-grid-load', 'line-battery-load', 'line-junction-home-load', 'line-heat-pump'].forEach((id) => {
  const e = ends(profile[id]);
  assert.ok(near(e.start, inverter), `${id} starts at the inverter, got ${profile[id]}`);
});
assert.ok(near(ends(profile['line-solar-load']).end, { x: 355.83, y: 229.75 }), 'solar still ends at the panels');
assert.ok(near(ends(profile['line-grid-load']).end, { x: 14.56, y: 247.86 }), 'grid still ends at the grid');
assert.ok(near(ends(profile['line-battery-load']).end, { x: 230.36, y: 349.18 }), 'battery still ends at the battery');
assert.match(profile['line-battery-load'], /Q /, 'battery curve is kept');
assert.match(profile['line-grid-load'], /Q /, 'grid curve is kept');
assert.equal(profile['line-wallbox-ev'], wires['line-wallbox-ev'], 'an unlinked car stub is left as drawn');
assert.doesNotMatch(card.shadowRoot.innerHTML, /id="line-solar-grid"/, 'legacy legs are hidden once the inverter is in use');

function flows(values, cfg = config) {
  const c = new Card();
  c.setConfig(cfg);
  const active = {};
  c._setText = () => {};
  c._activatePath = (id, cls, watts, threshold, reverse) => {
    if (watts >= threshold) active[id] = { cls, reverse: !!reverse };
  };
  c.hass = {
    language: 'en',
    states: {
      'sensor.solar': W(values.solar ?? 0),
      'sensor.grid': W(values.grid ?? 0),
      'sensor.battery': W(values.battery ?? 0),
      'sensor.soc': { state: '60', attributes: { unit_of_measurement: '%' } },
      'sensor.home': W(values.home ?? 0),
      'sensor.heat': W(values.heat ?? 0),
      'sensor.ev': W(values.ev ?? 0),
      'sensor.ev2': W(values.ev2 ?? 0)
    }
  };
  return active;
}

const sunny = flows({ solar: 4000, grid: 0, battery: 0, home: 1500 });
assert.equal(sunny['line-solar-load'].reverse, true, 'solar travels from the panels onto the inverter');
assert.equal(sunny['line-junction-home-load'].reverse, false, 'home travels from the inverter to the house');
assert.equal(sunny['line-solar-grid'], undefined);

const importing = flows({ solar: 0, grid: 2000, battery: 0, home: 2000 });
assert.equal(importing['line-grid-load'].reverse, true, 'grid import travels from the grid onto the inverter');

const exporting = flows({ solar: 4000, grid: -2000, battery: 0, home: 1000 });
assert.equal(exporting['line-grid-load'].reverse, false, 'grid export travels from the inverter to the grid');
assert.equal(exporting['line-solar-load'].reverse, true);

const charging = flows({ solar: 4000, grid: 0, battery: 1800, home: 1000 });
assert.equal(charging['line-battery-load'].reverse, false, 'charging travels from the inverter into the battery');

const discharging = flows({ solar: 0, grid: 0, battery: -1800, home: 1800 });
assert.equal(discharging['line-battery-load'].reverse, true, 'discharging travels from the battery onto the inverter');

const heating = flows({ solar: 3000, grid: 0, battery: 0, home: 0, heat: 2000 });
assert.equal(heating['line-heat-pump'].reverse, false, 'heat pump travels from the inverter to the heat pump');

const stock = new Card();
stock.setConfig({ language: 'en', entities: config.entities });
assert.equal(stock._initialPathProfile()['line-solar-load'], 'M 346 287 Q 349 289 351 295 L 352 338', 'untouched classic wires stay device-first');
assert.match(stock.shadowRoot.innerHTML, /id="line-solar-grid"/, 'untouched classic keeps the separate legs');

const editor = new Editor();
editor.setConfig(config);
assert.equal(editor._pathHubEndIndex(scene, 'line-battery-load'), 0, 'inverter drag holds the battery hub end');
assert.equal(editor._pathHubEndIndex(scene, 'line-solar-load'), 0, 'inverter drag holds the solar hub end');

const classicEditor = new Editor();
classicEditor.setConfig({
  language: 'en',
  background: config.background,
  background_asset_base: config.background_asset_base,
  entities: config.entities
});
const classicSolar = classicEditor._pathDForEdit(scene, 'line-solar-load');
const classicSolarEnd = ends(classicSolar);
assert.ok(near(classicSolarEnd.start, { x: 346, y: 287 }), 'default classic solar stays device-first');
const hubIndex = classicEditor._pathHubEndIndex(scene, 'line-solar-load');
assert.ok(hubIndex > 0, 'default classic inverter drag holds the junction end of solar');
const classicHomeIndex = classicEditor._pathHubEndIndex(scene, 'line-junction-home-load');
assert.equal(classicHomeIndex, 0, 'default classic inverter drag holds the junction end of home');

const dom = new Map();
const live = new Card();
live.setConfig(config);
const liveProfile = live._initialPathProfile();
Object.entries(liveProfile).forEach(([id, d]) => {
  const classes = new Set();
  dom.set(`#${id}`, {
    getAttribute: (name) => (name === 'd' ? d : null),
    classList: {
      add: (...names) => names.forEach((name) => classes.add(name)),
      toggle: (name, on) => { if (on) classes.add(name); else classes.delete(name); },
      contains: (name) => classes.has(name)
    }
  });
});
live._query = (sel) => dom.get(sel) || null;
live._setText = () => {};
live.hass = {
  language: 'en',
  states: {
    'sensor.solar': W(3000),
    'sensor.grid': W(0),
    'sensor.battery': W(0),
    'sensor.soc': { state: '60', attributes: { unit_of_measurement: '%' } },
    'sensor.home': W(1200),
    'sensor.heat': W(0),
    'sensor.ev': W(0),
    'sensor.ev2': W(0)
  }
};
assert.equal(dom.get('#line-solar-load').classList.contains('flow-reverse'), true, 'live solar trail leaves the panels toward the inverter');
assert.equal(dom.get('#line-junction-home-load').classList.contains('flow-reverse'), false, 'live home trail leaves the inverter toward the house');

console.log('hub direction tests passed');
