'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

global.window = global;
require('../engine.js');

const projectRoot = path.join(__dirname, '..');

test('computes the configured number of header layers', () => {
  const wall = {
    id: 'w1',
    name: 'Pared',
    width: 400,
    height: 240,
    gableEnabled: false,
    gableLeft: 0,
    gableRight: 0,
    x: 0,
    y: 0,
    angle: 0,
    wallType: 'perimeter',
    openings: [{ type: 'window', x: 120, width: 100, height: 100, sill: 80, jackStuds: 1 }],
    faces: { A: { kind: 'none' }, B: { kind: 'none' } }
  };
  const settings = {
    spacing: 40,
    face: 38,
    depth: 89,
    topLayers: 2,
    headerLayers: 1,
    sillLayers: 1,
    blocking: 'no',
    blockingSpacing: 120,
    kerf: 3,
    waste: 10,
    stockLengths: '240,300,360,400,480,600',
    cornerLType: 'threeStuds',
    cornerTType: 'blocking',
    bottomPlateInterrupted: 'si',
    plateWaste: 10
  };

  for (const layerCount of [1, 2, 3]) {
    const result = WFEngine.calc([wall], { ...settings, headerLayers: layerCount }, []);
    assert.equal(result.walls[0].geometry.filter(piece => piece.type === 'Dintel').length, layerCount);
  }
});

test('uses the opening-specific header depth in inches', () => {
  const opening = { type: 'window', x: 120, width: 100, height: 100, sill: 80, jackStuds: 1, headerDepthIn: 8 };
  const framing = WFEngine.computeOpeningFraming(opening, { face: 38, depth: 89, topLayers: 2, headerLayers: 2, sillLayers: 1 }, 240);
  const header = framing.pieces.find(piece => piece.role === 'Dintel');

  assert.equal(header.section.d, 8 * 2.54);

  const wall = { name: 'Pared', width: 400, height: 240, openings: [{ ...opening, height: 130, headerDepthIn: 4 }] };
  const settings = { face: 38, depth: 89, topLayers: 2, headerLayers: 2, sillLayers: 1 };
  assert.equal(WFEngine.validateWall(wall, settings).length, 0);
  wall.openings[0].headerDepthIn = 8;
  assert.ok(WFEngine.validateWall(wall, settings).some(message => message.includes('no queda altura')));
});

test('allows different simple and double headers on openings in one wall', () => {
  const wall = {
    id: 'w1', name: 'Pared', width: 500, height: 240, wallType: 'perimeter',
    openings: [
      { type: 'window', x: 70, width: 80, height: 80, sill: 80, jackStuds: 1, headerLayers: 1 },
      { type: 'window', x: 300, width: 80, height: 80, sill: 80, jackStuds: 1, headerLayers: 2 }
    ]
  };
  const settings = { spacing: 40, face: 38, depth: 89, externalDepth: 89, internalDepth: 64, topLayers: 2, headerLayers: 2, sillLayers: 1, blocking: 'no', blockingSpacing: 120, kerf: 3, waste: 10, stockLengths: '240,300,360,400,480,600', cornerLType: 'threeStuds', cornerTType: 'blocking', bottomPlateInterrupted: 'si', plateWaste: 10 };
  const result = WFEngine.calc([wall], settings, []);
  const headers = result.walls[0].geometry.filter(piece => piece.type === 'Dintel');

  assert.equal(headers.filter(piece => piece.layerIndex === 1).length, 2);
  assert.equal(headers.filter(piece => piece.layerIndex === 2).length, 1);
});

test('uses each wall section depth in geometry and cutting plans', () => {
  const walls = [
    { id: 'w1', name: 'Tabique', width: 300, height: 240, depth: 64, x: 0, y: 0, angle: 0, openings: [], wallType: 'internal', faces: { A: { kind: 'none' }, B: { kind: 'none' } } },
    { id: 'w2', name: 'Exterior', width: 300, height: 240, depth: 89, x: 0, y: 0, angle: 0, openings: [], wallType: 'perimeter', faces: { A: { kind: 'none' }, B: { kind: 'none' } } }
  ];
  const settings = {
    spacing: 40, face: 38, depth: 89, externalDepth: 89, internalDepth: 64, topLayers: 2, headerLayers: 2, sillLayers: 1,
    blocking: 'no', blockingSpacing: 120, kerf: 3, waste: 10,
    stockLengths: '240,300,360,400,480,600', cornerLType: 'threeStuds',
    cornerTType: 'blocking', bottomPlateInterrupted: 'si', plateWaste: 10
  };
  const result = WFEngine.calc(walls, settings, []);
  const sections = new Set(result.cuts.plan.map(board => board.section));

  assert.equal(result.walls[0].depth, 64);
  assert.equal(result.walls[1].depth, 89);
  assert.ok(sections.has('38×64 mm'));
  assert.ok(sections.has('38×89 mm'));
});

