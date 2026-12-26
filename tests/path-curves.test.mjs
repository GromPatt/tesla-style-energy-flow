import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const source = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist/tesla-style-energy-flow.js'), 'utf8');
const elements = new Map();
class ElementStub {
  dispatchEvent() { return true; }
  attachShadow() {
    this.shadowRoot = {
      querySelectorAll: () => [],
      querySelector: () => null,
      set innerHTML(value) { this.html = value; },
      get innerHTML() { return this.html || ''; }
    };
  }
}
vm.runInNewContext(source, {
  HTMLElement: ElementStub,
  customElements: { get: (name) => elements.get(name), define: (name, ctor) => elements.set(name, ctor) },
  window: {},
  document: { documentElement: { lang: 'en' } },
  navigator: { language: 'en' },
  console, setTimeout, clearTimeout,
  CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init && init.detail; } }
});

const Editor = elements.get('tesla-style-energy-flow-editor');
const scene = 'scene_day_clear_idle.png';
const curved = 'M 434 402 Q 434 402 351 375 Q 352 340 351 341';

function editorWith(paths) {
  const editor = new Editor();
  editor.setConfig({
    language: 'en',
    background: `/local/community/tesla-style-energy-flow/backgrounds/${scene}`,
    entities: { solar_power: 'sensor.solar', heat_pump_power: 'sensor.heat' },
    scene_path_map: { '*': { ...paths }, [scene]: { ...paths } },
    wire_hub_links: {
      'line-solar-load': false,
      'line-grid-load': false,
      'line-battery-load': false,
      'line-junction-home-load': false,
      'line-heat-pump': false,
      'line-wallbox-ev': false,
      'line-wallbox-ev2': false
    }
  });
  editor._selectedPathId = 'line-grid-load';
  return editor;
}

function saved(editor, pathId = 'line-grid-load') {
  return editor._pathDForEdit(scene, pathId);
}

function curveCount(d) {
  return (String(d).match(/[QC]/g) || []).length;
}

const editor = editorWith({ 'line-grid-load': curved });
assert.equal(saved(editor), curved);

const handles = editor._positionPreviewPathHandles(scene);
assert.match(handles, /position-path-control/, 'bend handles are drawn separately');
assert.match(handles, /position-path-bend-guide/, 'bend handles show a guide to the wire');
assert.match(handles, /data-path-role="control"/);

editor._selectedPathPoint = 0;
editor._addPathPoint(scene);
const added = saved(editor);
assert.equal(curveCount(added), 3, 'adding a point splits a curve and keeps the other curves');
assert.doesNotMatch(added, /^M [^Q]+ L /, 'the split curve is not rewritten as straight lines');

editor._removePathPoint(scene);
const removed = saved(editor);
assert.ok(curveCount(removed) >= 2, 'removing a point on a curved wire keeps curves');

const straight = editorWith({ 'line-grid-load': 'M 100 100 L 200 100 L 200 200' });
straight._selectedPathPoint = 0;
straight._selectedPathSegment = 0;
straight._togglePathCurve(scene);
const bent = saved(straight);
assert.equal(curveCount(bent), 1, 'Curve bends only the selected segment');
assert.match(bent, / L 200 200$/, 'the following straight segment stays straight');
const legend = straight._positionLegend(scene);
assert.match(legend, /data-toggle-path-curve/);
assert.match(legend, /Straighten/);

straight._selectedPathPoint = 2;
straight._selectedPathSegment = 1;
const nextLegend = straight._positionLegend(scene);
assert.match(nextLegend, />Curve</, 'choosing the next straight section offers Curve');
straight._togglePathCurve(scene);
assert.equal(curveCount(saved(straight)), 2, 'the next section can be curved on its own');
assert.match(saved(straight), /^M 100 100 Q /, 'the first section stays curved');

straight._selectedPathSegment = 1;
straight._togglePathCurve(scene);
assert.equal(curveCount(saved(straight)), 1, 'Straighten turns only the selected section back into a line');

const numbered = editorWith({ 'line-grid-load': 'M 352 338 L 200 100 L 200 200' });
numbered._config.wire_hub_links['line-grid-load'] = true;
const marks = numbered._positionPreviewPathHandles(scene);
assert.match(marks, />0</, 'a started line shows the inverter as point 0');
assert.match(marks, />1</);
assert.match(marks, />2</);
assert.match(numbered._positionLegend(scene), /Start at inverter/);
assert.match(numbered._positionLegend(scene), /Show All/);
assert.match(numbered._positionLegend(scene), /Show None/);
assert.doesNotMatch(numbered._positionLegend(scene), /position-legend-hub-col/);

const hub = editorWith({ 'line-grid-load': 'M 200 180 L 240 220 L 280 180' });
const before = saved(hub);
hub._setWireHubLinked(scene, 'line-grid-load', true);
const linked = saved(hub);
assert.match(linked, /L 200 180 L 240 220 L 280 180$/, 'point 1 stays where it was');
const linkedMarks = hub._positionPreviewPathHandles(scene);
assert.match(linkedMarks, />0</);
assert.match(linkedMarks, />1</, 'linking keeps the first drawn point numbered 1');
hub._setWireHubLinked(scene, 'line-grid-load', false);
assert.equal(saved(hub), before, 'unticking Start leaves the line starting at point 1');
hub._setWireHubLinked(scene, 'line-grid-load', true);
hub._setWireHubLinked(scene, 'line-grid-load', false);
assert.equal(saved(hub), before, 'cycling Start does not renumber or move point 1');

const curvedHub = editorWith({ 'line-grid-load': curved });
curvedHub._setWireHubLinked(scene, 'line-grid-load', true);
assert.equal(curveCount(saved(curvedHub)), 2, 'linking a wire to the inverter keeps its curves');
curvedHub._setWireHubLinked(scene, 'line-grid-load', false);
assert.equal(curveCount(saved(curvedHub)), 2, 'unlinking a wire keeps its curves');

const cubic = editorWith({ 'line-grid-load': 'M 0 0 C 20 0 40 40 60 40' });
cubic._selectedPathPoint = 0;
cubic._addPathPoint(scene);
assert.equal((saved(cubic).match(/C/g) || []).length, 2, 'a cubic curve is split into two cubic curves');

console.log('path curve tests passed');
