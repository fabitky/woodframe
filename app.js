'use strict';
(function(){
  if(!window.WFEngine){
    document.body.innerHTML = '<div style="padding:40px;font-family:sans-serif;color:#a83c35;max-width:600px;margin:auto"><h2>Error de carga</h2><p>No se pudo cargar <code>engine.js</code>. Verificá que el archivo exista junto a <code>index.html</code> y que no tenga errores de sintaxis.</p></div>';
    return;
  }

  const $ = id => document.getElementById(id);
  const STORE_V8 = 'woodframing_v8_projects';
  const STORE_V7 = 'woodframing_v7_project';
  const STORE_V6 = 'woodframing_v6';
  const PREFS = 'woodframing_v7_prefs';
  let db = { version:9, activeProjectId:null, projects:{} };
  let project = null;
  let last = null;
  let uid = 1;
  let prefs = { showDims:true, showNames:true, showWallDims:true };
  const wallOpenState = {};
  const wallPreviewHtml = {};
  const wallPieceFilters = {};
  const cutFilters = { wall:'__all', type:'__all', onlyOffcuts:false };
  const planMode = { current:'select', dragging:false, drawing:false };
  const viewState = { rot: 0, zoom: 1, panX: 0, panY: 0 };
  const planHistory = { drawStart: null, preview: null, drag: null, snap: null };
  const UNDO_MAX = 20;
  const UNDO_MIN_INTERVAL_MS = 1500;
  const undoStack = [];
  let lastSnapshotTs = 0;
  let lastSnapshotJson = '';

  const PIECE_GROUP_LABELS = {
    soleras: 'Soleras',
    montantes: 'Montantes',
    dinteles: 'Dinteles',
    alfeizares: 'Alféizares',
    cadenetas: 'Cadenetas',
    bloqueos: 'Bloqueos',
    refuerzos: 'Refuerzos',
    gable: 'Gable',
    otros: 'Otros'
  };

  function pieceGroup(type){
    if(type === 'Solera inferior' || type === 'Solera superior' || type === 'Segunda solera superior' || type === 'Solera de jamba (puerta)') return 'soleras';
    if(type === 'Montante común' || type === 'Montante lateral completo' || type === 'Jamba de apoyo' || type === 'Jamba de alféizar' || type === 'Montante corto superior' || type === 'Montante corto inferior') return 'montantes';
    if(type === 'Dintel' || type === 'Dintel acostado') return 'dinteles';
    if(type === 'Alféizar') return 'alfeizares';
    if(type === 'Cadeneta') return 'cadenetas';
    if(type === 'Bloqueo de empalme') return 'bloqueos';
    if(type === 'Refuerzo encuentro L' || type === 'Refuerzo encuentro T') return 'refuerzos';
    if(type === 'Gable - rafter' || type === 'Gable - montante') return 'gable';
    return 'otros';
  }

  function ensureDefaultFilters(wallId){
    if(!wallPieceFilters[wallId]){
      wallPieceFilters[wallId] = { soleras:true, montantes:true, dinteles:true, alfeizares:true, cadenetas:true, bloqueos:true, refuerzos:true, gable:true, otros:true };
    }
    return wallPieceFilters[wallId];
  }

  function groupsPresent(wallData){
    const set = new Set();
    (wallData.geometry || []).forEach(p => set.add(pieceGroup(p.type)));
    return set;
  }

  let pieceIndex = new Map();
  function resetPieceIndex(){ pieceIndex = new Map(); }
  function registerPieceElement(pieceId, el, meta){
    if(!pieceId) return;
    if(!pieceIndex.has(pieceId)) pieceIndex.set(pieceId, []);
    pieceIndex.get(pieceId).push({ el, ...meta });
  }
  function setPieceHover(pieceId, on){
    const arr = pieceIndex.get(pieceId);
    if(!arr) return;
    arr.forEach(({ el, kind }) => {
      if(!el || !el.classList) return;
      el.classList.toggle(kind === 'schematic' ? 'piece-hover-target' : 'piece-hovered', on);
    });
  }

  function buildPieceToTable(cuts){
    const map = new Map();
    if(!cuts || !cuts.plan) return map;
    cuts.plan.forEach(t => { (t.parts || []).forEach(p => { if(p.id) map.set(p.id, t.number); }); });
    return map;
  }

  function pieceColor(type){ return WFEngine.pieceColor(type); }
  function esc(s){ return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])); }
  function safeNum(v, fallback){
    const n = Number(v);
    return Number.isFinite(n) ? n : (fallback ?? 0);
  }

  const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
  const storageFailures = new Set();
  const storageFailureLabels = { projects:'proyectos', preferences:'preferencias', theme:'tema' };
  function showStorageFailure(key, context, error){
    console.warn(context, error);
    storageFailures.add(key);
    const status = $('storageStatus');
    if(status){
      const failed = [...storageFailures].map(item => storageFailureLabels[item]).join(', ');
      status.textContent = `No se guardaron ${failed}. Descargá una copia desde “Copia” antes de cerrar esta página.`;
      status.hidden = false;
    }
  }
  function clearStorageFailure(key){
    storageFailures.delete(key);
    const status = $('storageStatus');
    if(status){
      status.hidden = storageFailures.size === 0;
      if(storageFailures.size){
        const failed = [...storageFailures].map(item => storageFailureLabels[item]).join(', ');
        status.textContent = `No se guardaron ${failed}. Descargá una copia desde “Copia” antes de cerrar esta página.`;
      }
    }
  }

  function loadPrefs(){ try{ const p = JSON.parse(localStorage.getItem(PREFS)||'null'); if(p && typeof p === 'object') prefs = { ...prefs, ...p }; }catch(e){} }
  function savePrefs(){ try{ localStorage.setItem(PREFS, JSON.stringify(prefs)); clearStorageFailure('preferences'); }catch(e){ showStorageFailure('preferences', 'No se pudieron guardar las preferencias.', e); } }

  const defaults = () => ({
    spacing:40, face:38, depth:89, externalDepth:89, internalDepth:64, topLayers:2, headerLayers:2, sillLayers:1, blocking:'no', blockingSpacing:120,
    gablePitch:6, gableStudSpacing:40, gableRafterLayers:1,
    kerf:3, waste:10, stockLengths:'240, 300, 360, 400, 480, 600',
    cornerLType:'threeStuds', cornerTType:'blocking', bottomPlateInterrupted:'si',
    plateWaste:10
  });
  const emptyClient = () => ({ name:'', doc:'', phone:'', email:'', address:'', city:'', quoteNumber:'', notes:'' });

  function makeDefaultPlatesCatalog(){
    return [
      { id:'plate_ext', name:'OSB 11mm', type:'OSB', thickness:11, w:122, h:244, isDefaultExt:true },
      { id:'plate_int', name:'Yeso 12.5mm', type:'Yeso-cartón 12.5mm', thickness:12.5, w:120, h:240, isDefaultInt:true }
    ];
  }

  function makeWall(name='Pared nueva'){
    const w = { id:'w'+uid++, name, nameA:'', nameB:'', width:300, height:240, gableEnabled:false, gableProfile:'gable', gableMeasureMode:'height', gableRise:60, gablePeakPosition:50, gableLeft:0, gableRight:0, gableOverhangLeft:0, gableOverhangRight:0, x:0, y:0, angle:0, openings:[],
      wallType:'perimeter', faces:{ A:{kind:'default'}, B:{kind:'default'} } };
    wallOpenState[w.id] = true;
    return w;
  }

  function newProjectObj(name){
    return { id:'p'+Date.now()+Math.random().toString(36).slice(2,6), name:name||'Proyecto', createdAt:Date.now(), updatedAt:Date.now(),
      walls:[makeWall('Pared 1')], settings:{ ...defaults() }, client:emptyClient(), plates:makeDefaultPlatesCatalog() };
  }

  function normalizeProject(p){
    if(!p) return p;
    if(!Array.isArray(p.walls) || !p.walls.length) p.walls = [makeWall('Pared 1')];
    if(!p.plates || !Array.isArray(p.plates) || !p.plates.length) p.plates = makeDefaultPlatesCatalog();
    p.walls.forEach(w => normalizeWall(w));
    const storedSettings = p.settings || {};
    p.settings = { ...defaults(), ...(p.settings||{}) };
    if(storedSettings.externalDepth === undefined && Number(storedSettings.depth) > 0) p.settings.externalDepth = Number(storedSettings.depth);
    if(storedSettings.internalDepth === undefined) p.settings.internalDepth = 64;
    if(storedSettings.gableStudSpacing === undefined) p.settings.gableStudSpacing = Number(storedSettings.spacing)||p.settings.spacing;
    p.client = { ...emptyClient(), ...(p.client||{}) };
    if(!p.name) p.name = p.client.name || 'Proyecto';
    return p;
  }

  function normalizeWall(w){
    if(!w) return w;
    if(w.gableEnabled === undefined) w.gableEnabled = false;
    if(w.gableLeft === undefined) w.gableLeft = 0;
    if(w.gableRight === undefined) w.gableRight = 0;
    if(w.gableProfile === undefined) w.gableProfile = 'custom';
    if(w.gableMeasureMode === undefined) w.gableMeasureMode = 'height';
    if(w.gableRise === undefined) w.gableRise = 60;
    if(w.gablePeakPosition === undefined) w.gablePeakPosition = 50;
    if(w.gableOverhangLeft === undefined) w.gableOverhangLeft = 0;
    if(w.gableOverhangRight === undefined) w.gableOverhangRight = 0;
    if(w.height === undefined) w.height = 240;
    if(w.nameA === undefined) w.nameA = '';
    if(w.nameB === undefined) w.nameB = '';
    if(w.x === undefined) w.x = 0;
    if(w.y === undefined) w.y = 0;
    if(w.width === undefined) w.width = 300;
    if(w.angle === undefined) w.angle = 0;
    if(!Array.isArray(w.openings)) w.openings = [];
    if(w.wallType !== 'internal' && w.wallType !== 'perimeter') w.wallType = 'perimeter';
    if(!w.faces || typeof w.faces !== 'object') w.faces = { A:{kind:'default'}, B:{kind:'default'} };
    ['A','B'].forEach(side => {
      const f = w.faces[side];
      if(!f || typeof f !== 'object') w.faces[side] = { kind:'default' };
      else if(f.kind !== 'none' && f.kind !== 'default' && f.kind !== 'plate') w.faces[side] = { kind:'default' };
    });
    (w.openings||[]).forEach(o => { if(o.jackStuds === undefined) o.jackStuds = 1; });
    return w;
  }

  function isRecord(value){ return !!value && typeof value === 'object' && !Array.isArray(value); }
  function validateImportedProject(p){
    if(!isRecord(p)) throw new Error('Cada proyecto debe ser un objeto.');
    if(p.id !== undefined && typeof p.id !== 'string') throw new Error('El identificador del proyecto no es válido.');
    if(p.name !== undefined && typeof p.name !== 'string') throw new Error('El nombre del proyecto no es válido.');
    if(!Array.isArray(p.walls) || !p.walls.length) throw new Error('El proyecto debe contener al menos una pared.');
    if(p.settings !== undefined && !isRecord(p.settings)) throw new Error('La configuración del proyecto no es válida.');
    if(p.client !== undefined && !isRecord(p.client)) throw new Error('Los datos del cliente no son válidos.');
    if(p.plates !== undefined && !Array.isArray(p.plates)) throw new Error('El catálogo de placas no es válido.');

    const numericSettings = ['spacing','face','depth','externalDepth','internalDepth','topLayers','headerLayers','sillLayers','blockingSpacing','kerf','waste','plateWaste','gablePitch','gableStudSpacing','gableRafterLayers'];
    for(const key of numericSettings){
      if(p.settings && p.settings[key] !== undefined && (typeof p.settings[key] !== 'number' || !Number.isFinite(p.settings[key]))) {
        throw new Error(`El valor de configuración "${key}" no es válido.`);
      }
    }
    if(p.settings){
      for(const [key, min, max] of [['spacing',20,1000],['face',1,500],['depth',1,1000],['externalDepth',20,1000],['internalDepth',20,1000],['blockingSpacing',1,1000],['kerf',0,100],['waste',0,100],['plateWaste',0,100],['gablePitch',0.1,24],['gableStudSpacing',20,1000]]){
        const value = p.settings[key];
        if(value !== undefined && (value < min || value > max)) throw new Error(`El valor de configuración "${key}" está fuera de rango.`);
      }
      for(const [key, allowed] of [['topLayers',[1,2]],['headerLayers',[1,2,3]],['sillLayers',[1,2]],['gableRafterLayers',[1,2,3]]]){
        if(p.settings[key] !== undefined && !allowed.includes(p.settings[key])) throw new Error(`El valor de configuración "${key}" no es compatible.`);
      }
    }
    const numericWallFields = ['width','height','x','y','angle','gableLeft','gableRight','gableRise','gablePeakPosition','gablePitch','gableOverhangLeft','gableOverhangRight','depth'];
    p.walls.forEach((wall, wi) => {
      if(!isRecord(wall)) throw new Error(`La pared ${wi+1} no es válida.`);
      if(wall.id !== undefined && typeof wall.id !== 'string') throw new Error(`El identificador de la pared ${wi+1} no es válido.`);
      if(wall.name !== undefined && typeof wall.name !== 'string') throw new Error(`El nombre de la pared ${wi+1} no es válido.`);
      for(const key of numericWallFields){
        if(wall[key] !== undefined && (typeof wall[key] !== 'number' || !Number.isFinite(wall[key]))) {
          throw new Error(`El valor "${key}" de la pared ${wi+1} no es válido.`);
        }
      }
      for(const key of ['width','height']){
        if(wall[key] !== undefined && (wall[key] <= 0 || wall[key] > 10000)) throw new Error(`La dimensión "${key}" de la pared ${wi+1} está fuera de rango.`);
      }
      if(wall.depth !== undefined && (wall.depth < 20 || wall.depth > 1000)) throw new Error(`La profundidad de sección de la pared ${wi+1} debe estar entre 20 y 1000 mm.`);
      if(wall.gableProfile !== undefined && !['custom','gable','asymmetric','mono'].includes(wall.gableProfile)) throw new Error(`El perfil de frontón de la pared ${wi+1} no es válido.`);
      if(wall.gableMeasureMode !== undefined && !['height','pitch'].includes(wall.gableMeasureMode)) throw new Error(`El modo de medida del frontón de la pared ${wi+1} no es válido.`);
      for(const [key,min,max] of [['gableRise',0,1000],['gablePeakPosition',5,95],['gablePitch',0.1,24],['gableOverhangLeft',0,200],['gableOverhangRight',0,200]]){
        if(wall[key] !== undefined && (wall[key] < min || wall[key] > max)) throw new Error(`El valor "${key}" de la pared ${wi+1} está fuera de rango.`);
      }
      if(wall.angle !== undefined && (wall.angle < 0 || wall.angle > 360)) throw new Error(`El ángulo de la pared ${wi+1} está fuera de rango.`);
      if(wall.openings !== undefined && !Array.isArray(wall.openings)) throw new Error(`Las aberturas de la pared ${wi+1} no son válidas.`);
      (wall.openings || []).forEach((opening, oi) => {
        if(!isRecord(opening) || !['door','window'].includes(opening.type)) throw new Error(`La abertura ${oi+1} de la pared ${wi+1} no es válida.`);
        for(const key of ['x','width','height','sill','jackStuds','headerDepthIn','headerLayers']){
          if(opening[key] !== undefined && (typeof opening[key] !== 'number' || !Number.isFinite(opening[key]))) {
            throw new Error(`El valor "${key}" de la abertura ${oi+1} no es válido.`);
          }
        }
        if(!Number.isFinite(opening.x) || !Number.isFinite(opening.width) || !Number.isFinite(opening.height)) {
          throw new Error(`La abertura ${oi+1} de la pared ${wi+1} no tiene dimensiones completas.`);
        }
        if(opening.width <= 0 || opening.height <= 0 || (opening.jackStuds !== undefined && ![1,2,3].includes(opening.jackStuds))) {
          throw new Error(`Las dimensiones o apoyos de la abertura ${oi+1} de la pared ${wi+1} están fuera de rango.`);
        }
        if(opening.headerDepthIn !== undefined && (opening.headerDepthIn <= 0 || opening.headerDepthIn > 40)) {
          throw new Error(`La altura de canto del dintel de la abertura ${oi+1} debe estar entre 0,1 y 40 pulgadas.`);
        }
        if(opening.headerLayers !== undefined && ![1,2,3].includes(opening.headerLayers)) {
          throw new Error(`El dintel de la abertura ${oi+1} debe tener 1, 2 o 3 capas.`);
        }
      });
    });
    (p.plates || []).forEach((plate, i) => {
      if(!isRecord(plate) || typeof plate.name !== 'string' || typeof plate.type !== 'string') throw new Error(`La placa ${i+1} no es válida.`);
      if(plate.id !== undefined && typeof plate.id !== 'string') throw new Error(`El identificador de la placa ${i+1} no es válido.`);
      for(const key of ['thickness','w','h']){
        if(typeof plate[key] !== 'number' || !Number.isFinite(plate[key]) || plate[key] <= 0 || plate[key] > 1000) throw new Error(`La dimensión "${key}" de la placa ${i+1} no es válida.`);
      }
    });
    if(p.client){
      for(const key of ['name','doc','phone','email','address','city','quoteNumber','notes']){
        if(p.client[key] !== undefined && typeof p.client[key] !== 'string') throw new Error(`El dato "${key}" del cliente no es válido.`);
      }
    }
  }
  function isSafeImportId(id){
    return typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id) && !['__proto__','constructor','prototype'].includes(id);
  }
  function uniqueImportId(prefix, used){
    let id;
    do{ id = prefix+Date.now()+Math.random().toString(36).slice(2,8); }while(used.has(id));
    used.add(id);
    return id;
  }
  function prepareImportedProject(raw, usedProjectIds){
    const imported = JSON.parse(JSON.stringify(raw));
    validateImportedProject(imported);
    if(!isSafeImportId(imported.id) || usedProjectIds.has(imported.id)) imported.id = uniqueImportId('p', usedProjectIds);
    else usedProjectIds.add(imported.id);

    const wallIds = new Set();
    imported.walls.forEach((wall, i) => {
      if(!isSafeImportId(wall.id) || wallIds.has(wall.id)) wall.id = uniqueImportId('w', wallIds);
      else wallIds.add(wall.id);
      if(!wall.name) wall.name = `Pared ${i+1}`;
    });
    const plateIds = new Set();
    (imported.plates || []).forEach(plate => {
      if(!isSafeImportId(plate.id) || plateIds.has(plate.id)) plate.id = uniqueImportId('pl', plateIds);
      else plateIds.add(plate.id);
    });
    normalizeProject(imported);
    return imported;
  }
  async function readImportJson(file){
    if(file.size > MAX_IMPORT_BYTES) throw new Error('El archivo supera el límite de 10 MB.');
    return JSON.parse(await file.text());
  }

  function migrateLegacy(){
    try{
      const rawV7 = localStorage.getItem(STORE_V7);
      if(rawV7){
        const v7 = JSON.parse(rawV7);
        if(v7 && Array.isArray(v7.walls)){
          const name = (v7.client && v7.client.name) ? v7.client.name : 'Proyecto 1';
          const plates = makeDefaultPlatesCatalog();
          const s = v7.settings || {};
          if(s.plateExtName && s.plateExtEnabled){ plates[0].name = s.plateExtName; plates[0].type = s.plateExtType || plates[0].type; plates[0].thickness = +s.plateExtThickness || plates[0].thickness; plates[0].w = +s.plateExtW || plates[0].w; plates[0].h = +s.plateExtH || plates[0].h; }
          if(s.plateIntName && s.plateIntEnabled){ plates[1].name = s.plateIntName; plates[1].type = s.plateIntType || plates[1].type; plates[1].thickness = +s.plateIntThickness || plates[1].thickness; plates[1].w = +s.plateIntW || plates[1].w; plates[1].h = +s.plateIntH || plates[1].h; }
          const walls = (v7.walls||[]).map(w => {
            const nw = JSON.parse(JSON.stringify(w));
            nw.wallType = 'perimeter';
            nw.faces = { A: s.plateExtEnabled ? {kind:'default'} : {kind:'none'}, B: s.plateIntEnabled ? {kind:'default'} : {kind:'none'} };
            return nw;
          });
          const p = normalizeProject({ id:'p'+Date.now()+Math.random().toString(36).slice(2,6), name, createdAt:Date.now(), updatedAt:Date.now(), walls, settings:v7.settings, client:v7.client, plates });
          return { version:9, activeProjectId:p.id, projects:{ [p.id]:p }, __migratedFrom:'v7' };
        }
      }
    }catch(e){ console.warn('Migración v7 falló', e); }
    try{
      const rawV6 = localStorage.getItem(STORE_V6);
      if(rawV6){
        const v6 = JSON.parse(rawV6);
        const p = v6?.projects?.[v6.activeProjectId] || Object.values(v6?.projects||{})[0];
        if(p){
          const conv = convertLegacyProject(p);
          const proj = normalizeProject({ id:'p'+Date.now()+Math.random().toString(36).slice(2,6), name:(conv.client&&conv.client.name)?conv.client.name:'Proyecto 1', createdAt:Date.now(), updatedAt:Date.now(), walls:conv.walls, settings:conv.settings, client:conv.client, plates:makeDefaultPlatesCatalog() });
          return { version:9, activeProjectId:proj.id, projects:{ [proj.id]:proj }, __migratedFrom:'v6' };
        }
      }
    }catch(e){ console.warn('Migración v6 falló', e); }
    return null;
  }

  function convertLegacyProject(p){
    const c = p.config||{};
    const plates = makeDefaultPlatesCatalog();
    return { name:p.name||'Proyecto', walls:(p.walls||[]).map((w,i) => {
      const H = +w.alto||240;
      return { id:'w'+(i+1), name:w.name||'Pared '+(i+1), nameA:'', nameB:'', width:+w.ancho||300, height:H, gableEnabled:false, gableProfile:'gable', gableMeasureMode:'height', gableRise:60, gablePeakPosition:50, gableLeft:0, gableRight:0, gableOverhangLeft:0, gableOverhangRight:0, x:0, y:0, angle:0, wallType:'perimeter', faces:{ A:{kind:'default'}, B:{kind:'default'} }, openings:(w.openings||[]).map(o => ({ type:o.tipo==='puerta'?'door':'window', x:+o.x||0, width:+o.width||0, height:+o.height||0, sill:o.tipo==='puerta'?0:(+o.sill||0), jackStuds:1 })) };
    }), settings:{ ...defaults(), spacing:+c.spacing||40, face:+c.escW||38, depth:+c.escD||89, topLayers:c.topPlate==='doble'?2:1, headerLayers:2, sillLayers:c.sillType==='doble'?2:1, blocking:c.cadenetaActive==='si'?'si':'no', blockingSpacing:+c.cadenetaSpacing||120, waste:(+c.waste||0)*100, stockLengths:c.commercial||defaults().stockLengths }, client:emptyClient(), plates };
  }

  function loadDB(){
    loadPrefs();
    try{
      const raw = localStorage.getItem(STORE_V8);
      if(raw){
        const parsed = JSON.parse(raw);
        if(parsed && parsed.projects && parsed.activeProjectId && parsed.projects[parsed.activeProjectId]){
          db = parsed; db.version=9; Object.values(db.projects).forEach(p => normalizeProject(p)); return;
        }
      }
    }catch(e){ console.warn('Load v8 falló', e); }
    const mig = migrateLegacy();
    if(mig){
      db = { version:9, activeProjectId:mig.activeProjectId, projects:mig.projects };
      try{ if(mig.__migratedFrom === 'v7') localStorage.removeItem(STORE_V7); }catch(e){}
      persist();
    } else {
      const p = newProjectObj('Proyecto 1');
      db = { version:9, activeProjectId:p.id, projects:{ [p.id]:p } };
      persist();
    }
  }

  function persist(){ try{ db.projects[db.activeProjectId].updatedAt = Date.now(); localStorage.setItem(STORE_V8, JSON.stringify(db)); try{ localStorage.removeItem(STORE_V7); }catch(e){} clearStorageFailure('projects'); }catch(e){ showStorageFailure('projects', 'Persist falló.', e); } }
  function bindActiveProject(){ project = db.projects[db.activeProjectId]; normalizeProject(project); uid = Math.max(1, ...Object.values(db.projects||{}).flatMap(p => p.walls||[]).map(w => parseInt(String(w.id).replace(/\D/g,''),10)||0)) + 1; }
  function save(){ if(project){ project.settings = readSettings(); project.client = readClient(); } persist(); }

  function applyProjectToDOM(){ const cfg = { ...defaults(), ...(project.settings||{}) }; applySettingsToDOM(cfg); applyClientToDOM(project.client); renderPlatesList(); }
  function applyClientToDOM(c){ c = c||emptyClient(); ['name','doc','phone','email','address','city','quoteNumber','notes'].forEach(k => { const el = $('client'+k.charAt(0).toUpperCase()+k.slice(1)); if(el) el.value = c[k]||''; }); }
  function applySettingsToDOM(cfg){ Object.entries(cfg).forEach(([k,v]) => { const el = $(k); if(!el) return; if(el.type === 'checkbox') el.checked = !!v; else el.value = v; }); }

  function readSettings(){ return {
    spacing:+$('spacing').value, face:+$('face').value, depth:+$('externalDepth').value,
    externalDepth:+$('externalDepth').value, internalDepth:+$('internalDepth').value,
    topLayers:+$('topLayers').value, headerLayers:+$('headerLayers').value, sillLayers:+$('sillLayers').value,
    gablePitch:+$('gablePitch').value, gableStudSpacing:+$('gableStudSpacing').value, gableRafterLayers:+$('gableRafterLayers').value,
    blocking:$('blocking').value, blockingSpacing:+$('blockingSpacing').value, kerf:+$('kerf').value, waste:+$('waste').value, stockLengths:$('stockLengths').value,
    cornerLType:$('cornerLType').value, cornerTType:$('cornerTType').value, bottomPlateInterrupted:$('bottomPlateInterrupted').value,
    plateWaste:+$('plateWaste').value
  }; }
  function configuredWallDepth(w, cfg=readSettings()){
    if(Number(w?.depth) > 0) return Number(w.depth);
    return w?.wallType === 'internal' ? Number(cfg.internalDepth)||64 : Number(cfg.externalDepth)||Number(cfg.depth)||89;
  }
  function gHeaderLabel(layers){
    return ({ 1:'simple', 2:'doble', 3:'triple' })[Number(layers)] || 'doble';
  }
  function readClient(){ return { name:$('clientName').value.trim(), doc:$('clientDoc').value.trim(), phone:$('clientPhone').value.trim(), email:$('clientEmail').value.trim(), address:$('clientAddress').value.trim(), city:$('clientCity').value.trim(), quoteNumber:$('clientQuoteNumber').value.trim(), notes:$('clientNotes').value.trim() }; }

  function pushUndoSnapshot(reason, force){
    try{
      const snap = JSON.stringify(db);
      if(snap === lastSnapshotJson && !force) return;
      const now = Date.now();
      if(!force && (now-lastSnapshotTs) < UNDO_MIN_INTERVAL_MS) return;
      undoStack.push({ snapshot:snap, reason:reason||'edición', ts:now });
      if(undoStack.length > UNDO_MAX) undoStack.shift();
      lastSnapshotTs = now; lastSnapshotJson = snap; updateUndoButton();
    }catch(e){ console.warn('pushUndoSnapshot falló', e); }
  }
  function updateUndoButton(){ const btn = $('undoBtn'), cnt = $('undoCount'); if(!btn||!cnt) return; cnt.textContent = String(undoStack.length); btn.disabled = undoStack.length === 0; }

  function clearWallPreviews(){
    Object.keys(wallPreviewHtml).forEach(k => delete wallPreviewHtml[k]);
  }

  function undoLast(){
    if(!undoStack.length) return;
    const lastSnap = undoStack.pop();
    try{
      const restored = JSON.parse(lastSnap.snapshot);
      db = restored; Object.values(db.projects).forEach(p => normalizeProject(p)); bindActiveProject();
      Object.keys(wallOpenState).forEach(k => delete wallOpenState[k]);
      Object.keys(wallPieceFilters).forEach(k => delete wallPieceFilters[k]);
      clearWallPreviews();
      resetPieceIndex();
      project.walls.forEach((w,i) => { wallOpenState[w.id] = (i === 0); });
      uid = Math.max(1, ...Object.values(db.projects).flatMap(p => p.walls||[]).map(w => parseInt(String(w.id).replace(/\D/g,''),10)||0)) + 1;
      applyProjectToDOM(); renderProjectSwitcher(); renderWalls(); renderPlan();
      last = null; $('resultContent').innerHTML = '<div class="empty">Cambio deshecho. Volvé a calcular para ver los resultados actualizados.</div>';
      document.querySelectorAll('[data-panel]').forEach(x => x.classList.toggle('active', x.dataset.panel === 'walls'));
      document.querySelectorAll('.panel').forEach(x => x.classList.toggle('active', x.id === 'walls'));
      updateFabVisibility('walls'); persist(); updateUndoButton();
      const btn = $('undoBtn'); if(btn){ btn.classList.remove('flash'); void btn.offsetWidth; btn.classList.add('flash'); }
    }catch(e){ console.error('undoLast falló', e); alert('No se pudo deshacer: '+e.message); }
  }

  function renderProjectSwitcher(){
    $('projectName').textContent = project.name || 'Proyecto';
    const list = $('projectList');
    const projects = Object.values(db.projects).sort((a,b) => (b.updatedAt||0)-(a.updatedAt||0));
    list.innerHTML = projects.map(p => {
      const active = p.id === db.activeProjectId;
      const clientName = (p.client && p.client.name) ? p.client.name : '';
      const meta = clientName ? clientName : '';
      return `<button class="project-item ${active?'active':''}" data-project-id="${p.id}"><span class="project-item-name">${esc(p.name||'Proyecto')}${active?' ✓':''}</span>${meta?`<span class="project-item-meta">${esc(meta)}</span>`:''}</button>`;
    }).join('');
  }

  $('projectBtn').addEventListener('click', e => { e.stopPropagation(); $('projectMenu').classList.toggle('open'); });
  document.addEventListener('click', e => { if(!e.target.closest('.project-switcher')) $('projectMenu').classList.remove('open'); });

  $('projectList').addEventListener('click', e => {
    const btn = e.target.closest('[data-project-id]'); if(!btn) return;
    const id = btn.dataset.projectId;
    if(id === db.activeProjectId){ $('projectMenu').classList.remove('open'); return; }
    save(); pushUndoSnapshot('cambiar de proyecto', true);
    db.activeProjectId = id; bindActiveProject(); persist();
    Object.keys(wallOpenState).forEach(k => delete wallOpenState[k]);
    Object.keys(wallPieceFilters).forEach(k => delete wallPieceFilters[k]);
    clearWallPreviews();
    resetPieceIndex();
    project.walls.forEach((w,i) => { wallOpenState[w.id] = (i === 0); });
    applyProjectToDOM(); renderProjectSwitcher(); renderWalls(); renderPlan();
    last = null; $('resultContent').innerHTML = '<div class="empty">Cambiaste de proyecto. Tocá “Calcular materiales”.</div>';
    $('projectMenu').classList.remove('open'); updateFabVisibility('walls'); updateUndoButton();
  });

  $('newProjectBtn').addEventListener('click', () => {
    const name = prompt('Nombre del nuevo proyecto:', 'Proyecto '+(Object.keys(db.projects).length+1));
    if(!name || !name.trim()) return;
    save(); pushUndoSnapshot('nuevo proyecto', true);
    const p = newProjectObj(name.trim());
    db.projects[p.id] = p; db.activeProjectId = p.id; bindActiveProject(); persist();
    Object.keys(wallOpenState).forEach(k => delete wallOpenState[k]);
    Object.keys(wallPieceFilters).forEach(k => delete wallPieceFilters[k]);
    clearWallPreviews();
    resetPieceIndex();
    project.walls.forEach((w,i) => { wallOpenState[w.id] = (i === 0); });
    applyProjectToDOM(); renderProjectSwitcher(); renderWalls(); renderPlan();
    last = null; $('resultContent').innerHTML = '<div class="empty">Nuevo proyecto creado. Tocá “Calcular materiales”.</div>';
    $('projectMenu').classList.remove('open'); updateFabVisibility('walls'); updateUndoButton();
  });

  $('renameProjectBtn').addEventListener('click', () => {
    const name = prompt('Nuevo nombre del proyecto:', project.name);
    if(!name || !name.trim()) return;
    pushUndoSnapshot('renombrar proyecto', true);
    project.name = name.trim(); persist(); renderProjectSwitcher();
    $('projectMenu').classList.remove('open');
  });

  $('duplicateProjectBtn').addEventListener('click', () => {
    save();
    const copyName = prompt('Nombre del proyecto duplicado:', project.name+' (copia)');
    if(!copyName || !copyName.trim()) return;
    pushUndoSnapshot('duplicar proyecto', true);
    const p = JSON.parse(JSON.stringify(project));
    p.id = 'p'+Date.now()+Math.random().toString(36).slice(2,6);
    p.name = copyName.trim(); p.createdAt = Date.now(); p.updatedAt = Date.now();
    db.projects[p.id] = p; db.activeProjectId = p.id; bindActiveProject(); persist();
    Object.keys(wallOpenState).forEach(k => delete wallOpenState[k]);
    Object.keys(wallPieceFilters).forEach(k => delete wallPieceFilters[k]);
    clearWallPreviews();
    resetPieceIndex();
    project.walls.forEach((w,i) => { wallOpenState[w.id] = (i === 0); });
    applyProjectToDOM(); renderProjectSwitcher(); renderWalls(); renderPlan();
    last = null; $('resultContent').innerHTML = '<div class="empty">Proyecto duplicado. Tocá “Calcular materiales”.</div>';
    $('projectMenu').classList.remove('open'); updateFabVisibility('walls'); updateUndoButton();
  });

  $('deleteProjectBtn').addEventListener('click', () => {
    if(Object.keys(db.projects).length <= 1){ alert('No se puede eliminar el único proyecto.'); return; }
    const confirmName = prompt(`Escribí el nombre del proyecto para confirmar su eliminación:\n\n${project.name}`);
    if(confirmName === null) return;
    if(confirmName.trim() !== (project.name||'').trim()){ alert('El nombre no coincide. No se eliminó.'); return; }
    pushUndoSnapshot('eliminar proyecto', true);
    delete db.projects[db.activeProjectId];
    const remaining = Object.values(db.projects).sort((a,b) => (b.updatedAt||0)-(a.updatedAt||0));
    db.activeProjectId = remaining[0].id; bindActiveProject(); persist();
    Object.keys(wallOpenState).forEach(k => delete wallOpenState[k]);
    Object.keys(wallPieceFilters).forEach(k => delete wallPieceFilters[k]);
    clearWallPreviews();
    resetPieceIndex();
    project.walls.forEach((w,i) => { wallOpenState[w.id] = (i === 0); });
    applyProjectToDOM(); renderProjectSwitcher(); renderWalls(); renderPlan();
    last = null; $('resultContent').innerHTML = '<div class="empty">Proyecto eliminado. Tocá “Calcular materiales”.</div>';
    $('projectMenu').classList.remove('open'); updateFabVisibility('walls'); updateUndoButton();
  });

  $('exportAllBtn').addEventListener('click', () => {
    save();
    const data = { version:9, exportedAt:new Date().toISOString(), projects:db.projects };
    const blob = new Blob([JSON.stringify(data,null,2)], { type:'application/json' });
    const a = document.createElement('a'); const url = URL.createObjectURL(blob);
    a.href = url; a.download = 'woodframing_todos_proyectos_'+new Date().toISOString().slice(0,10)+'.json';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('projectMenu').classList.remove('open');
  });

  $('importAllBtn').addEventListener('click', () => $('importAllFile').click());
  $('importAllFile').addEventListener('change', async e => {
    const f = e.target.files[0]; if(!f) return;
    try{
      const data = await readImportJson(f);
      if(!isRecord(data) || !isRecord(data.projects) || !Object.keys(data.projects).length) throw new Error('El archivo no contiene una colección de proyectos válida.');
      const usedIds = new Set(Object.keys(db.projects));
      const staged = Object.entries(data.projects).map(([, raw]) => {
        const requestedId = isRecord(raw) ? raw.id : null;
        const collision = typeof requestedId === 'string' && usedIds.has(requestedId);
        const imported = prepareImportedProject(raw, usedIds);
        if(collision) imported.name += ' (importado)';
        return imported;
      });
      save();
      pushUndoSnapshot('importar todos', true);
      const nextProjects = { ...db.projects };
      staged.forEach(imported => { nextProjects[imported.id] = imported; });
      db.projects = nextProjects;
      persist(); renderProjectSwitcher();
      alert('Importados '+staged.length+' proyecto(s).');
    }catch(err){ alert('No se pudo importar: '+err.message); }
    e.target.value = '';
  });

  $('deleteAllBtn').addEventListener('click', () => {
    if(!confirm('¿Eliminar TODOS los proyectos? Esta acción no se puede deshacer.')) return;
    const palabra = prompt('Escribí "BORRAR TODO" para confirmar:');
    if(palabra !== 'BORRAR TODO'){ alert('Cancelado.'); return; }
    pushUndoSnapshot('borrar todo', true);
    const p = newProjectObj('Proyecto 1');
    db = { version:9, activeProjectId:p.id, projects:{ [p.id]:p } }; bindActiveProject(); persist();
    Object.keys(wallOpenState).forEach(k => delete wallOpenState[k]);
    Object.keys(wallPieceFilters).forEach(k => delete wallPieceFilters[k]);
    clearWallPreviews();
    resetPieceIndex();
    project.walls.forEach((w,i) => { wallOpenState[w.id] = (i === 0); });
    applyProjectToDOM(); renderProjectSwitcher(); renderWalls(); renderPlan();
    last = null; $('resultContent').innerHTML = '<div class="empty">Todo borrado. Tocá “Calcular materiales”.</div>';
    $('projectMenu').classList.remove('open'); updateFabVisibility('walls'); updateUndoButton();
  });

  $('restoreBtn').addEventListener('click', () => { const input = $('restoreFile'); if(input){ input.value = ''; input.click(); } });
  $('restoreFile').addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0]; if(!f) return;
    try{
      const raw = await readImportJson(f);
      let toAdd = null;
      if(raw && raw.project && raw.project.walls){ toAdd = raw.project; }
      else if(isRecord(raw) && isRecord(raw.projects)){ const first = Object.values(raw.projects)[0]; if(first) toAdd = first; }
      else if(raw && Array.isArray(raw.walls)){ toAdd = raw; }
      if(!toAdd) throw new Error('El archivo no contiene un proyecto válido.');
      const requestedId = isRecord(toAdd) ? toAdd.id : null;
      const collision = typeof requestedId === 'string' && Object.hasOwn(db.projects, requestedId);
      const np = prepareImportedProject(toAdd, new Set(Object.keys(db.projects)));
      if(!np.name) np.name = (np.client && np.client.name) ? np.client.name : 'Proyecto importado';
      if(collision) np.name += ' (importado)';
      save();
      pushUndoSnapshot('restaurar proyecto', true);
      db.projects[np.id] = np; db.activeProjectId = np.id; bindActiveProject(); persist();
      Object.keys(wallOpenState).forEach(k => delete wallOpenState[k]);
      Object.keys(wallPieceFilters).forEach(k => delete wallPieceFilters[k]);
      clearWallPreviews();
      resetPieceIndex();
      project.walls.forEach((w,i) => { wallOpenState[w.id] = (i === 0); });
      applyProjectToDOM(); renderProjectSwitcher(); renderWalls(); renderPlan();
      last = null; $('resultContent').innerHTML = '<div class="empty">Proyecto restaurado. Tocá “Calcular materiales”.</div>';
      alert('Proyecto restaurado correctamente.'); updateUndoButton();
    }catch(err){ alert('No se pudo restaurar: '+err.message); }
    finally{ e.target.value = ''; }
  });

  function renderPlatesList(){
    const root = $('platesList'); if(!root) return;
    if(!project.plates || !project.plates.length){ root.innerHTML = '<p class="muted">No hay placas cargadas.</p>'; return; }
    root.innerHTML = project.plates.map(pl => {
      const tags = []; if(pl.isDefaultExt) tags.push('default ext'); if(pl.isDefaultInt) tags.push('default int');
      return `<div class="catalog-item" style="display:flex;justify-content:space-between;align-items:center;padding:8px 12px;border:1px solid var(--line);border-radius:10px;margin-bottom:6px;gap:8px;background:var(--surface2)"><div style="flex:1;min-width:0"><strong style="display:block">${esc(pl.name)}</strong><small class="muted">${esc(pl.type)} · ${pl.thickness} mm · ${pl.w}×${pl.h} cm ${tags.length?' · '+tags.join(', '):''}</small></div><button class="btn-danger small" data-remove-plate="${pl.id}">✕</button></div>`;
    }).join('');
  }

  $('addPlateBtn').addEventListener('click', () => {
    const name = $('newPlateName').value.trim(); const type = $('newPlateType').value;
    const thickness = +$('newPlateThickness').value; const w = +$('newPlateW').value; const h = +$('newPlateH').value;
    if(!name){ alert('Poné un nombre a la placa.'); return; }
    if(!(thickness > 0 && w > 0 && h > 0)){ alert('Revisá espesor, ancho y alto.'); return; }
    pushUndoSnapshot('agregar placa', true);
    project.plates.push({ id:'pl'+Date.now()+Math.random().toString(36).slice(2,6), name, type, thickness, w, h });
    persist(); renderPlatesList(); renderWalls(); $('newPlateName').value = ''; updateUndoButton();
  });

  $('platesList').addEventListener('click', e => {
    const t = e.target.closest('[data-remove-plate]'); if(!t) return;
    const id = t.dataset.removePlate;
    if(!confirm('¿Eliminar esta placa del catálogo? Las paredes que la usaban pasarán a "sin revestimiento".')) return;
    pushUndoSnapshot('eliminar placa', true);
    project.plates = project.plates.filter(pl => pl.id !== id);
    project.walls.forEach(w => { ['A','B'].forEach(side => { if(w.faces[side].kind === 'plate' && w.faces[side].plateId === id) w.faces[side] = { kind:'none' }; }); });
    persist(); renderPlatesList(); renderWalls(); updateUndoButton();
  });

  function faceSelectorOptions(w, side){
    const cur = (w.faces && w.faces[side]) || { kind:'default' };
    const opts = [];
    opts.push(`<option value="__none" ${cur.kind === 'none'?'selected':''}>— Sin revestimiento —</option>`);
    opts.push(`<option value="__default" ${cur.kind === 'default'?'selected':''}>— Por defecto (${side === 'A' && w.wallType === 'perimeter'?'exterior':'interior'}) —</option>`);
    (project.plates||[]).forEach(pl => {
      const sel = (cur.kind === 'plate' && cur.plateId === pl.id) ? 'selected' : '';
      opts.push(`<option value="plate:${pl.id}" ${sel}>${esc(pl.name)} (${esc(pl.type)} ${pl.thickness}mm)</option>`);
    });
    return opts.join('');
  }

  function gableLabel(w,g=project.settings||{}){
    if(!WFEngine.hasGable(w))return '';
    const points=w.gablePoints||WFEngine.gableProfilePoints(w,g);
    const rise=points.reduce((max,point)=>Math.max(max,point.y),0);
    const profile=w.gableProfile||'custom';
    const shape=profile==='gable'?'simétrico':profile==='asymmetric'?'asimétrico':profile==='mono'?'una pendiente':'personalizado';
    const overhangs=(Number(w.gableOverhangLeft)||0)+(Number(w.gableOverhangRight)||0);
    return `frontón ${shape} +${rise.toFixed(0)} cm${overhangs?` · aleros ${Number(w.gableOverhangLeft)||0}/${Number(w.gableOverhangRight)||0} cm`:''}`;
  }

  function renderWallPreviewHTML(w){
    const gRaw = readSettings();
    if(!(gRaw.spacing >= 20 && gRaw.face > 0 && gRaw.depth > 0 && gRaw.blockingSpacing > 0)){
      return '<div class="alert">Revisá separación y dimensiones de sección en Configuración.</div>';
    }
    const gCalc = { ...gRaw, depth:configuredWallDepth(w, gRaw), waste: gRaw.waste/100 };
    const errs = WFEngine.validateWall(w, gCalc);
    if(errs.length){
      return `<div class="alert">${errs.map(e => esc(e)).join('<br>')}</div>`;
    }
    const wallCalc = WFEngine.calcWall(w, gCalc);
    wallCalc.id = w.id;
    const gTxt = wallCalc.hasGable ? ` · ${gableLabel(wallCalc,gCalc)}` : '';
    const tTxt = wallCalc.wallType === 'internal' ? ' · interna' : ' · perimetral';
    const svg = drawWall(wallCalc, gCalc, null, null, prefs.showWallDims !== false);
    const legend = `<div class="legend"><span style="--c:#1f4e79">Soleras</span><span style="--c:#e07a2c">Montantes comunes</span><span style="--c:#c0392b">Montantes laterales (king)</span><span style="--c:#7b4d9e">Jambas de dintel (jack)</span><span style="--c:#5c3b7a">Jambas de alféizar</span><span style="--c:#2d8b57">Dinteles</span><span style="--c:#1c8c8c">Alféizares</span><span style="--c:#b8458c">Montantes cortos</span><span style="--c:#d4a017">Cadenetas</span><span style="--c:#b8930a">Bloqueo de empalme</span><span style="--c:#0f766e">Gable rafter</span><span style="--c:#14b8a6">Gable montantes</span></div>`;
    return `
      <div class="schematic-preview-head">
        <span><strong>Vista previa:</strong> ${esc(wallCalc.name)} · ${wallCalc.width} × ${wallCalc.height} cm · sección ${gRaw.face}×${wallCalc.depth} mm${tTxt}${gTxt}</span>
        <button type="button" class="small" data-close-preview="${w.id}">✕ Cerrar</button>
      </div>
      <div class="schematic">${svg}</div>
      ${legend}
    `;
  }

  function gableFieldsMarkup(w){
    const profile=w.gableProfile||'custom', mode=w.gableMeasureMode||'height';
    const points=WFEngine.gableProfilePoints(w,project.settings||{});
    const rise=points.reduce((max,point)=>Math.max(max,point.y),0);
    const profileOptions=`<option value="gable" ${profile==='gable'?'selected':''}>Frontón simétrico</option><option value="asymmetric" ${profile==='asymmetric'?'selected':''}>Frontón con cumbrera desplazada</option><option value="mono" ${profile==='mono'?'selected':''}>Una pendiente</option><option value="custom" ${profile==='custom'?'selected':''}>Perfil personalizado (compatibilidad)</option>`;
    return `<div class="grid gable-settings-grid"><div class="field"><label>Forma del frontón</label><select data-wall="${w.id}" data-field="gableProfile">${profileOptions}</select></div>
      ${profile==='custom'
        ? `<div class="field"><label>Altura en extremo izquierdo (cm)</label><input type="number" min="0" max="1000" step="0.5" data-wall="${w.id}" data-field="gableLeft" value="${w.gableLeft||0}"></div><div class="field"><label>Altura en extremo derecho (cm)</label><input type="number" min="0" max="1000" step="0.5" data-wall="${w.id}" data-field="gableRight" value="${w.gableRight||0}"></div>`
        : `<div class="field"><label>Definir por</label><select data-wall="${w.id}" data-field="gableMeasureMode"><option value="height" ${mode==='height'?'selected':''}>Altura de cumbrera</option><option value="pitch" ${mode==='pitch'?'selected':''}>Pendiente (subida:12)</option></select></div>
          ${profile==='asymmetric'?`<div class="field"><label>Posición de cumbrera (% del largo)</label><input type="number" min="5" max="95" step="1" data-wall="${w.id}" data-field="gablePeakPosition" value="${w.gablePeakPosition??50}"></div>`:''}
          ${mode==='pitch'?`<div class="field"><label>Pendiente (cm de subida por 12 cm)</label><input type="number" min="0.1" max="24" step="0.1" data-wall="${w.id}" data-field="gablePitch" value="${w.gablePitch??''}" placeholder="${project.settings?.gablePitch||6}"><small>Vacío usa la pendiente predeterminada de Configuración.${profile==='asymmetric'?' Se aplica al tramo más corto.':''}</small></div>`:`<div class="field"><label>Altura de cumbrera (cm)</label><input type="number" min="1" max="1000" step="0.5" data-wall="${w.id}" data-field="gableRise" value="${w.gableRise??60}"></div>`}
          <div class="field"><label>Altura calculada del frontón</label><output class="gable-derived-value">${rise.toFixed(1)} cm</output></div>`}
      <div class="field"><label>Alero izquierdo (cm)</label><input type="number" min="0" max="200" step="1" data-wall="${w.id}" data-field="gableOverhangLeft" value="${w.gableOverhangLeft||0}"></div><div class="field"><label>Alero derecho (cm)</label><input type="number" min="0" max="200" step="1" data-wall="${w.id}" data-field="gableOverhangRight" value="${w.gableOverhangRight||0}"></div></div>
      <p class="help">Los aleros prolongan las piezas inclinadas; no aumentan el área del muro que se reviste.</p>`;
  }

  function renderWalls(){
    const root = $('wallList'); root.innerHTML = '';
    project.walls.forEach((w, wi) => {
      const el = document.createElement('article');
      el.className = 'card wall-card';
      el.setAttribute('data-card-wall-id', w.id);
      const nOpen = (w.openings || []).length;
      const gableTxt = WFEngine.hasGable(w) ? ` · ${gableLabel(w)}` : '';
      const typeTxt = w.wallType === 'internal' ? ' · interna' : ' · perimetral';
      const sectionDepth = configuredWallDepth(w);
      const meta = `${w.width}×${w.height} cm · sección ${$('face')?.value||38}×${sectionDepth} mm${typeTxt}${gableTxt} · ${nOpen} abertura${nOpen === 1?'':'s'} · X${w.x??0} Y${w.y??0} · ${w.angle??0}°`;
      const isOpen = !!wallOpenState[w.id];
      const faceAHint = (w.wallType === 'perimeter') ? 'exterior' : 'interior';
      const faceBHint = 'interior';
      const savedPreview = wallPreviewHtml[w.id] || '';
      el.innerHTML = `
        <details ${isOpen?'open':''} data-wall-details="${w.id}">
          <summary>
            <span class="wall-summary-name">🧱 ${esc(w.name)}</span>
            <span class="wall-summary-meta">${esc(meta)}</span>
            <span class="wall-summary-actions"><button class="small" data-duplicate-wall="${w.id}" onclick="event.preventDefault();event.stopPropagation()">Duplicar</button><button class="danger small" data-remove-wall="${w.id}" onclick="event.preventDefault();event.stopPropagation()">Eliminar</button></span>
          </summary>
          <div class="wall-card-body">
            <div class="wall-form-section wall-primary-fields">
              <div class="wall-form-heading"><span class="step-number">1</span><div><h3>Identificación y tipo</h3><p>El tipo define la profundidad predeterminada de la estructura.</p></div></div>
              <div class="grid">
                <div class="field"><label>Nombre de pared</label><input aria-label="Nombre de pared" data-wall="${w.id}" data-field="name" value="${esc(w.name)}"></div>
                <div class="field"><label>Tipo de pared</label><select data-wall="${w.id}" data-field="wallType"><option value="perimeter" ${w.wallType === 'perimeter'?'selected':''}>Externa / perimetral</option><option value="internal" ${w.wallType === 'internal'?'selected':''}>Tabique interno</option></select><small>Profundidad predeterminada: ${sectionDepth} mm</small></div>
              </div>
            </div>
            <div class="wall-form-section">
              <div class="wall-form-heading"><span class="step-number">2</span><div><h3>Dimensiones</h3><p>Medidas en centímetros.</p></div></div>
              <div class="grid">
                <div class="field"><label>Largo de pared (cm)</label><input type="number" min="1" data-wall="${w.id}" data-field="width" value="${w.width}"></div>
                <div class="field"><label>Altura de pared (cm)</label><input type="number" min="1" data-wall="${w.id}" data-field="height" value="${w.height}"></div>
              </div>
              <details class="advanced-wall-settings"><summary>Profundidad personalizada (opcional)</summary><div class="field"><label>Profundidad distinta a la configurada (mm)</label><input type="number" min="20" max="1000" step="1" data-wall="${w.id}" data-field="depth" value="${w.depth??''}" placeholder="${sectionDepth}"><small>Dejá vacío para usar el perfil externo/interno de Configuración.</small></div></details>
            </div>
            <div class="wall-form-section">
              <div class="wall-form-heading"><span class="step-number">3</span><div><h3>Ambientes y revestimientos</h3><p>Opcional: identificá los espacios a ambos lados y asigná placas.</p></div></div>
              <div class="grid">
              <div class="field">
                <label>Nombre cara A (${faceAHint})</label>
                <input type="text" data-wall="${w.id}" data-field="nameA" value="${esc(w.nameA||'')}" placeholder="Ej: Living">
              </div>
              <div class="field">
                <label>Nombre cara B (${faceBHint})</label>
                <input type="text" data-wall="${w.id}" data-field="nameB" value="${esc(w.nameB||'')}" placeholder="Ej: Dormitorio">
              </div>
              </div>
              <p class="help">Los nombres de las caras aparecen en la planta y en los resultados.</p>
              <div class="wall-subcard">
              <strong>Revestimiento por cara</strong>
              <div class="grid">
                <div class="field"><label>Cara A</label><select data-wall="${w.id}" data-face="A">${faceSelectorOptions(w,'A')}</select></div>
                <div class="field"><label>Cara B</label><select data-wall="${w.id}" data-face="B">${faceSelectorOptions(w,'B')}</select></div>
              </div>
              <p class="help" style="margin:6px 0 0">En una pared perimetral, la cara A es la exterior y la cara B la interior por defecto. En una pared interna, ambas caras son interiores.</p>
              </div>
            </div>
            <div class="wall-form-section">
              <div class="wall-form-heading"><span class="step-number">4</span><div><h3>Ubicación en planta</h3><p>Coordenadas y orientación para dibujar los encuentros.</p></div></div>
              <div class="grid">
              <div class="field"><label>Coordenada inicial X (cm)</label><input type="number" step="1" data-wall="${w.id}" data-field="x" value="${w.x??0}"></div>
              <div class="field"><label>Coordenada inicial Y (cm)</label><input type="number" step="1" data-wall="${w.id}" data-field="y" value="${w.y??0}"></div>
              <div class="field">
                <label>Ángulo (°)</label>
                <input type="number" step="0.1" min="0" max="360" data-wall="${w.id}" data-field="angle" value="${w.angle??0}">
              </div>
              <div class="field">
                <label>Atajo rápido</label>
                <select data-wall="${w.id}" data-field="anglePreset">
                  <option value="">—</option>
                  <option value="0" ${(w.angle??0) === 0?'selected':''}>0° · Este (+X)</option>
                  <option value="90" ${(w.angle??0) === 90?'selected':''}>90° · Norte (+Y)</option>
                  <option value="180" ${(w.angle??0) === 180?'selected':''}>180° · Oeste (−X)</option>
                  <option value="270" ${(w.angle??0) === 270?'selected':''}>270° · Sur (−Y)</option>
                </select>
              </div>
              </div>
            </div>
            <div class="wall-form-section wall-opening-section">
              <div class="wall-form-heading"><span class="step-number">5</span><div><h3>Aberturas y frontón</h3><p>Configurá cada vano por separado y definí la forma del frontón.</p></div></div>
              <label class="toggle-row gable-toggle"><input type="checkbox" data-wall="${w.id}" data-field="gableEnabled" ${w.gableEnabled?'checked':''}> Incluir frontón sobre la solera superior</label>
              ${w.gableEnabled?gableFieldsMarkup(w):''}
              <p class="help">Se permiten ventanas dentro del frontón si el dintel queda bajo la pendiente.</p>
              <div class="opening-list-heading"><strong>Aberturas</strong><button class="primary btn-sm" data-add-opening="${w.id}">＋ Agregar abertura</button></div>
            <div id="openings-${w.id}"></div>
            </div>
            <div class="wall-preview-actions">
              <button type="button" class="btn-view-wall" data-view-wall="${w.id}">📐 Ver pared</button>
            </div>
            <div class="schematic-preview ${savedPreview ? '' : 'hidden'}" id="wall-preview-${w.id}">${savedPreview}</div>
          </div>
        </details>`;
      root.appendChild(el);
      const det = el.querySelector('details');
      det.addEventListener('toggle', () => { wallOpenState[w.id] = det.open; });
      const opRoot = el.querySelector('#openings-'+w.id);
      (w.openings || []).forEach((op, oi) => {
        const o = document.createElement('div'); o.className = 'opening';
        o.innerHTML = `<div class="opening-head"><strong>${op.type === 'door'?'🚪 Puerta':'🪟 Ventana'} ${oi+1}</strong><button class="danger small" data-remove-opening="${w.id}" data-index="${oi}">Quitar</button></div><div class="grid"><div class="field"><label>Tipo</label><select data-opening="${w.id}" data-index="${oi}" data-field="type"><option value="door" ${op.type === 'door'?'selected':''}>Puerta</option><option value="window" ${op.type === 'window'?'selected':''}>Ventana</option></select></div><div class="field"><label>Posición desde izquierda X (cm)</label><input type="number" min="0" data-opening="${w.id}" data-index="${oi}" data-field="x" value="${op.x}"></div><div class="field"><label>Ancho (cm)</label><input type="number" min="1" data-opening="${w.id}" data-index="${oi}" data-field="width" value="${op.width}"></div><div class="field"><label>Alto (cm)</label><input type="number" min="1" data-opening="${w.id}" data-index="${oi}" data-field="height" value="${op.height}"></div><div class="field ${op.type === 'door'?'hidden':''}"><label>Altura de antepecho (cm)</label><input type="number" min="0" data-opening="${w.id}" data-index="${oi}" data-field="sill" value="${op.sill||0}"></div><div class="field"><label>Capas del dintel</label><select data-opening="${w.id}" data-index="${oi}" data-field="headerLayers"><option value="" ${op.headerLayers===undefined?'selected':''}>Configuración general (${gHeaderLabel(project.settings?.headerLayers)})</option><option value="1" ${op.headerLayers===1?'selected':''}>Simple</option><option value="2" ${op.headerLayers===2?'selected':''}>Doble</option><option value="3" ${op.headerLayers===3?'selected':''}>Triple</option></select><small>Elegí una capa distinta para cada abertura.</small></div><div class="field"><label>Altura de canto del dintel (pulgadas)</label><input type="number" min="0.1" max="40" step="0.25" placeholder="Hereda sección de pared" data-opening="${w.id}" data-index="${oi}" data-field="headerDepthIn" value="${op.headerDepthIn??''}"></div><div class="field"><label>Jack studs por lado</label><select data-opening="${w.id}" data-index="${oi}" data-field="jackStuds"><option value="1" ${op.jackStuds === 1?'selected':''}>1</option><option value="2" ${op.jackStuds === 2?'selected':''}>2</option><option value="3" ${op.jackStuds === 3?'selected':''}>3</option></select></div></div>`;
        opRoot.appendChild(o);
      });
    });
    bindHoverListeners();
  }

  $('addWall').onclick = () => { pushUndoSnapshot('agregar pared', true); project.walls.push(makeWall('Pared '+(project.walls.length+1))); renderWalls(); renderPlan(); save(); updateUndoButton(); };

  $('wallList').addEventListener('change', e => {
    const t = e.target;
    if(t.dataset.face && t.dataset.wall){
      const w = project.walls.find(x => x.id === t.dataset.wall); if(!w) return;
      pushUndoSnapshot('cambiar revestimiento de cara', true);
      const side = t.dataset.face; const val = t.value;
      if(val === '__none') w.faces[side] = { kind:'none' };
      else if(val === '__default') w.faces[side] = { kind:'default' };
      else if(val.startsWith('plate:')) w.faces[side] = { kind:'plate', plateId:val.slice(6) };
      save(); return;
    }
    if(t.dataset.wall){
      const w = project.walls.find(x => x.id === t.dataset.wall);
      if(w){
        const field = t.dataset.field;
        if(field === 'gableEnabled'){
          pushUndoSnapshot('activar/desactivar frontón', true);
          w.gableEnabled = !!t.checked;
          if(w.gableEnabled){
            if(w.gableProfile==='custom'&&(+w.gableLeft||0)===0&&(+w.gableRight||0)===0){
              w.gableLeft=Math.max(20,Math.round(w.height*0.15));
              w.gableRight=Math.max(20,Math.round(w.height*0.15));
            }else if(w.gableProfile!=='custom'&&!(Number(w.gableRise)>0))w.gableRise=60;
          }
          renderWalls(); renderPlan(); save(); return;
        }
        if(field === 'gableProfile' || field === 'gableMeasureMode'){
          pushUndoSnapshot('cambiar configuración del frontón', true);
          w[field]=t.value;
          renderWalls(); renderPlan(); save(); return;
        }
        if(field === 'wallType'){ pushUndoSnapshot('cambiar tipo de pared', true); w.wallType = (t.value === 'internal'?'internal':'perimeter'); renderWalls(); renderPlan(); save(); return; }
        if(field === 'anglePreset'){
          const v = t.value;
          if(v !== ''){
            pushUndoSnapshot('cambiar ángulo', true);
            w.angle = +v;
            save(); renderWalls(); renderPlan();
          }
          return;
        }
        if(field === 'depth'){
          const value = t.value.trim();
          const depth = Number(value);
          if(value && (!Number.isFinite(depth) || depth < 20 || depth > 1000)){
            alert('La profundidad de sección debe estar entre 20 y 1000 mm, o dejala vacía para usar el valor general.');
            return;
          }
          if(field === 'gablePitch' && t.value.trim()===''){
            pushUndoSnapshot('usar pendiente predeterminada', true);
            delete w.gablePitch;
            save(); renderWalls(); renderPlan(); return;
          }
          pushUndoSnapshot('editar profundidad de pared', true);
          if(value) w.depth = depth;
          else delete w.depth;
          save(); renderWalls(); renderPlan();
          return;
        }
        pushUndoSnapshot(`editar ${field}`, false);
        if(field === 'nameA' || field === 'nameB'){
          w[field] = t.value;
          save();
          renderPlan();
          return;
        }
        if(field === 'name'){
          w.name = t.value;
          save();
          const det = t.closest('details'); const summary = det?.querySelector('.wall-summary-name'); if(summary) summary.textContent = '🧱 '+t.value;
          return;
        }
        if(field === 'angle'){
          let v = +t.value;
          if(!isFinite(v)) v = 0;
          v = ((v % 360) + 360) % 360;
          w.angle = Math.round(v*10)/10;
          save(); renderPlan();
          return;
        }
        w[field] = +t.value;
        save();
        if(field.startsWith('gable')) renderWalls();
        if(['x','y','width','height','gableLeft','gableRight','gableRise','gablePeakPosition','gableOverhangLeft','gableOverhangRight'].includes(field)) renderPlan();
      }
    }
    if(t.dataset.opening){
      const w = project.walls.find(x => x.id === t.dataset.opening), o = w?.openings[+t.dataset.index];
      if(o){
        const field = t.dataset.field;
        if(field === 'headerDepthIn'){
          const value = t.value.trim();
          const inches = Number(value);
          if(value && (!Number.isFinite(inches) || inches <= 0 || inches > 40)){
            alert('Ingresá una altura de canto entre 0,1 y 40 pulgadas, o dejala vacía para usar la profundidad de la pared.');
            return;
          }
          pushUndoSnapshot('editar altura de dintel', true);
          if(value) o.headerDepthIn = inches;
          else delete o.headerDepthIn;
        }else if(field === 'headerLayers'){
          const value = t.value === '' ? undefined : Number(t.value);
          if(value !== undefined && ![1,2,3].includes(value)){
            alert('Elegí dintel simple, doble o triple.');
            return;
          }
          pushUndoSnapshot('editar capas de dintel', true);
          if(value === undefined) delete o.headerLayers;
          else o.headerLayers = value;
        }else{
          pushUndoSnapshot('editar abertura', false);
          if(field === 'jackStuds') o.jackStuds = +t.value;
          else { o[field] = field === 'type' ? t.value : +t.value; if(field === 'type' && o.type === 'door') o.sill = 0; }
        }
        renderWalls(); renderPlan(); save();
      }
    }
  });

  $('wallList').addEventListener('click', e => {
    const viewBtn = e.target.closest('[data-view-wall]');
    if(viewBtn){
      const wallId = viewBtn.dataset.viewWall;
      const w = project.walls.find(x => x.id === wallId);
      const box = $('wall-preview-' + wallId);
      if(w && box){
        const html = renderWallPreviewHTML(w);
        wallPreviewHtml[wallId] = html;
        box.innerHTML = html;
        box.classList.remove('hidden');
        ensureTooltip();
        box.scrollIntoView({ behavior:'smooth', block:'nearest' });
      }
      return;
    }

    const closeBtn = e.target.closest('[data-close-preview]');
    if(closeBtn){
      const wallId = closeBtn.dataset.closePreview;
      delete wallPreviewHtml[wallId];
      const box = $('wall-preview-' + wallId);
      if(box){
        box.innerHTML = '';
        box.classList.add('hidden');
      }
      return;
    }

    const duplicateBtn=e.target.closest('[data-duplicate-wall]');
    if(duplicateBtn){
      const source=project.walls.find(w=>w.id===duplicateBtn.dataset.duplicateWall);
      if(!source)return;
      pushUndoSnapshot('duplicar pared',true);
      const copy=JSON.parse(JSON.stringify(source));
      copy.id='w'+uid++;
      copy.name=(source.name||'Pared')+' (copia)';
      copy.x=Number(source.x||0)+20; copy.y=Number(source.y||0)+20;
      project.walls.push(copy); wallOpenState[copy.id]=true;
      save(); renderWalls(); renderPlan(); updateUndoButton();
      return;
    }
    const t = e.target;
    if(t.dataset.removeWall){ if(project.walls.length < 2){ alert('El proyecto debe tener al menos una pared.'); return; } pushUndoSnapshot('eliminar pared', true); project.walls = project.walls.filter(w => w.id !== t.dataset.removeWall); delete wallOpenState[t.dataset.removeWall]; delete wallPieceFilters[t.dataset.removeWall]; delete wallPreviewHtml[t.dataset.removeWall]; renderWalls(); renderPlan(); save(); updateUndoButton(); }
    if(t.dataset.addOpening){ pushUndoSnapshot('agregar abertura', true); const w = project.walls.find(x => x.id === t.dataset.addOpening); w.openings.push({ type:'window', x:80, width:100, height:100, sill:90, jackStuds:1 }); renderWalls(); renderPlan(); save(); }
    if(t.dataset.removeOpening !== undefined){ pushUndoSnapshot('eliminar abertura', true); const w = project.walls.find(x => x.id === t.dataset.removeOpening); w.openings.splice(+t.dataset.index, 1); renderWalls(); renderPlan(); save(); }
  });

  ['spacing','face','externalDepth','internalDepth','topLayers','headerLayers','sillLayers','blocking','blockingSpacing','gablePitch','gableStudSpacing','gableRafterLayers','kerf','waste','stockLengths','cornerLType','cornerTType','bottomPlateInterrupted','plateWaste','clientName','clientDoc','clientPhone','clientEmail','clientAddress','clientCity','clientQuoteNumber','clientNotes'].forEach(id => {
    const el = $(id); if(!el) return;
    el.addEventListener('change', () => { pushUndoSnapshot(`editar ${id}`, false); save(); if(id === 'face' || id === 'externalDepth' || id === 'internalDepth' || id === 'gablePitch' || id === 'gableStudSpacing' || id === 'gableRafterLayers'){ renderWalls(); renderPlan(); } else if(id === 'headerLayers'){ renderWalls(); } });
  });

  $('showDims').addEventListener('change', () => { prefs.showDims = $('showDims').checked; savePrefs(); renderPlan(); });
  $('showNames').addEventListener('change', () => { prefs.showNames = $('showNames').checked; savePrefs(); renderPlan(); });
  $('refreshPlan').addEventListener('click', () => renderPlan());

  document.addEventListener('change', e => {
    if(e.target && e.target.id === 'showWallDims'){
      prefs.showWallDims = e.target.checked;
      savePrefs();
      if(last) renderResults(last);
    }
  });

  function updateFabVisibility(activePanel){ const fab = $('addWall'); if(!fab) return; fab.classList.toggle('hidden', activePanel !== 'walls'); }

  function getPlanContext(){
    const walls = project.walls;
    if(!walls.length) return null;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    walls.forEach(w => {
      const x = safeNum(w.x,0), y = safeNum(w.y,0), width = Math.max(1, safeNum(w.width,1)), angle = safeNum(w.angle,0);
      const rad = angle*Math.PI/180;
      const p0 = { x, y };
      const p1 = { x:x + width*Math.cos(rad), y:y + width*Math.sin(rad) };
      [p0, p1].forEach(p => {
        if(p.x < minX) minX = p.x;
        if(p.x > maxX) maxX = p.x;
        if(p.y < minY) minY = p.y;
        if(p.y > maxY) maxY = p.y;
      });
    });
    if(!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minY) || !Number.isFinite(maxY)){
      minX = 0; maxX = 100; minY = 0; maxY = 100;
    }
    minX -= 70; maxX += 70; minY -= 70; maxY += 70;
    const spanX = Math.max(100, maxX-minX); const spanY = Math.max(100, maxY-minY);
    const scale = Math.min(760/spanX, 520/spanY);
    const pad = 36;
    return { walls, minX, maxX, minY, maxY, spanX, spanY, scale, pad };
  }

  function screenToWorld(clientX, clientY){
    const ctx = getPlanContext(); if(!ctx) return null;
    const root = $('planDrawing'); if(!root) return null;
    const svg = root.querySelector('svg'); if(!svg) return null;
    const rect = svg.getBoundingClientRect();
    if(rect.width === 0 || rect.height === 0) return null;
    const vb = svg.viewBox.baseVal;
    const fit = Math.min(rect.width / vb.width, rect.height / vb.height);
    if(!Number.isFinite(fit) || fit <= 0) return null;
    const offsetX = (rect.width - vb.width*fit)/2;
    const offsetY = (rect.height - vb.height*fit)/2;
    // El rectángulo ya refleja el zoom y el paneo CSS; no volver a dividir por zoom.
    const vx = (clientX - rect.left - offsetX) / fit;
    const vy = (clientY - rect.top - offsetY) / fit;
    const cx = vb.width/2;
    const cy = vb.height/2;
    const dx = vx - cx; const dy = vy - cy;
    const rad = -(viewState.rot || 0) * Math.PI/180;
    const rx = dx*Math.cos(rad) - dy*Math.sin(rad);
    const ry = dx*Math.sin(rad) + dy*Math.cos(rad);
    const sx = rx + cx; const sy = ry + cy;
    const wx = (sx - ctx.pad)/ctx.scale + ctx.minX;
    const wy = ctx.maxY - (sy - ctx.pad)/ctx.scale;
    return { x: wx, y: wy, sx, sy };
  }

  function snapPoint(worldPt, tolWorld, excludeWallId){
    const tol=tolWorld||15;
    let best=null,bestDist=tol;
    project.walls.forEach(w=>{
      if(excludeWallId && w.id===excludeWallId)return;
      const x=safeNum(w.x,0),y=safeNum(w.y,0),width=Math.max(1,safeNum(w.width,1)),angle=safeNum(w.angle,0);
      const rad=angle*Math.PI/180,ux=Math.cos(rad),uy=Math.sin(rad);
      const p0={x,y},p1={x:x+width*ux,y:y+width*uy};
      [p0,p1].forEach(p=>{
        const d=Math.hypot(p.x-worldPt.x,p.y-worldPt.y);
        if(d<bestDist){bestDist=d;best={x:p.x,y:p.y,kind:'end',wallId:w.id};}
      });
      // También permite conectar una pared nueva o un extremo a mitad de otra pared (encuentro T).
      const t=Math.max(0,Math.min(1,((worldPt.x-p0.x)*ux+(worldPt.y-p0.y)*uy)/width));
      if(t>0.02&&t<0.98){
        const q={x:p0.x+t*width*ux,y:p0.y+t*width*uy};
        const d=Math.hypot(q.x-worldPt.x,q.y-worldPt.y);
        if(d<bestDist){bestDist=d;best={x:q.x,y:q.y,kind:'segment',wallId:w.id};}
      }
    });
    if(!best){
      const gx=Math.round(worldPt.x/10)*10,gy=Math.round(worldPt.y/10)*10;
      const d=Math.hypot(gx-worldPt.x,gy-worldPt.y);
      if(d<tol)best={x:gx,y:gy,kind:'grid'};
    }
    return best;
  }

  function renderPlan(){
    const root = $('planDrawing'); if(!root) return;

    if(!Number.isFinite(viewState.rot)) viewState.rot = 0;
    if(!Number.isFinite(viewState.zoom) || viewState.zoom <= 0) viewState.zoom = 1;
    if(!Number.isFinite(viewState.panX)) viewState.panX = 0;
    if(!Number.isFinite(viewState.panY)) viewState.panY = 0;
    viewState.rot = ((viewState.rot % 360) + 360) % 360;

    const walls = project.walls || [];
    if(!walls.length){ root.innerHTML = '<div class="empty">No hay paredes.</div>'; return; }

    const safeWalls = walls.map(w => ({
      ...w,
      x: safeNum(w.x, 0),
      y: safeNum(w.y, 0),
      width: Math.max(1, safeNum(w.width, 1)),
      height: Math.max(1, safeNum(w.height, 240)),
      angle: ((safeNum(w.angle, 0) % 360) + 360) % 360,
      depth: configuredWallDepth(w),
      gableLeft: safeNum(w.gableLeft, 0),
      gableRight: safeNum(w.gableRight, 0),
      openings: Array.isArray(w.openings) ? w.openings : []
    }));

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    safeWalls.forEach(w => {
      const a = Math.cos(w.angle*Math.PI/180), b = Math.sin(w.angle*Math.PI/180);
      const p0 = { x:w.x, y:w.y };
      const p1 = { x:w.x + w.width*a, y:w.y + w.width*b };
      [p0, p1].forEach(p => {
        if(p.x < minX) minX = p.x;
        if(p.x > maxX) maxX = p.x;
        if(p.y < minY) minY = p.y;
        if(p.y > maxY) maxY = p.y;
      });
    });
    if(!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minY) || !Number.isFinite(maxY)){
      minX = 0; maxX = 100; minY = 0; maxY = 100;
    }
    minX -= 70; maxX += 70; minY -= 70; maxY += 70;

    const showDims = $('showDims')?.checked !== false;
    const showNames = $('showNames')?.checked !== false;

    const spanX = Math.max(100, maxX - minX);
    const spanY = Math.max(100, maxY - minY);
    const scale = Math.min(760/spanX, 520/spanY);
    if(!Number.isFinite(scale) || scale <= 0){
      root.innerHTML = '<div class="alert">No se pudo calcular la escala de la planta. Revisá que las paredes tengan medidas válidas.</div>';
      return;
    }
    const pad = 36;
    const W = spanX * scale;
    const H = spanY * scale;
    const compassSpace = 110;
    const svgW = W + pad*2 + compassSpace;
    const svgH = H + pad*2;
    if(!Number.isFinite(svgW) || !Number.isFinite(svgH) || svgW <= 0 || svgH <= 0){
      root.innerHTML = '<div class="alert">Dimensiones de la planta inválidas.</div>';
      return;
    }
    const pt = p => ({ x: pad + (safeNum(p.x,0) - minX) * scale, y: pad + (maxY - safeNum(p.y,0)) * scale });
    const mids = safeWalls.map(w => {
      const e0 = pt({ x:w.x, y:w.y });
      const rad = w.angle*Math.PI/180;
      const e1 = pt({ x:w.x + w.width*Math.cos(rad), y:w.y + w.width*Math.sin(rad) });
      return { x:(e0.x+e1.x)/2, y:(e0.y+e1.y)/2 };
    });
    const centroid = {
      x: mids.reduce((s,m)=>s+m.x,0) / Math.max(1, mids.length),
      y: mids.reduce((s,m)=>s+m.y,0) / Math.max(1, mids.length)
    };

    let html = `<div class="plan-tools no-print">
      <span class="plan-tools-label">Herramientas:</span>
      <button type="button" id="planModeSelect" class="${planMode.current==='select'?'active':''}">🖐 Seleccionar</button>
      <button type="button" id="planModeMove" class="${planMode.current==='move'?'active':''}">✥ Mover extremos</button>
      <button type="button" id="planModeDraw" class="${planMode.current==='draw'?'active':''}">✏️ Dibujar pared</button>
      <button type="button" id="planResetView" style="margin-left:auto">↺ Reset vista</button>
    </div>`;
    html += `<div class="plan-zoom-wrap"><div class="plan-zoom-inner" id="planZoomInner">`;
    html += `<svg viewBox="0 0 ${svgW} ${svgH}" width="100%" height="${svgH}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" style="display:block">`;
    html += `<rect x="${pad}" y="${pad}" width="${W}" height="${H}" fill="none" stroke="var(--line)" stroke-dasharray="4 4"/>`;
    html += `<g transform="rotate(${viewState.rot} ${svgW/2} ${svgH/2})">`;

    safeWalls.forEach(w => {
      const th = Math.max(5, w.depth/10 * scale);
      const rad = w.angle*Math.PI/180;
      const ux = Math.cos(rad), uy = Math.sin(rad);
      const p0 = { x:w.x, y:w.y };
      const p1 = { x:w.x + w.width*ux, y:w.y + w.width*uy };
      const a = pt(p0), b = pt(p1);
      const sortedOps = [...w.openings].sort((p,q) => safeNum(p.x,0) - safeNum(q.x,0));
      const mx = (p0.x + p1.x)/2, my = (p0.y + p1.y)/2;
      const vpx = -uy, vpy = ux;
      const dot = (mx - centroid.x)*vpx + (my - centroid.y)*vpy;
      const sign = dot >= 0 ? 1 : -1;
      const vx = sign*vpx, vy = sign*vpy;

      html += `<g class="wall-group" data-wall-id="${w.id}">`;
      html += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#8b6848" stroke-width="${th}" stroke-linecap="square"/>`;
      html += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#f1d7a5" stroke-width="1.5"/>`;
      sortedOps.forEach(op => {
        const ox = safeNum(op.x, 0);
        const ow = Math.max(1, safeNum(op.width, 1));
        const os = pt({ x:w.x + ox*ux, y:w.y + ox*uy });
        const oe = pt({ x:w.x + (ox+ow)*ux, y:w.y + (ox+ow)*uy });
        const color = op.type === 'door' ? '#3d6a8a' : '#3a8a86';
        html += `<line x1="${os.x}" y1="${os.y}" x2="${oe.x}" y2="${oe.y}" stroke="#fff" stroke-width="${th+1}" stroke-linecap="butt"/>`;
        html += `<line x1="${os.x}" y1="${os.y}" x2="${oe.x}" y2="${oe.y}" stroke="${color}" stroke-width="2.5" stroke-linecap="butt"/>`;
        if(showDims){
          const label= `${op.type === 'door'?'P':'V'} ${ow.toFixed(0)}`;
          const lx=(os.x+oe.x)/2 + vx*(th/2+9);
          const ly=(os.y+oe.y)/2 - vy*(th/2+9);
          html += `<text class="opening-plan-label" x="${lx}" y="${ly}" text-anchor="middle">${label}</text>`;
        }
      });

      if(showNames){
        const wallMid = pt({ x:w.x + ux*w.width/2, y:w.y + uy*w.width/2 });
        let textAngle = Math.atan2(b.y-a.y, b.x-a.x)*180/Math.PI;
        if(!Number.isFinite(textAngle)) textAngle = 0;
        if(textAngle > 90) textAngle -= 180;
        if(textAngle < -90) textAngle += 180;
        const nameA = (w.nameA||'').trim();
        const nameB = (w.nameB||'').trim();
        if(nameA || nameB){
          const offset = th/2 + 11;
          const sinT = Math.sin(rad), cosT = Math.cos(rad);
          if(nameA){
            const ax = wallMid.x + offset*( sinT);
            const ay = wallMid.y + offset*(-cosT);
            const labelW = Math.max(24, nameA.length * 5.5 + 8);
            html += `<g transform="rotate(${textAngle} ${ax} ${ay})">`;
            html += `<rect class="wall-face-label-bg" x="${ax-labelW/2}" y="${ay-7}" width="${labelW}" height="13" rx="3"/>`;
            html += `<text class="wall-face-label" x="${ax}" y="${ay+1}" text-anchor="middle">${esc(nameA)}</text>`;
            html += `</g>`;
          }
          if(nameB){
            const bx = wallMid.x + offset*(-sinT);
            const by = wallMid.y + offset*( cosT);
            const labelW = Math.max(24, nameB.length * 5.5 + 8);
            html += `<g transform="rotate(${textAngle} ${bx} ${by})">`;
            html += `<rect class="wall-face-label-bg" x="${bx-labelW/2}" y="${by-7}" width="${labelW}" height="13" rx="3"/>`;
            html += `<text class="wall-face-label" x="${bx}" y="${by+1}" text-anchor="middle">${esc(nameB)}</text>`;
            html += `</g>`;
          }
        } else {
          const nameOffset = -(th/2 + 10);
          const nx = wallMid.x + nameOffset*vx;
          const ny = wallMid.y - nameOffset*vy;
          const labelText = esc(w.name);
          const labelWidth = Math.max(30, labelText.length * 6);
          html += `<rect x="${nx-labelWidth/2}" y="${ny-9}" width="${labelWidth}" height="14" fill="#ffffffcc" stroke="#315b46" stroke-width="0.5" rx="3" transform="rotate(${textAngle} ${nx} ${ny})"/>`;
          html += `<text x="${nx}" y="${ny+2}" text-anchor="middle" font-size="10" font-weight="700" fill="#315b46" transform="rotate(${textAngle} ${nx} ${ny})">${labelText}</text>`;
        }
      }

      if(showDims){
        const marksRaw = [0];
        sortedOps.forEach(op => { marksRaw.push(safeNum(op.x,0)); marksRaw.push(safeNum(op.x,0) + Math.max(1, safeNum(op.width,1))); });
        marksRaw.push(w.width);
        const marks = [];
        for(const m of marksRaw){ if(!marks.length || m - marks[marks.length-1] > 0.01) marks.push(m); }
        const wallMarksScreen = marks.map(d => pt({ x:w.x + ux*d, y:w.y + uy*d }));
        const dimOffset = 28;
        const dimMarksScreen = wallMarksScreen.map(p => ({ x:p.x + dimOffset*vx, y:p.y - dimOffset*vy }));
        for(let i=0; i<wallMarksScreen.length; i++){
          html += `<line x1="${wallMarksScreen[i].x}" y1="${wallMarksScreen[i].y}" x2="${dimMarksScreen[i].x}" y2="${dimMarksScreen[i].y}" stroke="#a0a8a0" stroke-width="0.5" stroke-dasharray="2,2"/>`;
        }
        for(let i=0; i<dimMarksScreen.length-1; i++){
          html += `<line x1="${dimMarksScreen[i].x}" y1="${dimMarksScreen[i].y}" x2="${dimMarksScreen[i+1].x}" y2="${dimMarksScreen[i+1].y}" stroke="#68766d" stroke-width="1"/>`;
        }
        for(let i=0; i<dimMarksScreen.length; i++){
          const p = dimMarksScreen[i];
          const tx = uy, ty = ux;
          html += `<line x1="${p.x-4*tx}" y1="${p.y-4*ty}" x2="${p.x+4*tx}" y2="${p.y+4*ty}" stroke="#68766d" stroke-width="1"/>`;
        }
        let textAngle = Math.atan2(b.y-a.y, b.x-a.x)*180/Math.PI;
        if(!Number.isFinite(textAngle)) textAngle = 0;
        if(textAngle > 90) textAngle -= 180;
        if(textAngle < -90) textAngle += 180;
        for(let i=0; i<marks.length-1; i++){
          const segLen = marks[i+1] - marks[i];
          if(segLen < 0.01) continue;
          const segScreen = Math.hypot(dimMarksScreen[i+1].x-dimMarksScreen[i].x, dimMarksScreen[i+1].y-dimMarksScreen[i].y);
          if(segScreen < 14) continue;
          const pMidX = (dimMarksScreen[i].x + dimMarksScreen[i+1].x)/2;
          const pMidY = (dimMarksScreen[i].y + dimMarksScreen[i+1].y)/2;
          const tx = pMidX + 9*vx, ty = pMidY - 9*vy;
          html += `<text x="${tx}" y="${ty}" text-anchor="middle" font-size="10" fill="#68766d" transform="rotate(${textAngle} ${tx} ${ty})">${segLen.toFixed(0)}</text>`;
        }

        const totalOffset = dimOffset + 22;
        const extension = 8;
        const tickHalf = 5;
        const tStart = { x:a.x + totalOffset*vx, y:a.y - totalOffset*vy };
        const tEnd   = { x:b.x + totalOffset*vx, y:b.y - totalOffset*vy };
        const refStartExt = { x:tStart.x + extension*vx, y:tStart.y - extension*vy };
        const refEndExt   = { x:tEnd.x   + extension*vx, y:tEnd.y   - extension*vy };
        html += `<line x1="${a.x}" y1="${a.y}" x2="${refStartExt.x}" y2="${refStartExt.y}" stroke="#a0a8a0" stroke-width="0.5" stroke-dasharray="2,2"/>`;
        html += `<line x1="${b.x}" y1="${b.y}" x2="${refEndExt.x}"   y2="${refEndExt.y}"   stroke="#a0a8a0" stroke-width="0.5" stroke-dasharray="2,2"/>`;
        html += `<line x1="${tStart.x}" y1="${tStart.y}" x2="${tEnd.x}" y2="${tEnd.y}" stroke="#315b46" stroke-width="1.2"/>`;
        html += `<line x1="${tStart.x - tickHalf*vx}" y1="${tStart.y + tickHalf*vy}" x2="${tStart.x + tickHalf*vx}" y2="${tStart.y - tickHalf*vy}" stroke="#315b46" stroke-width="1.2"/>`;
        html += `<line x1="${tEnd.x   - tickHalf*vx}" y1="${tEnd.y   + tickHalf*vy}" x2="${tEnd.x   + tickHalf*vx}" y2="${tEnd.y   - tickHalf*vy}" stroke="#315b46" stroke-width="1.2"/>`;
        const midTotal = { x:(tStart.x+tEnd.x)/2, y:(tStart.y+tEnd.y)/2 };
        const labelText = `L=${w.width.toFixed(0)}`;
        const labelW = Math.max(28, labelText.length * 6 + 8);
        html += `<g transform="rotate(${textAngle} ${midTotal.x} ${midTotal.y})">`;
        html += `<rect x="${midTotal.x - labelW/2}" y="${midTotal.y - 8}" width="${labelW}" height="13" fill="#ffffffdd" stroke="#315b46" stroke-width="0.5" rx="2"/>`;
        html += `<text x="${midTotal.x}" y="${midTotal.y + 2}" text-anchor="middle" font-size="10" font-weight="700" fill="#315b46">${labelText}</text>`;
        html += `</g>`;
      }

      if(planMode.current === 'move'){
        html += `<circle class="plan-handle" data-handle-wall="${w.id}" data-handle-end="0" cx="${a.x}" cy="${a.y}" r="7"/>`;
        html += `<circle class="plan-handle" data-handle-wall="${w.id}" data-handle-end="1" cx="${b.x}" cy="${b.y}" r="7"/>`;
      }

      html += `<circle cx="${a.x}" cy="${a.y}" r="3" fill="#315b46"/>`;
      html += `<circle cx="${b.x}" cy="${b.y}" r="3" fill="#315b46"/>`;
      html += `</g>`;
    });

    const joints = WFEngine.detectJunctions(safeWalls, Math.max(3, (safeNum($('face')?.value,38)||38)/10));
    joints.forEach(j => { const q = pt(j); html += `<circle cx="${q.x}" cy="${q.y}" r="7" fill="${j.type === 'L'?'#2d8b57':'#d39c46'}" stroke="white" stroke-width="2"/>`; });

    html += `</g>`;

    const compassCX = pad + W + 60;
    const compassCY = pad + 55;
    const compassR = 34;
    const needleRot = viewState.rot || 0;
    html += `<g class="compass-btn" id="compassBtn">`;
    html += `<circle class="compass-ring" cx="${compassCX}" cy="${compassCY}" r="${compassR}"/>`;
    html += `<circle cx="${compassCX}" cy="${compassCY}" r="${compassR-4}" fill="none" stroke="#d9e1d9" stroke-width="0.6"/>`;
    html += `<g transform="rotate(${needleRot} ${compassCX} ${compassCY})">`;
    html += `<polygon points="${compassCX},${compassCY-compassR+5} ${compassCX-7},${compassCY} ${compassCX+7},${compassCY}" fill="#c0392b"/>`;
    html += `<polygon points="${compassCX},${compassCY+compassR-5} ${compassCX-7},${compassCY} ${compassCX+7},${compassCY}" fill="#68766d" opacity="0.5"/>`;
    html += `<line x1="${compassCX}" y1="${compassCY-compassR+4}" x2="${compassCX}" y2="${compassCY+compassR-4}" stroke="#68766d" stroke-width="0.8"/>`;
    html += `<text x="${compassCX}" y="${compassCY-compassR-8}" text-anchor="middle" font-size="13" font-weight="700" fill="#c0392b">N</text>`;
    html += `<text x="${compassCX}" y="${compassCY+compassR+16}" text-anchor="middle" font-size="12" fill="#68766d">S</text>`;
    html += `<text x="${compassCX+compassR+8}" y="${compassCY+4}" text-anchor="start" font-size="12" fill="#68766d">E</text>`;
    html += `<text x="${compassCX-compassR-8}" y="${compassCY+4}" text-anchor="end" font-size="12" fill="#68766d">O</text>`;
    html += `</g>`;
    html += `<text x="${compassCX}" y="${compassCY+compassR+30}" text-anchor="middle" font-size="10" font-weight="700" fill="#68766d">${viewState.rot||0}°</text>`;
    html += `<title>Girar la planta 90° (clic) · actual ${viewState.rot||0}°</title>`;
    html += `</g>`;

    html += `<g id="planPreview"></g>`;
    html += `</svg>`;
    html += `</div>`;
    html += `<div class="plan-zoom-badge" id="planZoomBadge">${Math.round(viewState.zoom*100)}%</div>`;
    html += `</div>`;

    root.innerHTML = html;

    const inner = $('planZoomInner');
    if(inner){
      inner.style.transform = `translate(${viewState.panX}px, ${viewState.panY}px) scale(${viewState.zoom})`;
    }

    $('planSummary').textContent = `${safeWalls.length} pared(es) ubicadas · ${joints.length} encuentro(s) detectado(s)${showDims?' · cotas activas':' · cotas ocultas'}${showNames?' · nombres visibles':' · nombres ocultos'} · tolerancia ${Math.max(3,(safeNum($('face')?.value,38)||38)/10).toFixed(1)} cm · vista ${viewState.rot}° · zoom ${Math.round(viewState.zoom*100)}%`;
    $('junctionList').innerHTML = joints.length ?
      `<h3>Encuentros detectados</h3><ul>${joints.map(j => `<li><b>Encuentro ${j.type}</b>: ${esc(j.a.name)} con ${esc(j.b.name)} · coordenada (${safeNum(j.x,0).toFixed(1)}, ${safeNum(j.y,0).toFixed(1)}) cm</li>`).join('')}</ul><div class="alert">Los encuentros L y T se detectan y se agregan piezas de referencia en coordenadas locales. La unión física, fijaciones y continuidad deben validarse con el detalle constructivo y cálculo profesional.</div>`
      : '<p class="muted">No se detectaron encuentros. Para unir dos paredes, hacé coincidir el extremo de una con el extremo de la otra (L) o con un punto intermedio (T).</p>';

    const showFaceCols = showNames;
    const openingRows=safeWalls.flatMap(w=>(w.openings||[]).map((o,i)=>`<tr><td>${esc(w.name)}</td><td>${o.type==='door'?'Puerta':'Ventana'} ${i+1}</td><td>${Number(o.x||0).toFixed(1)} cm</td><td>${Number(o.width||0).toFixed(1)} × ${Number(o.height||0).toFixed(1)} cm</td><td>${o.type==='door'?'—':Number(o.sill||0).toFixed(1)+' cm'}</td><td>${(Number(o.x||0)+Number(o.width||0)).toFixed(1)} cm</td><td>${(Number(o.headerDepthIn)||w.depth/25.4).toFixed(2)} in</td></tr>`)).join('');
    $('planWallList').innerHTML = `<div class="card"><h3>Posición de paredes</h3><div class="table-wrap"><table><thead><tr>${showNames?'<th>Pared</th>':''}${showFaceCols?'<th>Cara A</th><th>Cara B</th>':''}<th>Inicio X</th><th>Inicio Y</th><th>Final X</th><th>Final Y</th><th>Largo</th><th>Altura</th><th>Sección (mm)</th><th>Ángulo</th><th>Tipo</th><th>Frontón</th></tr></thead><tbody>${safeWalls.map(w => { const rad = w.angle*Math.PI/180; const fx = w.x + w.width*Math.cos(rad); const fy = w.y + w.width*Math.sin(rad); const typeTxt = w.wallType === 'internal'?'Interna':'Perimetral'; return `<tr>${showNames?'<td>'+esc(w.name)+'</td>':''}${showFaceCols?`<td>${w.nameA?esc(w.nameA):'<span class="muted">—</span>'}</td><td>${w.nameB?esc(w.nameB):'<span class="muted">—</span>'}</td>`:''}<td>${w.x.toFixed(1)}</td><td>${w.y.toFixed(1)}</td><td>${fx.toFixed(1)}</td><td>${fy.toFixed(1)}</td><td>${w.width.toFixed(1)} cm</td><td>${w.height.toFixed(1)} cm</td><td>${safeNum($('face')?.value,38)}×${w.depth} mm</td><td>${w.angle.toFixed(1)}°</td><td>${typeTxt}</td><td>${WFEngine.hasGable(w)?gableLabel(w):'—'}</td></tr>`; }).join('')}</tbody></table></div>${openingRows?`<h3 style="margin-top:18px">Aberturas y cotas</h3><div class="table-wrap"><table><thead><tr><th>Pared</th><th>Tipo</th><th>Inicio desde pared</th><th>Ancho × alto</th><th>Antepecho</th><th>Final</th><th>Dintel de canto</th></tr></thead><tbody>${openingRows}</tbody></table></div>`:'<p class="muted">No hay aberturas cargadas.</p>'}</div>`;

    bindHoverListeners();
    bindPlanInteractions();
    setupPlanZoom();
  }

  function bindPlanInteractions(){
    const bSel = $('planModeSelect');
    const bMove = $('planModeMove');
    const bDraw = $('planModeDraw');
    const bReset = $('planResetView');
    if(bSel) bSel.onclick = () => { planMode.current='select'; renderPlan(); };
    if(bMove) bMove.onclick = () => { planMode.current='move'; renderPlan(); };
    if(bDraw) bDraw.onclick = () => { planMode.current='draw'; renderPlan(); };
    if(bReset) bReset.onclick = () => { viewState.rot=0; viewState.zoom=1; viewState.panX=0; viewState.panY=0; renderPlan(); };

    const compass = $('compassBtn');
    if(compass) compass.onclick = () => {
      viewState.rot = ((viewState.rot || 0) + 90) % 360;
      renderPlan();
    };

    const svg = $('planDrawing')?.querySelector('svg');
    if(!svg) return;

    svg.querySelectorAll('.plan-handle').forEach(h => {
      h.addEventListener('pointerdown', e => {
        e.preventDefault(); e.stopPropagation();
        startPlanDrag(e, h.dataset.handleWall, Number(h.dataset.handleEnd));
      });
    });

    if(planMode.current === 'draw'){
      svg.addEventListener('pointerdown', e => {
        if(e.target.closest('.plan-handle')) return;
        if(e.target.closest('#compassBtn')) return;
        startPlanDraw(e);
      });
    }

    document.body.classList.toggle('plan-drawing-mode', planMode.current === 'draw');
    document.body.classList.toggle('plan-move-mode', planMode.current === 'move');
  }

  function startPlanDrag(evt, wallId, end){
    const w = project.walls.find(x => x.id === wallId); if(!w) return;
    planMode.dragging = true;
    planHistory.drag = { wallId, end, moved: false };
    pushUndoSnapshot('mover extremo de pared', true);
    document.body.classList.add('plan-dragging');

    const onMove = e => {
      const p = screenToWorld(e.clientX, e.clientY); if(!p) return;
      const snap = snapPoint({ x:p.x, y:p.y }, 15, wallId);
      let tx = snap ? snap.x : p.x;
      let ty = snap ? snap.y : p.y;

      if(e.shiftKey){
        const other = end === 0
          ? { x:(Number(w.x)||0)+w.width*Math.cos((w.angle||0)*Math.PI/180), y:(Number(w.y)||0)+w.width*Math.sin((w.angle||0)*Math.PI/180) }
          : { x:Number(w.x)||0, y:Number(w.y)||0 };
        const dx = tx - other.x, dy = ty - other.y;
        const ang = Math.atan2(dy, dx) * 180/Math.PI;
        const snapped = Math.round(ang/15)*15;
        const rad2 = snapped*Math.PI/180;
        const len = Math.hypot(dx, dy);
        tx = other.x + len*Math.cos(rad2);
        ty = other.y + len*Math.sin(rad2);
      }

      if(end === 0){
        const endPt = { x:(Number(w.x)||0)+w.width*Math.cos((w.angle||0)*Math.PI/180), y:(Number(w.y)||0)+w.width*Math.sin((w.angle||0)*Math.PI/180) };
        const newWidth = Math.hypot(endPt.x - tx, endPt.y - ty);
        if(newWidth < 5) return;
        const newAngle = Math.atan2(endPt.y - ty, endPt.x - tx) * 180/Math.PI;
        w.x = Math.round(tx*10)/10; w.y = Math.round(ty*10)/10;
        w.width = Math.round(newWidth*10)/10;
        w.angle = Math.round((((newAngle % 360) + 360) % 360)*10)/10;
      } else {
        const startPt = { x:Number(w.x)||0, y:Number(w.y)||0 };
        const newWidth = Math.hypot(tx - startPt.x, ty - startPt.y);
        if(newWidth < 5) return;
        const newAngle = Math.atan2(ty - startPt.y, tx - startPt.x) * 180/Math.PI;
        w.width = Math.round(newWidth*10)/10;
        w.angle = Math.round((((newAngle % 360) + 360) % 360)*10)/10;
      }
      planHistory.drag.moved = true;
      renderPlan();
    };

    const onUp = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.body.classList.remove('plan-dragging');
      planMode.dragging = false;
      if(planHistory.drag?.moved){ save(); renderWalls(); }
      planHistory.drag = null;
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
  }

  function startPlanDraw(evt){
    const p = screenToWorld(evt.clientX, evt.clientY); if(!p) return;
    const ctx = getPlanContext(); if(!ctx) return;

    const start = snapPoint({ x:p.x, y:p.y }, 15) || { x:p.x, y:p.y, kind:'free' };
    planHistory.drawStart = { x:start.x, y:start.y };
    planMode.drawing = true;

    const preview = $('planPreview');
    const drawPreview = (worldEnd) => {
      if(!preview) return;
      const ptA = { x:ctx.pad+(start.x-ctx.minX)*ctx.scale, y:ctx.pad+(ctx.maxY-start.y)*ctx.scale };
      const ptB = { x:ctx.pad+(worldEnd.x-ctx.minX)*ctx.scale, y:ctx.pad+(ctx.maxY-worldEnd.y)*ctx.scale };
      const len = Math.hypot(worldEnd.x-start.x, worldEnd.y-start.y);
      const ang = Math.atan2(worldEnd.y-start.y, worldEnd.x-start.x)*180/Math.PI;
      const normAng = ((ang % 360) + 360) % 360;
      preview.innerHTML = `
        <line class="plan-preview-line" x1="${ptA.x}" y1="${ptA.y}" x2="${ptB.x}" y2="${ptB.y}"/>
        <circle class="plan-draw-origin" cx="${ptA.x}" cy="${ptA.y}" r="5"/>
        <text class="plan-preview-label" x="${(ptA.x+ptB.x)/2}" y="${(ptA.y+ptB.y)/2 - 8}" text-anchor="middle">${len.toFixed(0)} cm · ${normAng.toFixed(0)}°</text>
      `;
    };

    const onMove = e => {
      const p2 = screenToWorld(e.clientX, e.clientY); if(!p2) return;
      let wx2 = p2.x, wy2 = p2.y;
      const snap = snapPoint({ x:wx2, y:wy2 }, 15);
      if(snap){ wx2 = snap.x; wy2 = snap.y; }
      if(e.shiftKey){
        const dx = wx2 - start.x, dy = wy2 - start.y;
        const ang = Math.atan2(dy, dx)*180/Math.PI;
        const snapped = Math.round(ang/15)*15;
        const rad2 = snapped*Math.PI/180;
        const len = Math.hypot(dx, dy);
        wx2 = start.x + len*Math.cos(rad2);
        wy2 = start.y + len*Math.sin(rad2);
      }
      planHistory.preview = { x:wx2, y:wy2 };
      drawPreview(planHistory.preview);
    };

    const onUp = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      const end = planHistory.preview;
      planMode.drawing = false;
      if(!end){ if(preview) preview.innerHTML=''; planHistory.drawStart=null; return; }
      const len = Math.hypot(end.x - start.x, end.y - start.y);
      if(len < 10){ if(preview) preview.innerHTML=''; planHistory.drawStart=null; planHistory.preview=null; return; }
      const ang = Math.atan2(end.y - start.y, end.x - start.x)*180/Math.PI;
      const normAng = ((ang % 360) + 360) % 360;
      pushUndoSnapshot('dibujar pared', true);
      const newW = makeWall('Pared '+(project.walls.length+1));
      newW.x = Math.round(start.x*10)/10;
      newW.y = Math.round(start.y*10)/10;
      newW.width = Math.round(len*10)/10;
      newW.angle = Math.round(normAng*10)/10;
      project.walls.push(newW);
      wallOpenState[newW.id] = true;
      save(); renderPlan(); renderWalls();
      planHistory.drawStart = null; planHistory.preview = null;
    };

    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
  }

  function setupPlanZoom(){
    const wrap = document.querySelector('.plan-zoom-wrap');
    const inner = $('planZoomInner');
    if(!wrap || !inner || wrap.dataset.zoomBound === '1') return;
    wrap.dataset.zoomBound = '1';

    const apply = (noTransition) => {
      if(noTransition) inner.classList.add('no-transition');
      inner.style.transform = `translate(${viewState.panX}px, ${viewState.panY}px) scale(${viewState.zoom})`;
      if(noTransition) requestAnimationFrame(() => inner.classList.remove('no-transition'));
      const badge = $('planZoomBadge');
      if(badge) badge.textContent = Math.round(viewState.zoom*100) + '%';
    };

    wrap.addEventListener('wheel', e => {
      if(e.ctrlKey || e.shiftKey || e.altKey) return;
      if(e.deltaY === 0) return;
      e.preventDefault();
      const rect = wrap.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const oldZoom = viewState.zoom;
      const direction = e.deltaY > 0 ? -1 : 1;
      const factor = 1 + 0.15 * direction;
      const newZoom = Math.max(0.5, Math.min(4, oldZoom * factor));
      viewState.panX = mx - (mx - viewState.panX) * (newZoom/oldZoom);
      viewState.panY = my - (my - viewState.panY) * (newZoom/oldZoom);
      viewState.zoom = newZoom;
      apply(true);
    }, { passive: false });

    wrap.addEventListener('dblclick', () => {
      viewState.zoom = 1; viewState.panX = 0; viewState.panY = 0;
      apply();
    });

    let pinch=null, touchPan=null;
    wrap.addEventListener('touchstart',e=>{
      if(e.touches.length===2){
        touchPan=null;
        const t0=e.touches[0],t1=e.touches[1];
        pinch={dist0:Math.hypot(t1.clientX-t0.clientX,t1.clientY-t0.clientY),zoom0:viewState.zoom,cx:(t0.clientX+t1.clientX)/2,cy:(t0.clientY+t1.clientY)/2};
      }else if(e.touches.length===1&&planMode.current==='select'&&!e.target.closest('.wall-group,.plan-handle,.compass-btn')){
        const t=e.touches[0]; touchPan={x:t.clientX,y:t.clientY,panX:viewState.panX,panY:viewState.panY};
      }
    },{passive:true});
    wrap.addEventListener('touchmove',e=>{
      if(e.touches.length===2&&pinch){
        e.preventDefault();
        const t0=e.touches[0],t1=e.touches[1];
        const dist=Math.hypot(t1.clientX-t0.clientX,t1.clientY-t0.clientY);
        const ratio=dist/pinch.dist0;
        const newZoom=Math.max(0.5,Math.min(4,pinch.zoom0*ratio));
        const rect=wrap.getBoundingClientRect(),mx=pinch.cx-rect.left,my=pinch.cy-rect.top;
        const oldZoom=viewState.zoom;
        viewState.panX=mx-(mx-viewState.panX)*(newZoom/oldZoom);
        viewState.panY=my-(my-viewState.panY)*(newZoom/oldZoom);
        viewState.zoom=newZoom; apply(true);
      }else if(e.touches.length===1&&touchPan){
        e.preventDefault(); const t=e.touches[0];
        viewState.panX=touchPan.panX+(t.clientX-touchPan.x);
        viewState.panY=touchPan.panY+(t.clientY-touchPan.y);
        apply(true);
      }
    },{passive:false});
    wrap.addEventListener('touchend',()=>{pinch=null;touchPan=null;},{passive:true});

    // En escritorio, arrastrar un espacio vacío con el botón izquierdo desplaza la planta.
    let mousePan=null;
    wrap.addEventListener('pointerdown',e=>{
      if(e.pointerType!=='mouse'||e.button!==0||planMode.current!=='select'||e.target.closest('.wall-group,.plan-handle,.compass-btn'))return;
      mousePan={x:e.clientX,y:e.clientY,panX:viewState.panX,panY:viewState.panY};
      wrap.setPointerCapture?.(e.pointerId);
      wrap.classList.add('is-panning');
      e.preventDefault();
    });
    wrap.addEventListener('pointermove',e=>{
      if(!mousePan)return;
      viewState.panX=mousePan.panX+(e.clientX-mousePan.x);
      viewState.panY=mousePan.panY+(e.clientY-mousePan.y);
      apply(true);
    });
    const stopMousePan=()=>{mousePan=null;wrap.classList.remove('is-panning');};
    wrap.addEventListener('pointerup',stopMousePan);
    wrap.addEventListener('pointercancel',stopMousePan);
  }

  function setWallHighlight(wallId, on){
    const plan = $('planDrawing');
    if(plan){
      plan.classList.toggle('plan-has-hover', on);
      plan.querySelectorAll('.wall-group').forEach(g => g.classList.toggle('wall-hovered', on && g.dataset.wallId === wallId));
    }
    document.querySelectorAll('[data-card-wall-id]').forEach(c => c.classList.toggle('card-hovered', on && c.dataset.cardWallId === wallId));
  }

  function bindHoverListeners(){
    const plan = $('planDrawing');
    if(plan){
      plan.querySelectorAll('.wall-group').forEach(g => {
        const wallId = g.dataset.wallId;
        g.addEventListener('mouseenter', () => setWallHighlight(wallId, true));
        g.addEventListener('mouseleave', () => setWallHighlight(wallId, false));
      });
    }
    document.querySelectorAll('[data-card-wall-id]').forEach(card => {
      if(card.dataset.wfHoverBound === '1') return;
      card.dataset.wfHoverBound = '1';
      const wallId = card.dataset.cardWallId;
      card.addEventListener('mouseenter', () => setWallHighlight(wallId, true));
      card.addEventListener('mouseleave', () => setWallHighlight(wallId, false));
    });
  }

  document.addEventListener('click', e => {
    const g = e.target.closest && e.target.closest('.wall-group');
    if(!g) return;
    if(!$('planDrawing') || !$('planDrawing').contains(g)) return;
    if(planMode.current === 'draw') return;
    const wallId = g.dataset.wallId;
    const wallsTab = document.querySelector('[data-panel="walls"]');
    if(wallsTab) wallsTab.click();
    wallOpenState[wallId] = true;
    renderWalls();
    setTimeout(() => {
      const card = document.querySelector(`[data-card-wall-id="${wallId}"]`);
      if(card){
        card.scrollIntoView({ behavior:'smooth', block:'center' });
        card.classList.add('flash');
        setTimeout(() => card.classList.remove('flash'), 1200);
      }
    }, 60);
  });

  function ensureTooltip(){
    if($('wfTooltip')) return;
    const t = document.createElement('div');
    t.id = 'wfTooltip';
    t.className = 'wf-tooltip';
    document.body.appendChild(t);
  }

  document.addEventListener('mousemove', e => {
    const tip = $('wfTooltip');
    if(!tip) return;
    const target = e.target.closest && e.target.closest('[data-wf-tip]');
    if(!target){ tip.style.display = 'none'; return; }
    tip.textContent = target.dataset.wfTip || '';
    tip.style.display = 'block';
    const pad = 14;
    let x = e.clientX + pad, y = e.clientY + pad;
    const r = tip.getBoundingClientRect();
    if(x + r.width > window.innerWidth - 8) x = e.clientX - r.width - pad;
    if(y + r.height > window.innerHeight - 8) y = e.clientY - r.height - pad;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  });

  function updateSchematic(wallId){
    if(!last) return;
    const wallData = last.walls.find(w => w.id === wallId);
    if(!wallData) return;
    const filters = wallPieceFilters[wallId] || ensureDefaultFilters(wallId);
    const content = document.querySelector(`[data-schematic-content="${wallId}"]`);
    if(!content) return;
    const pieceToTable = buildPieceToTable(last.cuts);
    content.innerHTML = drawWall(wallData, last.g, filters, pieceToTable, prefs.showWallDims !== false);
    bindPieceHover();
  }

  document.addEventListener('change', e => {
    const t = e.target.closest && e.target.closest('[data-piece-filter]');
    if(!t) return;
    const wallId = t.dataset.pieceFilter;
    const grp = t.dataset.group;
    if(!wallId || !grp) return;
    ensureDefaultFilters(wallId)[grp] = !!t.checked;
    updateSchematic(wallId);
  });

  function bindPieceHover(){
    document.querySelectorAll('[data-piece-id]').forEach(el => {
      if(el.dataset.wfPieceHover === '1') return;
      el.dataset.wfPieceHover = '1';
      const pid = el.dataset.pieceId;
      el.addEventListener('mouseenter', () => setPieceHover(pid, true));
      el.addEventListener('mouseleave', () => setPieceHover(pid, false));
    });
  }

  function renderCuttingPlanScreen(r){
    const { g, cuts } = r;
    const aprovechamiento = (typeof cuts.aprovechamiento === 'number') ? cuts.aprovechamiento : Math.max(0, 100 - (cuts.wastePercent||0));
    const unusedOffcutsSummary = Array.isArray(cuts.unusedOffcutsSummary) ? cuts.unusedOffcutsSummary : [];
    const boardsWithWasteByLength = cuts.boardsWithWasteByLength || {};
    const plan = cuts.plan || [];

    const wallOptions = ['<option value="__all">Todas las paredes</option>']
      .concat(r.walls.map(w => `<option value="${esc(w.id)}">${esc(w.name)}</option>`))
      .join('');

    const typeSet = new Set();
    plan.forEach(b => (b.parts||[]).forEach(p => typeSet.add(p.type)));
    const typeOptions = ['<option value="__all">Todos los tipos</option>']
      .concat([...typeSet].sort().map(t => `<option value="${esc(t)}">${esc(t)}</option>`))
      .join('');

    const filteredPlan = plan.filter(b => {
      if(cutFilters.onlyOffcuts && !(b.isFromOffcut)) return false;
      if(cutFilters.wall !== '__all'){
        const hasWall = (b.parts||[]).some(p => p.wall === cutFilters.wall || p.wallId === cutFilters.wall);
        if(!hasWall) return false;
      }
      if(cutFilters.type !== '__all'){
        const hasType = (b.parts||[]).some(p => p.type === cutFilters.type);
        if(!hasType) return false;
      }
      return true;
    });

    const kpis = `
      <div class="cut-summary">
        <div class="cut-kpi">
          <span>Madera comprada</span>
          <b>${(cuts.boughtCm/100).toFixed(2)} ml</b>
          <small>${cuts.boardCount} tablas base</small>
        </div>
        <div class="cut-kpi">
          <span>Madera usada</span>
          <b>${(cuts.usedCm/100).toFixed(2)} ml</b>
          <small>${cuts.totalPieces} piezas</small>
        </div>
        <div class="cut-kpi">
          <span>Sobrantes no usados</span>
          <b>${(cuts.unusedOffcutsCm/100).toFixed(2)} ml</b>
          <small>${unusedOffcutsSummary.reduce((s,u)=>s+u.qty,0)} tiras</small>
        </div>
        <div class="cut-kpi">
          <span>Desperdicio real</span>
          <b>${(cuts.wastePercent||0).toFixed(1)}%</b>
          <small>sobre lo comprado</small>
        </div>
        <div class="cut-kpi">
          <span>Aprovechamiento</span>
          <b>${aprovechamiento.toFixed(1)}%</b>
          <div class="cut-progress"><div style="width:${Math.min(100, Math.max(0, aprovechamiento)).toFixed(1)}%"></div></div>
        </div>
      </div>
    `;

    const filters = `
      <div class="cut-filters no-print">
        <span class="cut-filters-label">Filtros:</span>
        <label>Pared
          <select id="cutFilterWall">${wallOptions.replace(`value="${esc(cutFilters.wall)}"`, `value="${esc(cutFilters.wall)}" selected`)}</select>
        </label>
        <label>Tipo de pieza
          <select id="cutFilterType">${typeOptions.replace(`value="${esc(cutFilters.type)}"`, `value="${esc(cutFilters.type)}" selected`)}</select>
        </label>
        <label><input type="checkbox" id="cutFilterOnlyOffcuts" ${cutFilters.onlyOffcuts?'checked':''}> Solo tablas con sobrantes</label>
        <button type="button" class="small" id="cutFilterReset" style="margin-left:auto">Limpiar filtros</button>
      </div>
    `;

    let boardsHTML = '';
    if(!filteredPlan.length){
      boardsHTML = `<div class="cut-empty">No hay tablas que coincidan con los filtros.</div>`;
    } else {
      boardsHTML = filteredPlan.map(b => {
        const badge = b.isFromOffcut ? `<span class="tag-offcut">sobrante reutilizado</span>` : '';
        const totalLen = b.length || 1;
        const piecesHTML = (b.parts||[]).map(p => {
          const wPct = (p.len / totalLen) * 100;
          const color = pieceColor(p.type);
          const tip = `${p.type} · ${p.len.toFixed(1)} cm${p.wall ? ' · ' + p.wall : ''}`;
          const safeTip = esc(tip);
          const pieceId = p.id || '';
          return `<div class="cut-piece" data-piece-id="${pieceId}" style="width:${wPct.toFixed(3)}%;background:${color}" data-wf-tip="${safeTip}" title="${safeTip}"></div>`;
        }).join('');
        const remaining = Math.max(0, b.remaining || 0);
        const offcutHTML = remaining > 0.5
          ? `<div class="cut-offcut" style="width:${((remaining/totalLen)*100).toFixed(3)}%" title="Sobrante ${remaining.toFixed(1)} cm"></div>`
          : '';
        const listHTML = (b.parts||[]).map(p => `
          <div class="cut-row">
            <span class="cut-swatch" style="background:${pieceColor(p.type)}"></span>
            <span class="cut-name">${esc(p.type)}${p.wall ? ' · ' + esc(p.wall) : ''}</span>
            <span class="cut-len">${p.len.toFixed(1)} cm</span>
          </div>
        `).join('');
        return `
          <div class="cut-board" data-board-number="${b.number}">
            <div class="cut-board-header">
              <span class="cut-board-title">Tabla ${b.number} ${badge}</span>
              <span class="cut-board-meta">${esc(b.section||'Sección general')} · ${(b.length||0).toFixed(1)} cm · ${(b.parts||[]).length} corte(s)${remaining > 0.5 ? ' · sobrante ' + remaining.toFixed(1) + ' cm' : ''}</span>
            </div>
            <div class="cut-board-bar">
              ${piecesHTML}${offcutHTML}
            </div>
            <div class="cut-board-list">${listHTML}</div>
          </div>
        `;
      }).join('');
    }

    let offcutsHTML = '';
    if(unusedOffcutsSummary.length){
      offcutsHTML = `
        <div class="cut-offcuts-section">
          <h4>Sobrantes no reutilizados (${unusedOffcutsSummary.reduce((s,u)=>s+u.qty,0)} tiras · ${(cuts.unusedOffcutsCm/100).toFixed(2)} ml)</h4>
          <div class="cut-offcuts-grid">
            ${unusedOffcutsSummary.map(u => `<span class="cut-offcut-chip">${u.length} cm <span class="qty">× ${u.qty}</span></span>`).join('')}
          </div>
          <p class="footnote">Estos sobrantes son reutilizables en obra. Se reportan para que el aserrador los conserve etiquetados. No se empalman para formar piezas nuevas.</p>
        </div>
      `;
    }

    let recommendedHTML = '';
    const boardsByLen = {};
    plan.filter(b => !b.isFromOffcut).forEach(b => { boardsByLen[b.length] = (boardsByLen[b.length]||0)+1; });
    if(Object.keys(boardsByLen).length){
      const rows = Object.entries(boardsByLen).sort((a,b)=>+a[0]-+b[0]).map(([len, qty]) => {
        const withWaste = boardsWithWasteByLength[len] || Math.ceil(qty * (1 + g.waste));
        return `<tr><td>${len} cm</td><td class="num">${qty}</td><td class="num"><b>${withWaste}</b></td></tr>`;
      }).join('');
      const totalBase = Object.values(boardsByLen).reduce((s,q)=>s+q,0);
      const totalWaste = Object.keys(boardsByLen).reduce((s,len)=>s+(boardsWithWasteByLength[len]||Math.ceil(boardsByLen[len]*(1+g.waste))),0);
      recommendedHTML = `
        <div class="cut-recommended">
          <h4>Compra recomendada por largo comercial</h4>
          <div class="table-wrap"><table>
            <thead><tr><th>Largo</th><th class="num">Tablas base</th><th class="num">Con margen ${(g.waste*100).toFixed(0)}%</th></tr></thead>
            <tbody>${rows}
              <tr class="totals" style="font-weight:700;background:var(--surface2)"><td>Total</td><td class="num">${totalBase}</td><td class="num">${totalWaste}</td></tr>
            </tbody>
          </table></div>
        </div>
      `;
    }

    return `
      <div class="card result-card">
        <details open>
          <summary>🪚 Plan de corte de madera</summary>
          <div class="result-card-body">
            ${kpis}
            ${filters}
            ${boardsHTML}
            ${offcutsHTML}
            ${recommendedHTML}
            <p class="footnote">El plan compara varias heurísticas de corte, reutiliza los remanentes antes de abrir tablas nuevas y contabiliza el espesor de sierra. El desperdicio real incluye kerf y remanentes finales. No se empalman sobrantes para formar piezas. Usá el PDF como guía de corte y verificá las medidas en obra.</p>
          </div>
        </details>
      </div>
    `;
  }

  function bindCutPlanListeners(){
    const wallSel = document.getElementById('cutFilterWall');
    const typeSel = document.getElementById('cutFilterType');
    const onlyOffcuts = document.getElementById('cutFilterOnlyOffcuts');
    const resetBtn = document.getElementById('cutFilterReset');
    if(wallSel) wallSel.addEventListener('change', () => { cutFilters.wall = wallSel.value; if(last) renderResults(last); });
    if(typeSel) typeSel.addEventListener('change', () => { cutFilters.type = typeSel.value; if(last) renderResults(last); });
    if(onlyOffcuts) onlyOffcuts.addEventListener('change', () => { cutFilters.onlyOffcuts = onlyOffcuts.checked; if(last) renderResults(last); });
    if(resetBtn) resetBtn.addEventListener('click', () => { cutFilters.wall='__all'; cutFilters.type='__all'; cutFilters.onlyOffcuts=false; if(last) renderResults(last); });

    document.querySelectorAll('.cut-board').forEach(board => {
      if(board.dataset.wfBound === '1') return;
      board.dataset.wfBound = '1';
      board.addEventListener('mouseenter', () => board.classList.add('board-hovered'));
      board.addEventListener('mouseleave', () => board.classList.remove('board-hovered'));
    });
  }

  function calc(){
    try{
      const g = readSettings();
      const result = WFEngine.calc(project.walls, g, project.plates);
      last = result;
      renderResults(last);
      save();
      const resultsTab = document.querySelector('[data-panel="results"]');
      if(resultsTab) resultsTab.click();
    }catch(e){
      console.error('calc falló:', e);
      alert('Error al calcular: ' + e.message);
    }
  }

  function renderResults(r){
    try{
      resetPieceIndex();
      const { g, walls, cuts, plates } = r;
      const totalArea = walls.reduce((s,w) => s+w.wallAreaM2, 0);
      const netArea = walls.reduce((s,w) => s+w.netAreaM2, 0);
      const all = walls.flatMap(w => w.items);
      const aprovechamiento = (typeof cuts.aprovechamiento === 'number') ? cuts.aprovechamiento : Math.max(0, 100 - (cuts.wastePercent||0));
      const pieceToTable = buildPieceToTable(cuts);

      let html = `<div class="metric-grid">
        <div class="metric"><span class="muted">Paredes</span><b>${walls.length}</b></div>
        <div class="metric"><span class="muted">Superficie neta</span><b>${netArea.toFixed(2)} m²</b></div>
        <div class="metric"><span class="muted">Piezas estructurales</span><b>${cuts.totalPieces}</b></div>
        <div class="metric"><span class="muted">Tablas base</span><b>${cuts.boardCount}</b></div>
        <div class="metric"><span class="muted">Madera comprada</span><b>${(cuts.boughtCm/100).toFixed(2)} ml</b></div>
        <div class="metric"><span class="muted">Aprovechamiento</span><b>${aprovechamiento.toFixed(1)}%</b></div>
      </div>`;

      if(plates && plates.totalsArray && plates.totalsArray.length){
        let pBody = `<p class="muted">Despiece geométrico con anidamiento rectangular: descuenta puertas y ventanas, incorpora frontones según su perfil, permite girar piezas y reutiliza espacios libres de las placas. Margen de compra aplicado: ${g.plateWaste}%. Las bandas triangulares y los recortes irregulares se computan de forma conservadora y no se reutilizan como piezas de forma libre. El anidamiento no comprueba que cada junta de placa coincida con montantes o cadenetas ni define el patrón de fijaciones; verificá esos apoyos antes de construir.</p>`;
        pBody += `<div class="table-wrap"><table><thead><tr><th>Placa</th><th>Material</th><th class="num">Área a cubrir</th><th class="num">Placas base</th><th class="num">Placas +${g.plateWaste}%</th><th class="num">Desperdicio (m²)</th></tr></thead><tbody>`;
        plates.totalsArray.forEach(t => { pBody += `<tr><td>${esc(t.plate.name)}</td><td>${esc(t.plate.type)} ${t.plate.thickness}mm (${t.plate.w}×${t.plate.h}cm)</td><td class="num">${t.area.toFixed(2)} m²</td><td class="num">${t.platesBase}</td><td class="num"><b>${t.platesWaste}</b></td><td class="num">${t.wasteArea.toFixed(2)}</td></tr>`; });
        pBody += `</tbody></table></div>`;
        plates.totalsArray.forEach(t=>{
          pBody += `<h4 style="margin:16px 0 8px">Despiece: ${esc(t.plate.name)} · ${t.cuttingPlan.length} placa(s) base</h4>`;
          if(t.oversize && t.oversize.length){pBody += `<div class="alert">Hay ${t.oversize.length} pieza(s) que exceden las dimensiones de la placa y requieren revisión manual.</div>`;}
          pBody += `<div class="plate-layout-grid">`;
          t.cuttingPlan.forEach(sheet=>{
            pBody += `<div class="plate-layout-card"><strong>Placa ${sheet.number}</strong><small>${t.plate.w} × ${t.plate.h} cm · ${sheet.parts.length} piezas</small><svg viewBox="0 0 ${t.plate.w} ${t.plate.h}" role="img" aria-label="Despiece placa ${sheet.number}"><rect x="0" y="0" width="${t.plate.w}" height="${t.plate.h}" class="plate-sheet-bg"/>`;
            sheet.parts.forEach((part,pi)=>{
              const color=part.kind==='gable'?'#d7a64a':(pi%2?'#8bb7a1':'#9bb7d0');
              pBody += `<rect x="${part.x}" y="${part.y}" width="${part.placedW}" height="${part.placedH}" fill="${color}" stroke="#31483d" stroke-width="0.8"/>`;
              if(part.kind==='gable')pBody += `<line x1="${part.x}" y1="${part.y+part.placedH}" x2="${part.x+part.placedW}" y2="${part.y}" stroke="#684d21" stroke-width="1.4" stroke-dasharray="3 2"/>`;
              if(part.placedW>22&&part.placedH>12)pBody += `<text x="${part.x+part.placedW/2}" y="${part.y+part.placedH/2}" text-anchor="middle" dominant-baseline="middle" class="plate-part-label">${part.kind==='gable'?'GABLE':esc(part.wall)}</text>`;
            });
            pBody += `</svg><small>${sheet.parts.map(p=>`${esc(p.wall)} ${p.face}: ${p.w.toFixed(1)}×${p.h.toFixed(1)} cm${p.rotated?' (girada)':''}`).join(' · ')}</small></div>`;
          });
          pBody += `</div>`;
        });
        pBody += `<h4 style="margin:14px 0 4px">Desglose por pared y cara</h4>`;
        pBody += `<div class="table-wrap"><table><thead><tr><th>Pared</th><th>Tipo</th><th>Cara A</th><th>Cara B</th></tr></thead><tbody>`;
        plates.rows.forEach(row => {
          const fmtFace = f => f.plate ? `${esc(f.plate.name)} — ${f.area.toFixed(2)} m² · ${f.partsCount||0} piezas de corte` : '<span class="muted">sin revestimiento</span>'; 
          const typeTxt = row.wallType === 'internal' ? 'Interna' : 'Perimetral';
          pBody += `<tr><td>${esc(row.wallName)}</td><td>${typeTxt}</td><td>${fmtFace(row.faces.A)}</td><td>${fmtFace(row.faces.B)}</td></tr>`;
        });
        pBody += `</tbody></table></div>`;
        html += `<div class="card result-card"><details open><summary>🧱 Placas de revestimiento</summary><div class="result-card-body">${pBody}</div></details></div>`;
      }

      const sums = {}; all.forEach(it => { const s = sums[it.nombre] ??= { count:0, length:0, min:Infinity, max:0 }; s.count += it.count; s.length += it.lengths.reduce((a,b) => a+b, 0); s.min = Math.min(s.min, ...it.lengths); s.max = Math.max(s.max, ...it.lengths); });
      let resumenBody = `<div class="table-wrap"><table><thead><tr><th>Componente</th><th class="num">Cantidad</th><th class="num">Largo mínimo–máximo</th><th class="num">Longitud total</th></tr></thead><tbody>`;
      Object.entries(sums).forEach(([name, s]) => { resumenBody += `<tr><td><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${pieceColor(name)};margin-right:6px;vertical-align:middle"></span>${esc(name)}</td><td class="num">${s.count}</td><td class="num">${s.min.toFixed(1)}–${s.max.toFixed(1)} cm</td><td class="num">${(s.length/100).toFixed(2)} ml</td></tr>`; });
      resumenBody += `</tbody></table></div><p class="footnote">Superficie bruta total: ${totalArea.toFixed(2)} m² (incluye gable) · superficie neta: ${netArea.toFixed(2)} m² · margen de compra de madera: ${(g.waste*100).toFixed(0)}%.</p>`;
      html += `<div class="card result-card"><details open><summary>📋 Resumen de madera por tipo de pieza</summary><div class="result-card-body">${resumenBody}</div></details></div>`;

      html += renderCuttingPlanScreen(r);

      if(r.junctionWarnings && r.junctionWarnings.length){
        let jBody = `<div class="table-wrap"><ul style="margin:0;padding-left:20px;font-size:13px">`;
        r.junctionWarnings.forEach(msg => { jBody += `<li>${esc(msg)}</li>`; });
        jBody += `</ul></div><p class="footnote">Los refuerzos de encuentro son una representación geométrica para cómputo preliminar; no sustituyen un detalle de unión ni una verificación estructural.</p>`;
        html += `<div class="card result-card"><details open><summary>🔗 Encuentros L/T (con refuerzo)</summary><div class="result-card-body">${jBody}</div></details></div>`;
      }

      html += `<div class="card"><h3>Esquemas por pared</h3>`;
      html += `<label class="schematic-dim-toggle no-print">
        <input type="checkbox" id="showWallDims" ${prefs.showWallDims !== false ? 'checked' : ''}>
        Mostrar cotas en los esquemas
      </label>`;
      walls.forEach((w, i) => {
        const gTxt = w.hasGable ? ` · ${gableLabel(w,g)}` : '';
        const tTxt = w.wallType === 'internal' ? ' · interna' : ' · perimetral';
        const filters = ensureDefaultFilters(w.id);
        const present = groupsPresent(w);
        const order = ['soleras','montantes','dinteles','alfeizares','cadenetas','bloqueos','refuerzos','gable','otros'];
        const chipsHTML = order.filter(k => present.has(k)).map(k => {
          const checked = filters[k] !== false ? 'checked' : '';
          return `<label class="schematic-chip"><input type="checkbox" data-piece-filter="${w.id}" data-group="${k}" ${checked}> ${PIECE_GROUP_LABELS[k] || k}</label>`;
        }).join('');
        html += `<details ${i === 0?'open':''} data-schematic-details="${w.id}">`;
        html += `<summary>${esc(w.name)} · ${w.width} × ${w.height} cm · sección ${g.face}×${w.depth} mm${tTxt}${gTxt}</summary>`;
        if(chipsHTML){
          html += `<div class="schematic-controls no-print"><span class="schematic-controls-label">Mostrar:</span>${chipsHTML}</div>`;
        }
        html += `<div class="schematic" data-schematic-content="${w.id}">${drawWall(w, g, filters, pieceToTable, prefs.showWallDims !== false)}</div>`;
        html += `<div class="legend"><span style="--c:#1f4e79">Soleras</span><span style="--c:#e07a2c">Montantes comunes</span><span style="--c:#c0392b">Montantes laterales (king)</span><span style="--c:#7b4d9e">Jambas de dintel (jack)</span><span style="--c:#5c3b7a">Jambas de alféizar</span><span style="--c:#2d8b57">Dinteles</span><span style="--c:#1c8c8c">Alféizares</span><span style="--c:#b8458c">Montantes cortos</span><span style="--c:#d4a017">Cadenetas</span><span style="--c:#b8930a">Bloqueo de empalme</span><span style="--c:#8e44ad">Refuerzo L</span><span style="--c:#2980b9">Refuerzo T</span><span style="--c:#0f766e">Gable rafter</span><span style="--c:#14b8a6">Gable montantes</span></div>`;
        if(w.warnings && w.warnings.length) w.warnings.forEach(a => html += `<div class="alert">${esc(a)}</div>`);
        html += `<div class="table-wrap"><table><thead><tr><th>Pieza</th><th class="num">Cant.</th><th class="num">Longitudes individuales (cm)</th></tr></thead><tbody>`;
        w.items.forEach(it => html += `<tr><td><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${pieceColor(it.nombre)};margin-right:6px;vertical-align:middle"></span>${esc(it.nombre)}</td><td class="num">${it.count}</td><td class="num">${it.lengths.map(x => x.toFixed(1)).join(' · ')}</td></tr>`);
        html += `</tbody></table></div></details>`;
      });
      html += `</div>`;

      html += `<div class="card"><h3>Advertencias y alcance</h3><div class="alert">Este resultado es un cómputo geométrico preliminar. No constituye cálculo estructural certificado. La cantidad y sección de montantes, dinteles, anclajes, uniones y arriostramientos deben verificarse según cargas, especie y grado de madera, normativa local y profesional competente.</div><div class="alert">Placas: el área de frontones y aberturas se calcula según el perfil. Las bandas triangulares se anidan con envolventes rectangulares conservadoras; no se optimizan recortes de forma libre ni se validan apoyos de juntas o patrón de fijación.</div><div class="alert">Distribución de montantes: la grilla se ancla a las esquinas. Los vanos consumen montantes estrictamente dentro del vano. Los King/Jack se agregan siempre en el borde del vano. Si el spacing no es submúltiplo del ancho de placa, se emite advertencia.</div><p class="muted">Alcance: estructura de madera + placas por cara + empalmes desplazados + distribución modulada por placas + reyes compartidos + optimización real de cortes.</p></div>`;

      $('resultContent').innerHTML = html;
      ensureTooltip();
      bindPieceHover();
      bindCutPlanListeners();
    }catch(e){
      console.error('renderResults falló:', e);
      $('resultContent').innerHTML = '<div class="alert">Error al renderizar resultados: ' + esc(e.message) + '</div>';
    }
  }

  // ============================================================
  // drawWall con cotas opcionales inline (para que se vean en el PDF)
  // ============================================================

  function drawWall(w, g, filters, pieceToTable, showDims){
    const drawDims = showDims !== false;
    const fs = filters || { soleras:true, montantes:true, dinteles:true, alfeizares:true, cadenetas:true, bloqueos:true, refuerzos:true, gable:true, otros:true };
    const ptMap = pieceToTable || new Map();
    const f = g.face/10, d = Number(w.depth ?? g.depth)/10;
    const profilePoints = w.hasGable ? (w.gablePoints||WFEngine.gableProfilePoints(w,g)) : [];
    const roofPoints = w.hasGable ? WFEngine.gableRoofPoints(w,g) : [];
    const peakPoint = profilePoints.reduce((best,point)=>point.y>best.y?point:best,{x:0,y:0});
    const gMax = Math.max(0,...roofPoints.map(point=>point.y));
    const overhangL = Math.max(0,Number(w.gableOverhangLeft)||0);
    const overhangR = Math.max(0,Number(w.gableOverhangRight)||0);
    const totalH = w.height + gMax;
    const spanWidth = w.width + overhangL + overhangR;
    const scale = Math.min(760/spanWidth, 360/totalH);
    const sortedOps = [...(w.openings||[])].sort((a,b) => (Number(a.x)||0) - (Number(b.x)||0));
    const hasGable = w.hasGable;

    const padLeft   = drawDims ? 110 : 28;
    const padRight  = drawDims ? (hasGable ? 56 : 30) : 28;
    const padTop    = drawDims ? 96 : 28;
    const padBottom = drawDims ? 46 : 28;
    const W = spanWidth*scale;
    const wallW = w.width*scale;
    const H = totalH*scale;
    const svgW = W + padLeft + padRight;
    const svgH = H + padTop + padBottom;
    const padX = padLeft;

    const px = x => padX + (x+overhangL)*scale;
    const py = y => padTop + (totalH - y)*scale;

    let s = `<svg viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}" xmlns="http://www.w3.org/2000/svg">`;

    s += `<rect x="${px(0)}" y="${py(w.height)}" width="${wallW}" height="${w.height*scale}" fill="#f7f2e6" stroke="#38483d" stroke-width="2"/>`;
    if(hasGable){
      const outline=[{x:0,y:0},{x:w.width,y:0},...profilePoints.slice().reverse()];
      const points=outline.map(point=>`${px(point.x)},${py(w.height+point.y)}`).join(' ');
      s += `<polygon points="${points}" fill="#ecfdf5" stroke="#0f766e" stroke-width="1.5" stroke-dasharray="4 3"/>`;
      if(overhangL||overhangR){
        const roofLine=roofPoints.map(point=>`${px(point.x)},${py(w.height+point.y)}`).join(' ');
        s += `<polyline points="${roofLine}" fill="none" stroke="#0f766e" stroke-width="2"/>`;
      }
    }

    if(drawDims){
      const refColor = '#a0a8a0';
      const dimTickHalf = 4;

      const drawHDim = (x1, x2, y, label) => {
        s += `<line class="schematic-wall-dim" x1="${px(x1)}" y1="${y}" x2="${px(x2)}" y2="${y}" stroke="#68766d" stroke-width="0.9" fill="none"/>`;
        s += `<line class="schematic-wall-dim-tick" x1="${px(x1)}" y1="${y-dimTickHalf}" x2="${px(x1)}" y2="${y+dimTickHalf}" stroke="#68766d" stroke-width="0.9"/>`;
        s += `<line class="schematic-wall-dim-tick" x1="${px(x2)}" y1="${y-dimTickHalf}" x2="${px(x2)}" y2="${y+dimTickHalf}" stroke="#68766d" stroke-width="0.9"/>`;
        if(label !== null && label !== undefined && label !== ''){
          s += `<text class="schematic-wall-dim-text" x="${(px(x1)+px(x2))/2}" y="${y-3}" text-anchor="middle" font-size="9" font-weight="700" fill="#315b46" stroke="#fff" stroke-width="2" paint-order="stroke" stroke-linejoin="round">${label}</text>`;
        }
      };
      const drawRefV = (x, yTop) => {
        s += `<line x1="${px(x)}" y1="${py(w.height)}" x2="${px(x)}" y2="${yTop - dimTickHalf}" stroke="#a0a8a0" stroke-width="0.5" stroke-dasharray="2,2" fill="none"/>`;
      };
      const drawVDim = (y1, y2, x, label) => {
        s += `<line class="schematic-wall-dim" x1="${x}" y1="${py(y1)}" x2="${x}" y2="${py(y2)}" stroke="#68766d" stroke-width="0.9" fill="none"/>`;
        s += `<line class="schematic-wall-dim-tick" x1="${x-dimTickHalf}" y1="${py(y1)}" x2="${x+dimTickHalf}" y2="${py(y1)}" stroke="#68766d" stroke-width="0.9"/>`;
        s += `<line class="schematic-wall-dim-tick" x1="${x-dimTickHalf}" y1="${py(y2)}" x2="${x+dimTickHalf}" y2="${py(y2)}" stroke="#68766d" stroke-width="0.9"/>`;
        if(label !== null && label !== undefined && label !== ''){
          const yy = (py(y1)+py(y2))/2;
          s += `<text class="schematic-wall-dim-text" x="${x-3}" y="${yy}" text-anchor="middle" font-size="9" font-weight="700" fill="#315b46" stroke="#fff" stroke-width="2" paint-order="stroke" stroke-linejoin="round" transform="rotate(-90 ${x-3} ${yy})">${label}</text>`;
        }
      };
      const drawRefH = (y, xLeft) => {
        s += `<line x1="${px(0)}" y1="${py(y)}" x2="${xLeft - dimTickHalf}" y2="${py(y)}" stroke="#a0a8a0" stroke-width="0.5" stroke-dasharray="2,2" fill="none"/>`;
      };

      // --- Cotas horizontales (3 filas arriba de la pared) ---
      const yTopPared = py(w.height + peakPoint.y);
      const yN1 = yTopPared - 14;
      const yN2 = yN1 - 16;
      const yN3 = yN2 - 16;

      const refXs = new Set();
      refXs.add(0); refXs.add(w.width);
      sortedOps.forEach(op => {
        const ox = Number(op.x)||0;
        const ow = Math.max(1, Number(op.width)||1);
        refXs.add(ox); refXs.add(ox+ow);
      });
      refXs.forEach(x => drawRefV(x, yN3));

      sortedOps.forEach(op => {
        const ox = Number(op.x)||0;
        const ow = Math.max(1, Number(op.width)||1);
        drawHDim(ox, ox+ow, yN1, ow.toFixed(0));
      });

      const edges = [0];
      sortedOps.forEach(op => {
        const ox = Number(op.x)||0;
        const ow = Math.max(1, Number(op.width)||1);
        edges.push(ox); edges.push(ox+ow);
      });
      edges.push(w.width);
      for(let i=0; i<edges.length-1; i++){
        const x1 = edges[i], x2 = edges[i+1];
        if(x2 - x1 < 0.1) continue;
        drawHDim(x1, x2, yN2, (x2-x1).toFixed(0));
      }

      drawHDim(0, w.width, yN3, w.width.toFixed(0));

      // --- Cotas verticales (5 columnas a la izquierda de la pared) ---
      const xLeftPared = px(0);
      const xN1a = xLeftPared - 16;
      const xN1b = xN1a - 16;
      const xN2a = xN1b - 16;   // columna: altura de montantes
      const xN2b = xN2a - 16;
      const xN3  = xN2b - 16;   // altura total

      const refYs = new Set();
      refYs.add(0); refYs.add(w.height);
      sortedOps.forEach(op => {
        const isDoor = op.type !== 'window';
        const sill = isDoor ? 0 : Math.max(0, Number(op.sill)||0);
        const height = Math.max(1, Number(op.height)||1);
        refYs.add(sill);
        refYs.add(sill + height);
      });
      refYs.forEach(y => drawRefH(y, xN3));

      sortedOps.forEach(op => {
        const isDoor = op.type !== 'window';
        const sill = isDoor ? 0 : Math.max(0, Number(op.sill)||0);
        const height = Math.max(1, Number(op.height)||1);
        if(sill > 0.1){ drawVDim(0, sill, xN1a, sill.toFixed(0)); }
        drawVDim(sill, sill + height, xN1b, height.toFixed(0));
      });

      let maxHeaderBottom = 0;
      sortedOps.forEach(op => {
        const isDoor = op.type !== 'window';
        const sill = isDoor ? 0 : Math.max(0, Number(op.sill)||0);
        const height = Math.max(1, Number(op.height)||1);
        const headerBottom = sill + height;
        if(headerBottom > maxHeaderBottom) maxHeaderBottom = headerBottom;
      });

      const topLayers = Math.max(1, Number(g.topLayers)||1);
      // Soleras acostadas: inferior 0→f y topLayers superiores w.height-topLayers*f→w.height.
      // Montantes: de f a w.height - topLayers*f (coincide con calcWall del engine).
      const yStudBottom = f;
      const yStudTop    = Math.max(f, w.height - topLayers * f);
      const studLen     = Math.max(0, yStudTop - yStudBottom);

      if(studLen > 0.1){
        drawVDim(yStudBottom, yStudTop, xN2a, studLen.toFixed(0));
      }

      if(maxHeaderBottom > 0.1 && maxHeaderBottom < w.height){
        drawVDim(0, maxHeaderBottom, xN2b, maxHeaderBottom.toFixed(0));
      }

      drawVDim(0, w.height, xN3, w.height.toFixed(0));

      if(hasGable){
        const topGable = w.height + peakPoint.y;
        const xDim = px(Math.min(w.width+overhangR,peakPoint.x+24/scale));
        s += `<line x1="${px(peakPoint.x)}" y1="${py(w.height)}" x2="${px(peakPoint.x)}" y2="${py(topGable)-dimTickHalf}" stroke="#a0a8a0" stroke-width="0.5" stroke-dasharray="2,2" fill="none"/>`;
        s += `<line x1="${px(peakPoint.x)}" y1="${py(topGable)}" x2="${xDim-dimTickHalf}" y2="${py(topGable)}" stroke="#a0a8a0" stroke-width="0.5" stroke-dasharray="2,2" fill="none"/>`;
        s += `<line class="schematic-wall-dim" x1="${xDim}" y1="${py(w.height)}" x2="${xDim}" y2="${py(topGable)}" stroke="#68766d" stroke-width="0.9" fill="none"/>`;
        s += `<line class="schematic-wall-dim-tick" x1="${xDim-dimTickHalf}" y1="${py(w.height)}" x2="${xDim+dimTickHalf}" y2="${py(w.height)}" stroke="#68766d" stroke-width="0.9"/>`;
        s += `<line class="schematic-wall-dim-tick" x1="${xDim-dimTickHalf}" y1="${py(topGable)}" x2="${xDim+dimTickHalf}" y2="${py(topGable)}" stroke="#68766d" stroke-width="0.9"/>`;
        const yy = (py(w.height)+py(topGable))/2;
        s += `<text class="schematic-wall-dim-text" x="${xDim+3}" y="${yy}" text-anchor="middle" font-size="9" font-weight="700" fill="#315b46" stroke="#fff" stroke-width="2" paint-order="stroke" stroke-linejoin="round" transform="rotate(-90 ${xDim+3} ${yy})">${peakPoint.y.toFixed(0)}</text>`;
      }
    }

    // Soleras y alféizar acostados (alto f); dinteles de canto (alto d).
    const horizontalCanto = new Set(['Dintel']);
    const visibleGeometry = w.geometry.filter(p => {
      // Mostrar todas las capas configuradas del dintel compuesto.
      if(p.type === 'Alféizar' && p.layerIndex !== undefined && p.layerIndex !== 0) return false;
      const grp = pieceGroup(p.type);
      return fs[grp] !== false;
    });

    const drawPiece = p => {
      const color = pieceColor(p.type);
      const tableNum = ptMap.get(p.id);
      const tip = `${p.type} · ${p.len.toFixed(1)} cm${tableNum ? ' · Tabla ' + tableNum : ''}`;
      const safeTip = String(tip).replace(/"/g,'&quot;');
      const pid = p.id || '';
      const wallId = w.id || '';
      let ww, hh, xx, yy;
      if(p.axis === 'diag'){
        const xL = px(p.x), xR = px(p.xEnd);
        const yL = py(p.y) - d*scale;
        const yR = py(p.yEnd) - d*scale;
        const hh0 = Math.max(1.5, d*scale);
        const ddx = xR-xL, ddy = yR-yL; const ll = Math.sqrt(ddx*ddx+ddy*ddy)||1; const ux = ddx/ll, uy = ddy/ll; const px2 = -uy, py2 = ux;
        const pts = [[xL,yL],[xR,yR],[xR+px2*hh0,yR+py2*hh0],[xL+px2*hh0,yL+py2*hh0]].map(pt => pt.join(',')).join(' ');
        s += `<polygon points="${pts}" fill="${color}" stroke="#1e1e1e" stroke-width=".4" opacity=".92" data-wf-tip="${safeTip}" data-piece-id="${pid}"/>`;
        registerPieceElement(pid, null, { kind:'schematic', wallId, tableNumber:tableNum });
        return;
      }
      if(p.axis === 'v'){ ww = Math.max(1.5, f*scale); hh = Math.max(1.5, p.len*scale); xx = padX+p.x*scale; yy = padTop+(totalH-p.y-p.len)*scale; }
      else {
        const hAlto = p.type === 'Dintel'
          ? (p.section?.d ?? d)
          : horizontalCanto.has(p.type) ? d : f;
        ww = Math.max(1.5, p.len*scale);
        hh = Math.max(1.5, hAlto*scale);
        xx = padX+p.x*scale;
        yy = padTop+(totalH-p.y-hAlto)*scale;
      }
      s += `<rect x="${xx}" y="${yy}" width="${ww}" height="${hh}" fill="${color}" stroke="#1e1e1e" stroke-width=".4" opacity=".92" data-wf-tip="${safeTip}" data-piece-id="${pid}"/>`;
      registerPieceElement(pid, null, { kind:'schematic', wallId, tableNumber:tableNum });
    };

    const order = (p) => {
      if(p.type === 'Solera inferior' || p.type === 'Solera superior' || p.type === 'Segunda solera superior') return 1;
      if(p.type === 'Dintel' || p.type === 'Dintel acostado' || p.type === 'Alféizar') return 3;
      if(p.type === 'Cadeneta' || p.type === 'Bloqueo de empalme') return 4;
      if(p.type === 'Gable - rafter') return 5;
      return 2;
    };
    const sortedPieces = [...visibleGeometry].sort((a,b) => order(a)-order(b));
    sortedPieces.forEach(drawPiece);

    sortedOps.forEach(o => {
      const x = padX + (Number(o.x)||0)*scale;
      const y = padTop + (totalH - (Number(o.sill)||0) - (Number(o.height)||0))*scale;
      s += `<rect x="${x}" y="${y}" width="${o.width*scale}" height="${o.height*scale}" fill="#fff" stroke="#526b79" stroke-width="2" stroke-dasharray="5 3"/>`;
      s += `<text x="${x+o.width*scale/2}" y="${y+o.height*scale/2}" text-anchor="middle" font-size="12" fill="#526b79">${o.type === 'door'?'PUERTA':'VENTANA'}</text>`;
    });

    if(!drawDims){
      s += `<text x="${px(w.width/2)}" y="${padTop-8}" text-anchor="middle" font-size="12" fill="currentColor">${w.width} cm</text>`;
      const labelY = totalH;
      s += `<text x="${padX-6}" y="${padTop+H/2}" text-anchor="middle" font-size="12" fill="currentColor" transform="rotate(-90 ${padX-6} ${padTop+H/2})">${labelY.toFixed(1)} cm</text>`;
    }
    if(hasGable){
      s += `<text x="${px(peakPoint.x)}" y="${py(w.height+peakPoint.y)-4}" text-anchor="middle" font-size="10" fill="#0f766e">cumbrera +${peakPoint.y.toFixed(0)} cm</text>`;
    }

    s += `</svg>`;
    return s;
  }

  function buildSummaryHTML(){
    if(!last) return null;
    const { g, walls, cuts, plates } = last;
    const client = project.client||{};
    const today = new Date();
    const fecha = today.toLocaleDateString('es-AR');
    const quoteNumber = (client.quoteNumber||'').trim() || ('P-'+today.toISOString().slice(0,10).replace(/-/g,'')+'-001');
    const boardsByLen = {}; (cuts.plan||[]).filter(b => !b.isFromOffcut).forEach(b => { boardsByLen[b.length] = (boardsByLen[b.length]||0)+1; });
    const boardRows = Object.entries(boardsByLen).sort((a,b) => +a[0]-+b[0]);
    const aprovechamiento = (typeof cuts.aprovechamiento === 'number') ? cuts.aprovechamiento : Math.max(0, 100 - (cuts.wastePercent||0));
    const unusedOffcutsSummary = Array.isArray(cuts.unusedOffcutsSummary) ? cuts.unusedOffcutsSummary : [];
    let h = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Resumen — ${esc(client.name||'Presupuesto')}</title><style>
      body{font-family:Arial,Helvetica,sans-serif;max-width:800px;margin:20px auto;padding:20px;color:#222;line-height:1.5;font-size:13px}
      h1{font-size:1.6em;text-align:center;margin:0 0 4px}
      h2{font-size:1em;margin:20px 0 6px;color:#315b46;text-transform:uppercase;letter-spacing:.5px;border-bottom:1px solid #315b46;padding-bottom:4px}
      .header{text-align:center;padding-bottom:14px;border-bottom:2px solid #333;margin-bottom:18px}
      .meta{display:flex;gap:24px;justify-content:center;flex-wrap:wrap;font-size:.9em;color:#555;margin-top:6px}
      .grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px 24px;font-size:.95em}
      .grid2 div b{color:#333;display:inline-block;min-width:110px}
      table{width:100%;border-collapse:collapse;margin:10px 0}
      th,td{padding:7px 8px;text-align:left;border-bottom:1px solid #ddd;font-size:.92em}
      th{background:#f0f0f0;text-transform:uppercase;font-size:.78em;letter-spacing:.3px}
      td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
      .totals{font-weight:700;background:#f7f7f7;border-top:2px solid #333}
      .note{margin-top:14px;padding:10px 12px;background:#fff8e1;border-left:3px solid #d9a441;font-size:.88em;color:#704b0a}
      @media print{body{margin:0;padding:15mm}}
    </style></head><body>
    <div class="header"><h1>Resumen de materiales</h1><div class="meta"><span><b>Presupuesto N°:</b> ${esc(quoteNumber)}</span><span><b>Fecha:</b> ${fecha}</span></div></div>`;
    const hasClient = Object.values(client).some(v => String(v||'').trim());
    if(hasClient){
      h += `<h2>Datos del cliente</h2><div class="grid2">`;
      if(client.name) h += `<div><b>Nombre:</b> ${esc(client.name)}</div>`;
      if(client.doc) h += `<div><b>DNI / CUIT:</b> ${esc(client.doc)}</div>`;
      if(client.phone) h += `<div><b>Teléfono:</b> ${esc(client.phone)}</div>`;
      if(client.email) h += `<div><b>Email:</b> ${esc(client.email)}</div>`;
      if(client.address) h += `<div><b>Dirección:</b> ${esc(client.address)}</div>`;
      if(client.city) h += `<div><b>Localidad:</b> ${esc(client.city)}</div>`;
      h += `</div>`;
      if(client.notes) h += `<div style="margin-top:8px"><b>Notas:</b> ${esc(client.notes)}</div>`;
    }
    const totalAberturas = walls.reduce((s,w) => s+(w.openings||[]).length, 0);
    const netArea = walls.reduce((s,w) => s+w.netAreaM2, 0);
    h += `<h2>Resumen del proyecto</h2><div class="grid2"><div><b>Proyecto:</b> ${esc(project.name||'')}</div><div><b>Paredes:</b> ${walls.length}</div><div><b>Aberturas:</b> ${totalAberturas}</div><div><b>Superficie neta:</b> ${netArea.toFixed(2)} m²</div><div><b>Sección de madera:</b> ${g.face}×${g.depth} mm</div></div>`;
    h += `<h2>Madera de estructura (para compra)</h2>`;
    h += `<p>Piezas estructurales: <b>${cuts.totalPieces}</b>. Tablas comerciales (base): <b>${cuts.boardCount}</b>. Con margen de compra ${(g.waste*100).toFixed(0)}%: <b>${cuts.boardsWithWaste}</b> tablas.</p>`;
    h += `<p>Madera comprada: <b>${(cuts.boughtCm/100).toFixed(2)} ml</b> · usada: <b>${(cuts.usedCm/100).toFixed(2)} ml</b> · sobrantes no reutilizados: <b>${(cuts.unusedOffcutsCm/100).toFixed(2)} ml</b> · kerf: <b>${(cuts.kerfWasteCm/100).toFixed(2)} ml</b> · desperdicio total: <b>${(cuts.wastePercent||0).toFixed(1)}%</b>.</p>`;
    h += `<p>Aprovechamiento real: <b>${aprovechamiento.toFixed(1)}%</b>.</p>`;
    if(boardRows.length){ h += `<table><thead><tr><th>Largo comercial</th><th class="num">Cantidad de tablas</th></tr></thead><tbody>`; boardRows.forEach(([L,qty]) => { h += `<tr><td>${L} cm</td><td class="num">${qty}</td></tr>`; }); h += `<tr class="totals"><td>Total</td><td class="num">${cuts.boardCount}</td></tr></tbody></table>`; }
    if(plates && plates.totalsArray && plates.totalsArray.length){
      h += `<h2>Placas de revestimiento</h2><table><thead><tr><th>Placa</th><th>Material</th><th class="num">Área a cubrir</th><th class="num">Placas base</th><th class="num">Placas +${g.plateWaste}%</th></tr></thead><tbody>`;
      plates.totalsArray.forEach(t => { h += `<tr><td>${esc(t.plate.name)}</td><td>${esc(t.plate.type)} ${t.plate.thickness}mm</td><td class="num">${t.area.toFixed(2)} m²</td><td class="num">${t.platesBase}</td><td class="num"><b>${t.platesWaste}</b></td></tr>`; });
      h += `</tbody></table>`;
    }
    if(unusedOffcutsSummary.length){
      h += `<h2>Sobrantes no reutilizados</h2><table><thead><tr><th>Largo</th><th class="num">Cantidad</th></tr></thead><tbody>`;
      unusedOffcutsSummary.forEach(u => { h += `<tr><td>${u.length} cm</td><td class="num">${u.qty}</td></tr>`; });
      h += `<tr class="totals"><td>Total</td><td class="num">${unusedOffcutsSummary.reduce((s,u)=>s+u.qty,0)}</td></tr></tbody></table>`;
    }
    h += `<div class="note">Este resumen es un cómputo geométrico preliminar de materiales. No constituye cálculo estructural certificado. La cantidad y sección de los elementos deben verificarse según cargas, especie y grado de madera, normativa local y profesional competente. Los sobrantes no se empalman para formar piezas nuevas.</div>`;
    h += `</body></html>`;
    return h;
  }

  function openSummaryPdf(){ if(!last){ alert('Primero calculá los materiales.'); return; } const html = buildSummaryHTML(); const win = window.open('','_blank'); win.document.open(); win.document.write(html); win.document.close(); setTimeout(() => { try{ win.print(); }catch(e){} }, 400); }

  function buildVisualGuideHTML(){
    if(!last) return null;
    const { g, walls } = last;
    const client = project.client||{};
    const today = new Date().toLocaleDateString('es-AR');
    const quoteNumber = (client.quoteNumber||'').trim() || ('P-'+new Date().toISOString().slice(0,10).replace(/-/g,'')+'-001');
    const planSvg = ($('planDrawing') && $('planDrawing').querySelector('svg')) ? $('planDrawing').querySelector('svg').outerHTML : '';
    let h = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Guía visual — ${esc(client.name||project.name||'Proyecto')}</title><style>
      body{font-family:Arial,Helvetica,sans-serif;margin:0;padding:0;color:#222}
      .page{page-break-after:always;padding:12mm 12mm;box-sizing:border-box}
      .page:last-child{page-break-after:auto}
      h1{font-size:16pt;margin:0 0 4px;line-height:1.2}
      h2{font-size:12pt;margin:10px 0 6px;color:#315b46}
      .meta{color:#555;font-size:9pt;margin-bottom:6px}
      .schematic{margin:6px 0;padding:2px;text-align:center}
      .schematic svg{max-width:100%;height:auto;display:block;margin:0 auto}
      .wall-meta{font-size:10pt;color:#444;margin:0 0 6px}
      .schematic-wall-dim{stroke:#68766d;stroke-width:0.9;fill:none}
      .schematic-wall-dim-tick{stroke:#68766d;stroke-width:0.9}
      .schematic-wall-dim-ref{stroke:#a0a8a0;stroke-width:0.5;stroke-dasharray:2 2}
      .schematic-wall-dim-text{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:9px;fill:#315b46;font-weight:700;paint-order:stroke;stroke:#fff;stroke-width:2px;stroke-linejoin:round}
      .wall-face-label{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;font-size:9px;font-weight:700;fill:#315b46;pointer-events:none;dominant-baseline:middle}
      .wall-face-label-bg{fill:#ffffffcc;stroke:#315b46;stroke-width:0.5}
      @media print{body{margin:0;padding:0}}
    </style></head><body>`;
    h += `<div class="page"><h1>Guía visual de paredes</h1><div class="meta">Proyecto: ${esc(project.name||'')} · Presupuesto N° ${esc(quoteNumber)} · Fecha ${today}${client.name?' · Cliente: '+esc(client.name):''}</div><h2>Planta</h2><div class="schematic">${planSvg||'<div>Sin planta disponible.</div>'}</div></div>`;
    walls.forEach((w, idx) => {
      const tTxt = w.wallType === 'internal' ? ' · interna' : ' · perimetral';
      h += `<div class="page"><h1>${esc(w.name)}</h1><div class="wall-meta">Pared ${idx+1} de ${walls.length} · ${w.width} × ${w.height} cm${tTxt}${w.hasGable?' · '+gableLabel(w,g):''}</div><div class="schematic">${drawWall(w, g, null, null, true)}</div></div>`;
    });
    h += `</body></html>`;
    return h;
  }

  function openVisualGuidePdf(){ if(!last){ alert('Primero calculá los materiales.'); return; } const html = buildVisualGuideHTML(); if(!html) return; const win = window.open('','_blank'); win.document.open(); win.document.write(html); win.document.close(); setTimeout(() => { try{ win.print(); }catch(e){} }, 400); }

  function buildCuttingPlanHTML(){
    if(!last) return null;
    const { g, cuts } = last;
    const client = project.client || {};
    const today = new Date();
    const fecha = today.toLocaleDateString('es-AR');
    const quoteNumber = (client.quoteNumber||'').trim() || ('P-'+today.toISOString().slice(0,10).replace(/-/g,'')+'-001');
    const aprovechamiento = (typeof cuts.aprovechamiento === 'number') ? cuts.aprovechamiento : Math.max(0, 100 - (cuts.wastePercent||0));
    const unusedOffcutsSummary = Array.isArray(cuts.unusedOffcutsSummary) ? cuts.unusedOffcutsSummary : [];
    let h = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Plan de corte — ${esc(project.name||'Proyecto')}</title><style>
      body{font-family:Arial,Helvetica,sans-serif;max-width:820px;margin:20px auto;padding:20px;color:#222;line-height:1.5;font-size:13px}
      h1{font-size:1.6em;text-align:center;margin:0 0 4px}
      h2{font-size:1em;margin:20px 0 6px;color:#315b46;text-transform:uppercase;letter-spacing:.5px;border-bottom:1px solid #315b46;padding-bottom:4px}
      .header{text-align:center;padding-bottom:14px;border-bottom:2px solid #333;margin-bottom:18px}
      .meta{display:flex;gap:24px;justify-content:center;flex-wrap:wrap;font-size:.9em;color:#555;margin-top:6px}
      .grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px 24px;font-size:.95em}
      .grid2 div b{color:#333;display:inline-block;min-width:140px}
      .kpi-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:10px 0}
      .kpi{padding:10px 12px;background:#f7f7f7;border-radius:8px;border:1px solid #ddd}
      .kpi b{display:block;font-size:1.3em;color:#315b46}
      .kpi span{font-size:.78em;color:#666;text-transform:uppercase;letter-spacing:.4px}
      .board{border:1px solid #ccc;border-radius:8px;padding:10px 12px;margin:10px 0;page-break-inside:avoid}
      .board-header{display:flex;justify-content:space-between;align-items:baseline;margin-bottom:6px;border-bottom:1px solid #eee;padding-bottom:4px}
      .board-title{font-weight:700}
      .board-length{color:#666;font-size:.9em}
      .board-bar{height:8px;background:#e5e2db;border-radius:4px;overflow:hidden;margin:6px 0;display:flex}
      .cut-seg{height:100%;border-right:1px solid #fff}
      .cuts-list{font-size:.9em;margin:6px 0 0}
      .cuts-list div{padding:2px 0}
      .cuts-list .cut-type{font-weight:600;display:inline-block;min-width:180px}
      .cuts-list .cut-len{color:#666}
      .offcut{font-size:.85em;color:#8a6d00;background:#fff8e1;padding:4px 8px;border-radius:6px;display:inline-block;margin-top:4px}
      table{width:100%;border-collapse:collapse;margin:10px 0}
      th,td{padding:7px 8px;text-align:left;border-bottom:1px solid #ddd;font-size:.92em}
      th{background:#f0f0f0;text-transform:uppercase;font-size:.78em;letter-spacing:.3px}
      td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
      .totals{font-weight:700;background:#f7f7f7;border-top:2px solid #333}
      .note{margin-top:14px;padding:10px 12px;background:#fff8e1;border-left:3px solid #d9a441;font-size:.88em;color:#704b0a}
      @media print{body{margin:0;padding:15mm}.board{page-break-inside:avoid}}
    </style></head><body>
    <div class="header"><h1>Plan de corte</h1><div class="meta"><span><b>Presupuesto N°:</b> ${esc(quoteNumber)}</span><span><b>Fecha:</b> ${fecha}</span></div></div>`;
    if(client.name){ h += `<h2>Datos del cliente</h2><div class="grid2"><div><b>Cliente:</b> ${esc(client.name)}</div>${client.address?`<div><b>Obra:</b> ${esc(client.address)}</div>`:''}</div>`; }
    h += `<h2>Resumen</h2><div class="grid2"><div><b>Proyecto:</b> ${esc(project.name||'')}</div><div><b>Sección:</b> ${g.face}×${g.depth} mm</div><div><b>Kerf (sierra):</b> ${g.kerf} mm</div><div><b>Piezas totales:</b> ${cuts.totalPieces}</div><div><b>Tablas comerciales:</b> ${cuts.boardCount}</div><div><b>Tablas con margen ${(g.waste*100).toFixed(0)}%:</b> ${cuts.boardsWithWaste}</div></div>`;
    h += `<h2>Métricas del plan</h2><div class="kpi-grid">
      <div class="kpi"><span>Madera comprada</span><b>${(cuts.boughtCm/100).toFixed(2)} ml</b></div>
      <div class="kpi"><span>Madera usada</span><b>${(cuts.usedCm/100).toFixed(2)} ml</b></div>
      <div class="kpi"><span>Sobrantes no usados</span><b>${(cuts.unusedOffcutsCm/100).toFixed(2)} ml</b></div>
      <div class="kpi"><span>Kerf de sierra</span><b>${(cuts.kerfWasteCm/100).toFixed(2)} ml</b></div>
      <div class="kpi"><span>Desperdicio real</span><b>${(cuts.wastePercent||0).toFixed(1)}%</b></div>
      <div class="kpi"><span>Aprovechamiento</span><b>${aprovechamiento.toFixed(1)}%</b></div>
      <div class="kpi"><span>Tablas base</span><b>${cuts.boardCount}</b></div>
    </div>`;
    h += `<h2>Plan de corte por tabla</h2>`;
    cuts.plan.forEach(b => {
      const badge = b.isFromOffcut ? ' <span style="font-size:.8em;color:#8a6d00;background:#fff8e1;padding:1px 6px;border-radius:6px">sobrante reutilizado</span>' : '';
      h += `<div class="board"><div class="board-header"><span class="board-title">Tabla ${b.number}${badge}</span><span class="board-length">${(b.length||0).toFixed(1)} cm</span></div>`;
      h += `<div class="board-bar">`;
      b.parts.forEach(p => { const w = (p.len/b.length)*100; const color = pieceColor(p.type); h += `<div class="cut-seg" style="width:${w}%;background:${color}" title="${esc(p.type)} ${p.len.toFixed(1)} cm"></div>`; });
      if(b.remaining > 0.5){ h += `<div class="cut-seg" style="width:${(b.remaining/b.length)*100}%;background:#fff8e1;border-right:none" title="Sobrante ${b.remaining.toFixed(1)} cm"></div>`; }
      h += `</div>`;
      h += `<div class="cuts-list">`;
      b.parts.forEach(p => { h += `<div><span class="cut-type">${esc(p.type)}</span><span class="cut-len">${p.len.toFixed(1)} cm</span></div>`; });
      if(b.remaining > 0.5){ h += `<div class="offcut">Sobrante: ${b.remaining.toFixed(1)} cm</div>`; }
      h += `</div></div>`;
    });
    if(unusedOffcutsSummary.length){
      h += `<h2>Sobrantes no reutilizados</h2><table><thead><tr><th>Largo</th><th class="num">Cantidad</th><th class="num">Total</th></tr></thead><tbody>`;
      unusedOffcutsSummary.forEach(u => { h += `<tr><td>${u.length} cm</td><td class="num">${u.qty}</td><td class="num">${((u.length*u.qty)/100).toFixed(2)} ml</td></tr>`; });
      h += `<tr class="totals"><td>Total</td><td class="num">${unusedOffcutsSummary.reduce((s,u)=>s+u.qty,0)}</td><td class="num">${(cuts.unusedOffcutsCm/100).toFixed(2)} ml</td></tr></tbody></table>`;
    }
    if(cuts.tooLong && cuts.tooLong.length){ h += `<h2>Piezas que exceden la mayor longitud comercial</h2><table><thead><tr><th>Pieza</th><th class="num">Largo</th></tr></thead><tbody>`; cuts.tooLong.forEach(p => { h += `<tr><td>${esc(p.type)}</td><td class="num">${p.len.toFixed(1)} cm</td></tr>`; }); h += `</tbody></table>`; }
    h += `<h2>Resumen por tipo de pieza</h2><table><thead><tr><th>Tipo</th><th class="num">Cantidad</th><th class="num">Largo total</th></tr></thead><tbody>`;
    const sums = {};
    cuts.plan.forEach(b => { b.parts.forEach(p => { if(!sums[p.type]) sums[p.type] = { count:0, len:0 }; sums[p.type].count++; sums[p.type].len += p.len; }); });
    Object.entries(sums).sort((a,b) => b[1].len-a[1].len).forEach(([type, s]) => { h += `<tr><td>${esc(type)}</td><td class="num">${s.count}</td><td class="num">${(s.len/100).toFixed(2)} ml</td></tr>`; });
    h += `</tbody></table>`;
    h += `<div class="note">Este plan compara varias heurísticas de corte unidimensional, reutiliza los remanentes antes de abrir tablas nuevas y contabiliza el espesor de sierra. No se empalman sobrantes para formar piezas nuevas. Verificá las medidas y el orden de corte antes de cortar.</div>`;
    h += `</body></html>`;
    return h;
  }

  function openCuttingPlanPdf(){ if(!last){ alert('Primero calculá los materiales.'); return; } const html = buildCuttingPlanHTML(); const win = window.open('','_blank'); win.document.open(); win.document.write(html); win.document.close(); setTimeout(() => { try{ win.print(); }catch(e){} }, 400); }

  function csv(){
    if(!last) return;
    const rows = [['Pared','Pieza','Cantidad','Longitudes (cm)']];
    last.walls.forEach(w => w.items.forEach(i => rows.push([w.name, i.nombre, i.count, i.lengths.map(x => x.toFixed(1)).join(' | ')])));
    rows.push([]); rows.push(['PLAN DE CORTE']);
    rows.push(['Tabla','Largo (cm)','Sobrante (cm)','Origen','Cortes']);
    last.cuts.plan.forEach(b => {
      const origen = b.isFromOffcut ? 'sobrante reutilizado' : 'tabla comercial';
      const cortes = b.parts.map(p => `${p.type} ${p.len.toFixed(1)}`).join(' | ');
      rows.push([b.number, (b.length||0).toFixed(1), b.remaining.toFixed(1), origen, cortes]);
    });
    if(Array.isArray(last.cuts.unusedOffcutsSummary) && last.cuts.unusedOffcutsSummary.length){
      rows.push([]); rows.push(['SOBRANTES NO REUTILIZADOS']);
      rows.push(['Largo (cm)','Cantidad','Total (cm)']);
      last.cuts.unusedOffcutsSummary.forEach(u => rows.push([u.length, u.qty, (u.length*u.qty).toFixed(1)]));
    }
    if(last.plates && last.plates.totalsArray && last.plates.totalsArray.length){
      rows.push([]); rows.push(['PLACAS']);
      rows.push(['Placa','Material','Área (m²)','Placas base','Placas con desperdicio']);
      last.plates.totalsArray.forEach(t => { rows.push([t.plate.name, t.plate.type+' '+t.plate.thickness+'mm', t.area.toFixed(2), t.platesBase, t.platesWaste]); });
    }
    const data = rows.map(r => r.map(v => '"'+String(v).replace(/"/g,'""')+'"').join(';')).join('\n');
    download(new Blob(['\ufeff'+data], { type:'text/csv;charset=utf-8' }), 'woodframing_computo.csv');
  }

  function download(blob, name){ const a = document.createElement('a'), url = URL.createObjectURL(blob); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }

  $('calculate').onclick = () => { try{ calc(); }catch(e){ alert('Error al calcular: ' + e.message); } };
  $('csvBtn').onclick = csv;
  $('summaryPdfBtn').onclick = openSummaryPdf;
  $('visualPdfBtn').onclick = openVisualGuidePdf;
  $('cuttingPdfBtn').onclick = openCuttingPlanPdf;
  $('printBtn').onclick = () => window.print();
  $('backupBtn').onclick = () => { const data = { version:9, exportedAt:new Date().toISOString(), project:project }; download(new Blob([JSON.stringify(data,null,2)], { type:'application/json' }), 'woodframing_'+slugify(project.name||'proyecto')+'.json'); };

  function slugify(s){ return String(s||'proyecto').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'')||'proyecto'; }

  $('themeBtn').onclick = () => {
    document.body.classList.toggle('dark');
    try{ localStorage.setItem('woodframing_theme_v7', document.body.classList.contains('dark')?'dark':'light'); clearStorageFailure('theme'); }
    catch(e){ showStorageFailure('theme', 'No se pudo guardar el tema.', e); }
  };
  $('undoBtn').onclick = undoLast;

  document.querySelectorAll('[data-panel]').forEach(b => b.onclick = () => {
    document.querySelectorAll('[data-panel]').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('.panel').forEach(x => x.classList.toggle('active', x.id === b.dataset.panel));
    updateFabVisibility(b.dataset.panel);
  });

  ensureTooltip();
  loadDB();
  bindActiveProject();
  $('showDims').checked = !!prefs.showDims;
  $('showNames').checked = !!prefs.showNames;
  applyProjectToDOM();
  renderProjectSwitcher();
  renderWalls();
  renderPlan();
  setupPlanZoom();
  updateFabVisibility('walls');
  updateUndoButton();
  if(localStorage.getItem('woodframing_theme_v7') === 'dark') document.body.classList.add('dark');
})();