test('selects external and internal section depths from wall type', () => {
  const walls = [
    { id: 'w1', name: 'Tabique', width: 300, height: 240, x: 0, y: 0, angle: 0, wallType: 'internal', openings: [], faces: { A: { kind: 'none' }, B: { kind: 'none' } } },
    { id: 'w2', name: 'Exterior', width: 300, height: 240, x: 0, y: 0, angle: 0, wallType: 'perimeter', openings: [], faces: { A: { kind: 'none' }, B: { kind: 'none' } } }
  ];
  const settings = {
    spacing: 40, face: 38, depth: 89, externalDepth: 89, internalDepth: 64, topLayers: 2, headerLayers: 2, sillLayers: 1,
    blocking: 'no', blockingSpacing: 120, kerf: 3, waste: 10,
    stockLengths: '240,300,360,400,480,600', cornerLType: 'threeStuds',
    cornerTType: 'blocking', bottomPlateInterrupted: 'si', plateWaste: 10
  };
  const result = WFEngine.calc(walls, settings, []);

  assert.equal(result.walls[0].depth, 64);
  assert.equal(result.walls[1].depth, 89);
});

test('builds symmetric and offset gable profiles from height or pitch', () => {
  const symmetric = { width: 400, gableEnabled: true, gableProfile: 'gable', gableMeasureMode: 'height', gableRise: 100 };
  const offset = { ...symmetric, gableProfile: 'asymmetric', gablePeakPosition: 40 };
  const pitched = { ...symmetric, gableMeasureMode: 'pitch', gablePitch: 6 };
  const legacy = { width: 400, gableEnabled: true, gableLeft: 30, gableRight: 50 };

  assert.deepEqual(WFEngine.gableProfilePoints(symmetric), [{ x: 0, y: 0 }, { x: 200, y: 100 }, { x: 400, y: 0 }]);
  assert.equal(WFEngine.gableProfilePoints(offset)[1].x, 160);
  assert.equal(WFEngine.gableProfilePoints(pitched)[1].y, 100);
  assert.equal(WFEngine.gableArea(symmetric), 20000);
  assert.deepEqual(WFEngine.gableProfilePoints(legacy), [{ x: 0, y: 30 }, { x: 400, y: 50 }]);
});

test('frames gable windows, rafter layers, and overhangs with exact net area', () => {
  const wall = {
    id: 'gable-wall', name: 'Frontón', width: 400, height: 240, wallType: 'perimeter',
    gableEnabled: true, gableProfile: 'gable', gableMeasureMode: 'height', gableRise: 100,
    gableOverhangLeft: 20, gableOverhangRight: 20,
    openings: [{ type: 'window', x: 170, width: 60, height: 30, sill: 280, jackStuds: 1 }],
    faces: { A: { kind: 'default' }, B: { kind: 'none' } }
  };
  const settings = {
    spacing: 40, face: 38, depth: 89, externalDepth: 89, internalDepth: 64,
    topLayers: 2, headerLayers: 2, sillLayers: 1, gablePitch: 6, gableStudSpacing: 40, gableRafterLayers: 2,
    blocking: 'no', blockingSpacing: 120, kerf: 3, waste: 10,
    stockLengths: '240,300,360,400,480,600', cornerLType: 'threeStuds',
    cornerTType: 'blocking', bottomPlateInterrupted: 'si', plateWaste: 10
  };
  const plates = [{ id: 'panel', name: 'Panel', type: 'OSB', thickness: 11, w: 122, h: 244, isDefaultExt: true, isDefaultInt: false }];
  const result = WFEngine.calc([wall], settings, plates);
  const calculatedWall = result.walls[0];
  const rafters = calculatedWall.geometry.filter(piece => piece.type === 'Gable - rafter');

  assert.equal(calculatedWall.areaGableM2, 2);
  assert.equal(calculatedWall.netAreaM2, 11.42);
  assert.equal(result.plates.rows[0].faces.A.area, 11.42);
  assert.equal(rafters.length, 8);
  assert.ok(rafters.some(piece => piece.x < 0));
  assert.ok(rafters.some(piece => piece.xEnd > wall.width));
  assert.ok(calculatedWall.geometry.some(piece => piece.type === 'Gable - montante' && piece.y > wall.height));
});

test('splits long gable rafters to commercial stock lengths', () => {
  const wall = { width: 1000, height: 240, gableEnabled: true, gableProfile: 'gable', gableMeasureMode: 'height', gableRise: 200 };
  const pieces = WFEngine.buildGable(wall, {
    face: 38, depth: 89, spacing: 40, gableStudSpacing: 40, gableRafterLayers: 1,
    stockLengths: '240'
  });
  const rafters = pieces.filter(piece => piece.type === 'Gable - rafter');

  assert.ok(rafters.length > 2);
  assert.ok(rafters.every(piece => piece.len <= 240.01));
});

test('service worker precache contains only files present in the repository', () => {
  const serviceWorker = fs.readFileSync(path.join(projectRoot, 'sw.js'), 'utf8');
  const assetsBlock = serviceWorker.match(/const CORE_ASSETS = \[([\s\S]*?)\];/);
  assert.ok(assetsBlock, 'CORE_ASSETS should be declared');
  const assets = [...assetsBlock[1].matchAll(/'([^']+)'/g)].map(match => match[1]);

  for (const asset of assets) {
    assert.ok(fs.existsSync(path.join(projectRoot, asset)), `Missing precache asset: ${asset}`);
  }
});

test('web app manifest is valid and references an existing icon', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(projectRoot, 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.start_url, './');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);

  for (const icon of manifest.icons) {
    assert.ok(fs.existsSync(path.join(projectRoot, icon.src)), `Missing manifest icon: ${icon.src}`);
  }
});
