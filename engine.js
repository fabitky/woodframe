'use strict';
(function(window){
  const PALETTE = {
    'Solera':'#1f4e79','Solera inferior':'#1f4e79','Solera superior':'#2a6fb0','Segunda solera superior':'#2a6fb0',
    'Solera de jamba (puerta)':'#7b4d9e',
    'Montante común':'#e07a2c','Montante lateral completo':'#c0392b','Jamba de apoyo':'#7b4d9e','Jamba de alféizar':'#5c3b7a',
    'Dintel':'#2d8b57','Dintel acostado':'#3aa36b','Alféizar':'#1c8c8c','Montante corto superior':'#b8458c','Montante corto inferior':'#a03c7a',
    'Cadeneta':'#d4a017','Refuerzo encuentro L':'#8e44ad','Refuerzo encuentro T':'#2980b9',
    'Bloqueo de empalme':'#b8930a',
    'Gable - rafter':'#0f766e','Gable - montante':'#14b8a6'
  };

  function pieceColor(type){ return PALETTE[type] || '#888'; }

  function wallEnds(w){
    const a = (Number(w.angle)||0) * Math.PI/180;
    const dx = Math.cos(a), dy = Math.sin(a);
    return [
      { x: Number(w.x)||0, y: Number(w.y)||0 },
      { x: (Number(w.x)||0) + w.width*dx, y: (Number(w.y)||0) + w.width*dy }
    ];
  }

  function pointSegmentDistance(p, a, b){
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx*dx + dy*dy;
    if(!l2) return Math.hypot(p.x - a.x, p.y - a.y);
    const t = Math.max(0, Math.min(1, ((p.x - a.x)*dx + (p.y - a.y)*dy) / l2));
    return Math.hypot(p.x - (a.x + t*dx), p.y - (a.y + t*dy));
  }

  function detectJunctions(walls, tol){
    const out = [];
    for(let i=0; i<walls.length; i++){
      for(let j=i+1; j<walls.length; j++){
        const a = walls[i], b = walls[j];
        const ae = wallEnds(a), be = wallEnds(b);
        let found = false;
        for(let ai=0; ai<2; ai++) for(let bi=0; bi<2; bi++){
          const d = Math.hypot(ae[ai].x - be[bi].x, ae[ai].y - be[bi].y);
          if(d <= tol){
            out.push({ type:'L', a, b, wallA:a.id, wallB:b.id, x:(ae[ai].x+be[bi].x)/2, y:(ae[ai].y+be[bi].y)/2, endA:ai===0?'start':'end', endB:bi===0?'start':'end', tol });
            found = true;
          }
        }
        if(found) continue;
        for(let ai=0; ai<2; ai++){
          const d = pointSegmentDistance(ae[ai], be[0], be[1]);
          const dAstart = Math.hypot(ae[ai].x - be[0].x, ae[ai].y - be[0].y);
          const dAend = Math.hypot(ae[ai].x - be[1].x, ae[ai].y - be[1].y);
          if(d <= tol && dAstart > tol && dAend > tol){
            out.push({ type:'T', a, b, wallA:a.id, wallB:b.id, x:ae[ai].x, y:ae[ai].y, endA:ai===0?'start':'end', endB:'mid', tol });
            found = true;
          }
        }
        for(let bi=0; bi<2; bi++){
          const d = pointSegmentDistance(be[bi], ae[0], ae[1]);
          const dBstart = Math.hypot(be[bi].x - ae[0].x, be[bi].y - ae[0].y);
          const dBend = Math.hypot(be[bi].x - ae[1].x, be[bi].y - ae[1].y);
          if(d <= tol && dBstart > tol && dBend > tol){
            out.push({ type:'T', a:b, b:a, wallA:b.id, wallB:a.id, x:be[bi].x, y:be[bi].y, endA:bi===0?'start':'end', endB:'mid', tol });
            found = true;
          }
        }
      }
    }
    return out;
  }

  function gableProfilePoints(w, g={}){
    if(!w?.gableEnabled || !(Number(w.width)>0)) return [];
    const width = Number(w.width);
    const profile = w.gableProfile || 'custom';
    if(profile === 'custom') return [{x:0,y:Math.max(0,Number(w.gableLeft)||0)},{x:width,y:Math.max(0,Number(w.gableRight)||0)}];
    const mode = w.gableMeasureMode || 'height';
    const pitch = Number(w.gablePitch)>0 ? Number(w.gablePitch) : Number(g.gablePitch)||6;
    const position = profile === 'gable' ? 50 : Math.max(5,Math.min(95,Number(w.gablePeakPosition)||50));
    const peakX = width*position/100;
    const rise = mode === 'pitch'
      ? (profile === 'mono' ? width : Math.min(peakX,width-peakX))*pitch/12
      : Math.max(0,Number(w.gableRise)||0);
    if(profile === 'mono') return [{x:0,y:0},{x:width,y:rise}];
    return [{x:0,y:0},{x:peakX,y:rise},{x:width,y:0}];
  }

  function gableRoofPoints(w,g={}){
    const points=gableProfilePoints(w,g);
    if(points.length<2)return points;
    const leftOverhang=Math.max(0,Number(w.gableOverhangLeft)||0);
    const rightOverhang=Math.max(0,Number(w.gableOverhangRight)||0);
    const first=points[0], second=points[1], penultimate=points[points.length-2], last=points[points.length-1];
    const leftSlope=(second.y-first.y)/Math.max(1e-9,second.x-first.x);
    const rightSlope=(last.y-penultimate.y)/Math.max(1e-9,last.x-penultimate.x);
    return [
      ...(leftOverhang?[{x:-leftOverhang,y:first.y-leftSlope*leftOverhang}]:[]),
      ...points,
      ...(rightOverhang?[{x:last.x+rightOverhang,y:last.y+rightSlope*rightOverhang}]:[])
    ];
  }

  function gableHeightAt(w, x, g={}){
    const points = gableProfilePoints(w,g);
    if(!points.length) return 0;
    const px = Math.max(0,Math.min(Number(w.width)||0,Number(x)||0));
    for(let i=0;i<points.length-1;i++){
      const a=points[i], b=points[i+1];
      if(px<=b.x+1e-9){
        const t=(px-a.x)/Math.max(1e-9,b.x-a.x);
        return a.y+(b.y-a.y)*t;
      }
    }
    return points[points.length-1].y;
  }

  function hasGable(w){
    return !!(w?.gableEnabled && gableProfilePoints(w).some(point=>point.y>0));
  }

  function gableBandArea(w,xStart,xEnd,yStart,yEnd,g={}){
    const points=gableProfilePoints(w,g);
    if(!points.length || xEnd<=xStart || yEnd<=yStart) return 0;
    const breaks=[xStart,xEnd];
    points.forEach(point=>{if(point.x>xStart&&point.x<xEnd)breaks.push(point.x);});
    const profileAt=x=>gableHeightAt(w,x,g);
    for(let i=0;i<points.length-1;i++){
      const a=points[i],b=points[i+1];
      if(Math.abs(b.y-a.y)<1e-9)continue;
      for(const y of [yStart,yEnd]){
        const t=(y-a.y)/(b.y-a.y), x=a.x+t*(b.x-a.x);
        if(t>0&&t<1&&x>xStart&&x<xEnd)breaks.push(x);
      }
    }
    breaks.sort((a,b)=>a-b);
    const visible=x=>Math.max(0,Math.min(yEnd-yStart,profileAt(x)-yStart));
    let area=0;
    for(let i=0;i<breaks.length-1;i++){
      const a=breaks[i],b=breaks[i+1];
      area+=(visible(a)+visible(b))*0.5*(b-a);
    }
    return area;
  }

  function gableArea(w,g={}){
    const points=gableProfilePoints(w,g);
    let area=0;
    for(let i=0;i<points.length-1;i++) area+=(points[i].y+points[i+1].y)*0.5*(points[i+1].x-points[i].x);
    return area;
  }

  function openingAreaInWall(w,o){
    const y0=Math.max(0,Number(o.type==='door'?0:o.sill)||0);
    const y1=y0+(Number(o.height)||0);
    return Math.max(0,Math.min(Number(w.height)||0,y1)-Math.min(Number(w.height)||0,y0))*Math.max(0,Math.min(Number(w.width)||0,(Number(o.x)||0)+(Number(o.width)||0))-Math.max(0,Number(o.x)||0));
  }

  function openingAreaInGable(w,o,g={}){
    const y0=Math.max(0,(Number(o.type==='door'?0:o.sill)||0)-(Number(w.height)||0));
    const y1=Math.max(0,(Number(o.type==='door'?0:o.sill)||0)+(Number(o.height)||0)-(Number(w.height)||0));
    const x0=Math.max(0,Number(o.x)||0), x1=Math.min(Number(w.width)||0,(Number(o.x)||0)+(Number(o.width)||0));
    return gableBandArea(w,x0,x1,y0,y1,g);
  }

  function validateWall(w, g){
    const sectionDepth = Number(w.depth) > 0
      ? Number(w.depth)
      : (w.wallType === 'internal' ? Number(g.internalDepth) : Number(g.externalDepth)) || Number(g.depth);
    const errs = []; const f = g.face/10, d = sectionDepth/10;
    if(!Number.isFinite(d) || d < 2 || d > 100) errs.push(`${w.name}: la profundidad de sección debe estar entre 20 y 1000 mm.`);
    if(!(w.width > g.face/5)) errs.push(`${w.name}: largo insuficiente.`);
    // Soleras acostadas: inferior y superiores consumen f cada una.
    if(!(w.height > (g.topLayers+1)*f)) errs.push(`${w.name}: altura insuficiente para la sección y las soleras configuradas.`);
    if(w.gableEnabled){
      const profile=gableProfilePoints(w,g);
      if(!profile.some(point=>point.y>0)) errs.push(`${w.name}: el frontón necesita una altura positiva.`);
      if(!['custom','gable','asymmetric','mono'].includes(w.gableProfile||'custom')) errs.push(`${w.name}: el perfil de frontón no es válido.`);
      if(w.gableProfile==='custom'&&((Number(w.gableLeft)||0)<0||(Number(w.gableRight)||0)<0)) errs.push(`${w.name}: las alturas del perfil personalizado no pueden ser negativas.`);
      const effectivePitch=Number(w.gablePitch===undefined?(g.gablePitch??6):w.gablePitch);
      if(w.gableMeasureMode==='pitch'&&(!Number.isFinite(effectivePitch)||effectivePitch<0.1||effectivePitch>24)) errs.push(`${w.name}: la pendiente debe estar entre 0,1:12 y 24:12.`);
      if(w.gableMeasureMode==='height'&&w.gableProfile!=='custom'&&(!(Number(w.gableRise)>0)||Number(w.gableRise)>1000)) errs.push(`${w.name}: la altura de cumbrera debe estar entre 0 y 1000 cm.`);
      if(w.gableProfile==='asymmetric'&&(!(Number(w.gablePeakPosition)>=5)||Number(w.gablePeakPosition)>95)) errs.push(`${w.name}: la posición de cumbrera debe estar entre 5% y 95%.`);
      if(['gableOverhangLeft','gableOverhangRight'].some(key=>Number(w[key]||0)<0||Number(w[key]||0)>200)) errs.push(`${w.name}: los aleros deben estar entre 0 y 200 cm.`);
      if(w.gablePitch!==undefined&&(!Number.isFinite(Number(w.gablePitch))||Number(w.gablePitch)<0.1||Number(w.gablePitch)>24)) errs.push(`${w.name}: la pendiente debe estar entre 0,1:12 y 24:12.`);
    }
    const sorted = [...w.openings].sort((a,b)=>a.x-b.x);
    for(let i=0; i<sorted.length; i++){
      const o = sorted[i], label = `${w.name}: abertura ${i+1}`;
      if(o.headerDepthIn !== undefined && (!Number.isFinite(Number(o.headerDepthIn)) || Number(o.headerDepthIn) <= 0 || Number(o.headerDepthIn) > 40)) {
        errs.push(`${label}: la altura de canto del dintel debe estar entre 0,1 y 40 pulgadas.`);
      }
      if(o.headerLayers !== undefined && ![1,2,3].includes(Number(o.headerLayers))) {
        errs.push(`${label}: el dintel debe tener 1, 2 o 3 capas.`);
      }
      if(o.x < 0 || o.x+o.width > w.width) errs.push(`${label} está fuera de los límites de la pared.`);
      if(o.width <= 0 || o.height <= 0) errs.push(`${label} tiene dimensiones inválidas.`);
      if(o.sill < 0 || o.sill+o.height > w.height + (w.gableEnabled ? Math.max(...gableProfilePoints(w,g).map(point=>point.y),0) : 0)) errs.push(`${label} supera la altura disponible de la pared.`);
      if(o.x < g.face/10 || o.x+o.width > w.width - g.face/10) errs.push(`${label} no deja espacio para los montantes laterales completos.`);
      if(o.type === 'door' && o.sill !== 0) errs.push(`${label}: una puerta debe tener antepecho 0.`);
      const headerD = Number.isFinite(Number(o.headerDepthIn)) && Number(o.headerDepthIn) > 0
        ? Number(o.headerDepthIn) * 2.54
        : d;
      // Dintel compuesto por encima de la abertura: f (acostada) + capas de canto.
      // La luz libre de la abertura (sill → sill+height) queda intacta.
      if(o.sill+o.height > w.height+0.01){
        const headerSupport=Math.max(1,Number(o.jackStuds)||1)*f;
        const headerLeft=Math.max(0,o.x-headerSupport),headerRight=Math.min(w.width,o.x+o.width+headerSupport);
        const roofMin=Math.min(gableHeightAt(w,headerLeft,g),gableHeightAt(w,headerRight,g))+w.height;
        if(!w.gableEnabled || o.sill+o.height+f+headerD > roofMin+0.01) errs.push(`${label}: el vano y su dintel superan la pendiente disponible del frontón.`);
      }else if(o.sill+o.height + f + headerD + g.topLayers*f > w.height+0.01){
        errs.push(`${label}: no queda altura suficiente para el dintel y la solera superior.`);
      }
      if(i && sorted[i-1].x + sorted[i-1].width > o.x) errs.push(`${w.name}: hay aberturas superpuestas.`);
      if(o.width < g.face/10*2) errs.push(`${label} es demasiado angosta para la sección seleccionada.`);
      if(i && o.x - (sorted[i-1].x + sorted[i-1].width) < g.face/10*2) errs.push(`${w.name}: las aberturas ${i} y ${i+1} están demasiado próximas para resolver apoyos independientes; revisá el detalle.`);
    }
    return errs;
  }

  let pieceId = 1;
  function makePiece(type, x, y, len, axis='v', extra={}){
    return { id:'p'+(pieceId++), type, x, y, len, axis, ...extra };
  }

  function headerDepthCm(op, wallDepthMm){
    const inches = Number(op.headerDepthIn);
    return Number.isFinite(inches) && inches > 0 ? inches*2.54 : wallDepthMm/10;
  }

  function computeOpeningFraming(op, g, wallHeight){
    const f = g.face/10; const d = g.depth/10;
    const headerD = headerDepthCm(op, g.depth);
    // Soleras acostadas: inferior 0→f; topLayers superiores w.height-topLayers*f→w.height.
    const baseTop = f;
    const topBottom = wallHeight - g.topLayers*f;
    const isDoor = op.type !== 'window';
    const sill = isDoor ? 0 : Math.max(0, op.sill||0);
    const headerBottom = sill + op.height;
    const nJacks = Math.max(1, op.jackStuds || 1);
    const pieces = [];

    pieces.push({ role:'Montante lateral completo', x:op.x - f - nJacks*f, y:baseTop, len:topBottom - baseTop, axis:'v', section:{w:f,d:d}, side:'left' });
    pieces.push({ role:'Montante lateral completo', x:op.x + op.width + nJacks*f, y:baseTop, len:topBottom - baseTop, axis:'v', section:{w:f,d:d}, side:'right' });

    const jackLen = Math.max(0, headerBottom - baseTop);
    for(let k=0; k<nJacks; k++){
      pieces.push({ role:'Jamba de apoyo', x:op.x - (k+1)*f, y:baseTop, len:jackLen, axis:'v', section:{w:f,d:d}, side:'left' });
    }
    for(let k=0; k<nJacks; k++){
      pieces.push({ role:'Jamba de apoyo', x:op.x + op.width + k*f, y:baseTop, len:jackLen, axis:'v', section:{w:f,d:d}, side:'right' });
    }

    const headerLeftX = op.x - nJacks*f;
    const headerWidth = op.width + 2*nJacks*f;

    // Dintel compuesto COMPLETO por encima de la abertura (luz libre intacta):
    //   1) Pieza acostada justo arriba de headerBottom: y = headerBottom → headerBottom + f
    //   2) Las capas configuradas de piezas de canto (mismo y, distinto layerIndex)
    //      → visualmente una banda de headerD de alto; van lado a lado en profundidad.
    //      y = headerBottom + f → headerBottom + f + headerD
    pieces.push({
      role:'Dintel acostado',
      x:headerLeftX,
      y:headerBottom,
      len:headerWidth,
      axis:'h',
      layerIndex:0,
      section:{w:f,d:d}
    });
    const headerLayers = [1,2,3].includes(Number(op.headerLayers)) ? Number(op.headerLayers) : g.headerLayers;
    for(let layer=0; layer<headerLayers; layer++){
      pieces.push({
        role:'Dintel',
        x:headerLeftX,
        y:headerBottom + f,
        len:headerWidth,
        axis:'h',
        layerIndex:layer + 1,
        section:{w:f,d:headerD}
      });
    }

    if(!isDoor && sill > 0){
      const sillLayers = g.sillLayers;
      const sillLeftX = op.x - nJacks*f;
      const sillWidth = op.width + 2*nJacks*f;
      // Alféizar acostado: cada capa ocupa f de alto, apiladas desde sill - sillLayers*f → sill.
      for(let layer=0; layer<sillLayers; layer++){
        pieces.push({
          role:'Alféizar',
          x:sillLeftX,
          y:sill - (layer+1)*f,
          len:sillWidth,
          axis:'h',
          layerIndex:layer,
          section:{w:f,d:d}
        });
      }
      const jackSillLen = Math.max(0, (sill - sillLayers*f) - baseTop);
      if(jackSillLen > 0.1){
        for(let k=0; k<nJacks; k++){
          pieces.push({ role:'Jamba de alféizar', x:op.x - (k+1)*f, y:baseTop, len:jackSillLen, axis:'v', section:{w:f,d:d}, side:'left' });
        }
        for(let k=0; k<nJacks; k++){
          pieces.push({ role:'Jamba de alféizar', x:op.x + op.width + k*f, y:baseTop, len:jackSillLen, axis:'v', section:{w:f,d:d}, side:'right' });
        }
      }
    }

    return { pieces };
  }

  function reconcileWallPieces(wallWidth, allPieces, f, openings){
    const EPS = 0.5;
    const priority = {
      'Montante lateral completo': 4,
      'Jamba de apoyo': 3,
      'Jamba de alféizar': 2,
      'Montante común': 1
    };
    const jambBlocks = (openings||[]).map(o => {
      const nJ = Math.max(1, o.jackStuds||1);
      return { left: o.x - f - nJ*f, right: o.x + o.width + nJ*f + f };
    });
    const insideJamb = (x) => jambBlocks.some(b => x >= b.left - EPS && x + f <= b.right + EPS);

    const valid = allPieces.filter(p => {
      const right = p.axis === 'v' ? p.x + f : p.x + p.len;
      if(!(p.x >= -EPS && right <= wallWidth + EPS && p.len > EPS)) return false;
      if(p.role === 'Montante común' && insideJamb(p.x)) return false;
      return true;
    });

    const byKey = new Map();
    for(const p of valid){
      const key = p.axis === 'v'
        ? `v|${Math.round(p.x*100)}`
        : `h|${Math.round(p.x*100)}|${Math.round(p.y*100)}|${Math.round(p.len*100)}|${p.layerIndex ?? ''}`;
      const prev = byKey.get(key);
      if(!prev || (priority[p.role]||0) > (priority[prev.role]||0)){
        byKey.set(key, p);
      }
    }
    return [...byKey.values()];
  }

  function splitPlateByStock({typeName, xStart, xEnd, y, totalLen, axis, maxStockCm, supportXs, skipRanges}){
    const out = []; const skips = (skipRanges||[]).slice().sort((a,b)=>a[0]-b[0]);
    const segments = []; let cur = xStart;
    for(const [s,e] of skips){ if(s > cur+0.01) segments.push([cur,s]); cur = Math.max(cur,e); }
    if(cur < xEnd-0.01) segments.push([cur,xEnd]);
    if(!segments.length) return out;
    for(const [s0,s1] of segments){
      const segLen = s1-s0; if(segLen <= 0.01) continue;
      if(!(maxStockCm > 0) || segLen <= maxStockCm+1e-6){ out.push({type:typeName, x:s0, y, len:segLen, axis}); continue; }
      const toleranciaEmpalme = Math.max(30, maxStockCm*0.05);
      let cursor = s0;
      while(true){
        const restante = s1-cursor;
        if(restante <= maxStockCm+1e-6){ if(restante > 0.01) out.push({type:typeName, x:cursor, y, len:restante, axis}); break; }
        const tentativo = cursor+maxStockCm; let mejor=null, mejorDist=Infinity;
        for(const sx of supportXs){ if(sx <= cursor+0.5) continue; const d = tentativo-sx; if(d >= 0 && d <= toleranciaEmpalme && d < mejorDist){ mejorDist=d; mejor=sx; } }
        const corte = mejor !== null ? mejor : tentativo; const len = corte-cursor;
        if(len > 0.01) out.push({type:typeName, x:cursor, y, len, axis});
        cursor = corte;
      }
    }
    return out;
  }

  function splitPlateWithForcedCuts({typeName, xStart, xEnd, y, axis, maxStockCm, forcedCuts, supportXs}){
    const out = []; const cuts = (forcedCuts||[]).slice().sort((a,b)=>a-b);
    const allCuts = [xStart, ...cuts.filter(c => c > xStart+0.01 && c < xEnd-0.01), xEnd];
    for(let i=0; i<allCuts.length-1; i++){
      const s = allCuts[i], e = allCuts[i+1]; const len = e-s; if(len <= 0.01) continue;
      if(len <= maxStockCm+1e-6){ out.push({type:typeName, x:s, y, len, axis}); continue; }
      const subPieces = splitPlateByStock({typeName, xStart:s, xEnd:e, y, totalLen:len, axis, maxStockCm, supportXs});
      subPieces.forEach(p => out.push(p));
    }
    return out;
  }

  function splitRafterByStock({w,g,H,maxStockCm,gableStudXs}){
    const out=[],points=gableRoofPoints(w,g),supports=[...gableStudXs,...points.map(point=>point.x)].sort((a,b)=>a-b);
    for(let i=0;i<points.length-1;i++){
      const a=points[i],b=points[i+1],dx=b.x-a.x,dy=b.y-a.y;
      const segmentLength=Math.hypot(dx,dy);
      if(segmentLength<=0.01)continue;
      let cursor=0;
      while(cursor<segmentLength-0.01){
        let end=Math.min(segmentLength,cursor+(maxStockCm>0?maxStockCm:segmentLength));
        if(end<segmentLength-0.01){
          const targetX=a.x+dx*(end/segmentLength),tolerance=Math.max(30,(maxStockCm||segmentLength)*0.05);
          const candidates=supports.filter(x=>x>a.x+dx*(cursor/segmentLength)+0.5&&x<targetX+0.01&&Math.abs(x-targetX)<=tolerance);
          if(candidates.length){
            const chosen=candidates.reduce((best,x)=>Math.abs(x-targetX)<Math.abs(best-targetX)?x:best,candidates[0]);
            end=dx===0?end:(chosen-a.x)/dx*segmentLength;
          }
        }
        const t0=cursor/segmentLength,t1=end/segmentLength;
        const x0=a.x+dx*t0,x1=a.x+dx*t1,y0=H+a.y+dy*t0,y1=H+a.y+dy*t1;
        if(end-cursor>0.01)out.push(makePiece('Gable - rafter',x0,y0,end-cursor,'diag',{xEnd:x1,yEnd:y1}));
        cursor=end;
      }
    }
    return out;
  }

  function buildGable(w, g){
    const pieces = []; if(!hasGable(w)) return pieces;
    const H = +w.height||0, f = g.face/10, spacing=Number(g.gableStudSpacing??g.spacing), xs = [];
    for(let x = spacing; x < w.width-spacing+0.01; x += spacing){ if(x >= f && x <= w.width-f) xs.push(x); }
    if(f <= w.width/2) xs.push(f);
    if(w.width-f > w.width/2) xs.push(w.width-f);
    gableProfilePoints(w,g).slice(1,-1).forEach(point=>xs.push(point.x));
    xs.sort((a,b)=>a-b); const dedup = []; for(const x of xs){ if(x>=0&&x<=w.width&&(!dedup.length || x-dedup[dedup.length-1] > 0.5)) dedup.push(x); }
    const stockCmList = [...new Set(g.stockLengths.split(',').map(x=>+x.trim()).filter(x=>x>0))].sort((a,b)=>a-b);
    const maxStockCm = stockCmList.length ? stockCmList[stockCmList.length-1] : 0;
    const rafterPieces = splitRafterByStock({w,g,H,maxStockCm,gableStudXs:dedup});
    const rafterLayers=Math.max(1,Math.min(3,Number(g.gableRafterLayers)||1));
    for(let layer=1;layer<=rafterLayers;layer++)rafterPieces.forEach(p=>pieces.push({...p,id:'p'+(pieceId++),layerIndex:layer}));
    for(const x of dedup){
      const topY = H + gableHeightAt(w,x,g);
      let segments=[[H,topY]];
      for(const op of (w.openings||[])){
        if(x<Number(op.x)-0.01||x>Number(op.x)+Number(op.width)+0.01)continue;
        const sill=op.type==='door'?0:Number(op.sill)||0;
        const openingBottom=sill+Number(op.height||0);
        const headerTop=openingBottom+f+headerDepthCm(op,g.depth);
        const cutStart=Math.max(H,sill),cutEnd=Math.min(topY,headerTop);
        if(cutEnd<=cutStart)continue;
        segments=segments.flatMap(([a,b])=>cutEnd<=a||cutStart>=b?[[a,b]]:[[a,Math.min(b,cutStart)],[Math.max(a,cutEnd),b]].filter(([lo,hi])=>hi-lo>5));
      }
      segments.forEach(([bottom,top])=>{if(top-bottom>5)pieces.push(makePiece('Gable - montante',x-f/2,bottom,top-bottom,'v'));});
    }
    return pieces;
  }

  function calcWall(w, g){
    const sectionDepth = Number(w.depth) > 0
      ? Number(w.depth)
      : (w.wallType === 'internal' ? Number(g.internalDepth) : Number(g.externalDepth)) || g.depth;
    g = { ...g, depth:sectionDepth };
    const f = g.face/10, d = g.depth/10;
    // Soleras acostadas: inferior 0→f; topLayers superiores desde w.height - topLayers*f.
    // Montantes: de baseTop=f a topBottom=w.height - topLayers*f.
    const topH = g.topLayers*f, baseTop = f, topBottom = w.height-topH;
    const pieces = [], warnings = [];
    const add = (type, x, y, len, axis='v', extra={}) => pieces.push(makePiece(type, x, y, len, axis, extra));
    const stockCmList = [...new Set(g.stockLengths.split(',').map(x=>+x.trim()).filter(x=>x>0))].sort((a,b)=>a-b);
    const maxStockCm = stockCmList.length ? stockCmList[stockCmList.length-1] : 0;
    if(!maxStockCm) warnings.push('No hay longitudes comerciales válidas configuradas: las soleras no se dividirán.');
    const openings = w.openings.map(o => {
      const headerD = headerDepthCm(o, g.depth);
      return { ...o, headerLayers:[1,2,3].includes(Number(o.headerLayers)) ? Number(o.headerLayers) : g.headerLayers, headerDepthCm:headerD, headerBottom:o.sill+o.height, headerTop:o.sill+o.height+f+headerD };
    });
    const doorSkips = (g.bottomPlateInterrupted === 'si') ? openings.filter(o => o.type === 'door').map(o => [o.x, o.x+o.width]) : [];
    const grid = []; grid.push(f/2);
    let gx = f/2 + g.spacing;
    while(gx < w.width - f/2 - 0.5){ grid.push(gx); gx += g.spacing; }
    if(grid[grid.length-1] < w.width - f/2 - 0.5) grid.push(w.width - f/2);
    const allPieces = [];
    for(const gx of grid){ allPieces.push({ role:'Montante común', x:gx-f/2, y:baseTop, len:Math.max(0, topBottom-baseTop), axis:'v', section:{w:f,d:d} }); }
    for(const op of openings){ const framing = computeOpeningFraming(op, g, w.height); allPieces.push(...framing.pieces); }
    const reconciled = reconcileWallPieces(w.width, allPieces, f, openings);
    for(const p of reconciled){ add(p.role, p.x, p.y, p.len, p.axis, { section:p.section, side:p.side, layerIndex:p.layerIndex }); }
    const bottomPlatePieces = splitPlateByStock({typeName:'Solera inferior', xStart:0, xEnd:w.width, y:0, totalLen:w.width, axis:'h', maxStockCm, supportXs:[], skipRanges:doorSkips});
    bottomPlatePieces.forEach(p => add(p.type, p.x, p.y, p.len, p.axis));
    if(g.bottomPlateInterrupted === 'si'){
      for(const o of openings.filter(o => o.type === 'door')){
        const returnLen = Math.max(0, o.height-d);
        if(returnLen > 0.1){ add('Solera de jamba (puerta)', o.x-f, baseTop, returnLen); add('Solera de jamba (puerta)', o.x+o.width, baseTop, returnLen); }
      }
    }
    const allStudCenters = grid.sort((a,b)=>a-b);
    if(g.topLayers >= 1){
      // Capa 1 acostada: y = w.height - f → w.height
      const layer1Y = w.height - f;
      const layer1 = splitPlateByStock({typeName:'Solera superior', xStart:0, xEnd:w.width, y:layer1Y, totalLen:w.width, axis:'h', maxStockCm, supportXs:allStudCenters});
      layer1.forEach(p => add('Solera superior', p.x, layer1Y, p.len, 'h'));
      if(g.topLayers >= 2){
        // Capa 2 acostada: y = w.height - 2f → w.height - f
        const layer2Y = w.height - 2*f;
        const layer1Cuts = layer1.map(p => p.x+p.len).filter(c => c < w.width-0.01);
        const layer2ForcedCuts = [];
        for(const c of layer1Cuts){
          let best=null, bestDist=Infinity;
          for(const sx of allStudCenters){ const dist = Math.abs(sx-c); if(dist >= g.spacing && dist < bestDist){ bestDist=dist; best=sx; } }
          if(best !== null && !layer2ForcedCuts.some(x => Math.abs(x-best) < 0.5)) layer2ForcedCuts.push(best);
        }
        const layer2Pieces = splitPlateWithForcedCuts({typeName:'Segunda solera superior', xStart:0, xEnd:w.width, y:layer2Y, axis:'h', maxStockCm, forcedCuts:layer2ForcedCuts, supportXs:allStudCenters});
        layer2Pieces.forEach(p => add('Segunda solera superior', p.x, layer2Y, p.len, 'h'));
        // Bloqueo de empalme: apoyado sobre capa 2, espesor vertical f
        for(const cutX of layer2ForcedCuts){ if(cutX > 0.5 && cutX < w.width-0.5){ add('Bloqueo de empalme', cutX-f/2, layer2Y - f, f, 'h'); } }
        if(layer2ForcedCuts.length > 0) warnings.push('Doble solera superior: empalmes desplazados entre capas. Se agregaron bloqueos de empalme.');
      }
    }
    for(const op of openings){
      const isDoor = op.type !== 'window';
      const sill = isDoor ? 0 : (op.sill||0);
      const headerBottom = sill+op.height;
      const headerTop = op.headerTop;
      const xL = op.x, xR = op.x+op.width;
      if(!isDoor && sill > g.sillLayers*f + 0.1){
        // Montantes cortos inferiores: desde baseTop hasta el techo del alféizar (sill - sillLayers*f)
        const lowerTop = sill - g.sillLayers*f;
        const lowLen = Math.max(0, lowerTop - baseTop);
        if(lowLen > 0.1){
          const positions = grid.filter(px => px > xL+f+0.5 && px < xR-f-0.5);
          for(const px of positions){ add('Montante corto inferior', px-f/2, baseTop, lowLen); }
        }
      }
      const upperLen = Math.max(0, topBottom - headerTop);
      if(upperLen > 0.1){
        const positions = grid.filter(px => px > xL+f+0.5 && px < xR-f-0.5);
        for(const px of positions){ add('Montante corto superior', px-f/2, headerTop, upperLen); }
      }
    }
    if(g.blocking === 'si' && g.blockingSpacing > 0){
      const vertical = pieces.filter(p => p.axis === 'v' && p.len > 0);
      for(let y = baseTop+g.blockingSpacing; y < topBottom-d/2; y += g.blockingSpacing){
        const centersAtY = [...new Set(vertical.filter(p => y >= p.y-0.01 && y <= p.y+p.len+0.01).map(p => Math.round((p.x+f/2)*100)/100))].sort((a,b)=>a-b);
        for(let i=0; i<centersAtY.length-1; i++){
          const a = centersAtY[i], b = centersAtY[i+1];
          if(b-a <= f+0.1) continue;
          const crosses = openings.some(o => y > o.sill && y < o.headerTop && b > o.x && a < o.x+o.width);
          if(!crosses) add('Cadeneta', a+f/2, y-f/2, b-a-f, 'h');
        }
      }
    }
    const gablePieces = buildGable(w, g); gablePieces.forEach(p => pieces.push(p));
    if(hasGable(w)) warnings.push('Frontón agregado: cabios según el perfil y el alero, divididos por largos comerciales; montantes modulados y recortados alrededor de las aberturas.');
    for(const op of openings){
      const nJ = Math.max(1, op.jackStuds||1);
      const kings = pieces.filter(p => (p.type === 'Montante lateral completo') && (Math.abs(p.x - (op.x - f - nJ*f)) < 0.5 || Math.abs(p.x - (op.x + op.width + nJ*f)) < 0.5));
      if(kings.length < 2){ warnings.push(`Abertura en x=${op.x.toFixed(1)}: faltan king studs. Revisá la geometría.`); }
    }
    if(openings.length) warnings.push('No se generó diagonal de madera automática: hay aberturas y el arriostramiento debe definirse por paños y verificarse estructuralmente.');
    else warnings.push('El arriostramiento no se dimensiona automáticamente en esta versión; definir el sistema según cálculo estructural.');
    const byType = {}; pieces.forEach(p => { (byType[p.type] ??= []).push(p); });
    const items = Object.entries(byType).map(([nombre, arr]) => ({
      nombre, count: arr.length, lengths: arr.map(p => p.len), avgLen: arr.reduce((s,p)=>s+p.len,0)/arr.length, maxLen: Math.max(...arr.map(p=>p.len)), pieces: arr
    }));
    const areaWall = w.width*w.height/10000;
    const areaGable = hasGable(w) ? gableArea(w,g)/10000 : 0;
    const gross = areaWall + areaGable;
    const openingArea=openings.reduce((sum,opening)=>sum+openingAreaInWall(w,opening)+openingAreaInGable(w,opening,g),0);
    const net = Math.max(0,w.width*w.height/10000+areaGable-openingArea/10000);
    const profile=gableProfilePoints(w,g);
    const rise=profile.reduce((max,point)=>Math.max(max,point.y),0);
    return { name:w.name, width:w.width, height:w.height, depth:g.depth, wallType:w.wallType, faces:w.faces, hasGable:hasGable(w), gableEnabled:hasGable(w), gableProfile:w.gableProfile||'custom', gableMeasureMode:w.gableMeasureMode||'height', gablePitch:w.gablePitch, gableRise:rise, gablePeakPosition:w.gablePeakPosition, gableLeft:+w.gableLeft||0, gableRight:+w.gableRight||0, gableOverhangLeft:+w.gableOverhangLeft||0, gableOverhangRight:+w.gableOverhangRight||0, gablePoints:profile, openings, geometry:pieces, items, wallAreaM2:gross, netAreaM2:net, areaWallM2:areaWall, areaGableM2:areaGable, warnings };
  }

  function addJunctionReinforcement(wallsData, g){
    const warnings = [];
    const d = g.depth/10, f = g.face/10;
    const rawWalls = wallsData.map(wd => wd.rawWall);
    const junctions = detectJunctions(rawWalls, Math.max(3, f));
    const localX = (w, x, y) => {
      const a = (Number(w.angle)||0)*Math.PI/180;
      return (x-(Number(w.x)||0))*Math.cos(a) + (y-(Number(w.y)||0))*Math.sin(a);
    };
    const addStud = (wd, x, H) => {
      if(x < -0.01 || x+f > wd.width+0.01 || H <= 0) return false;
      // Soleras acostadas: base en f, tope en H - topLayers*f
      wd.geometry.push(makePiece('Refuerzo encuentro L', Math.max(0,x), f, Math.max(0,H-(1+g.topLayers)*f), 'v'));
      return true;
    };
    for(const j of junctions){
      if(j.type === 'L'){
        const raw = j.a;
        const target = wallsData.find(wd => wd.id === raw.id);
        if(!target) continue;
        const H = Math.min(Number(j.a.height)||0, Number(j.b.height)||0);
        const xAt = localX(raw,j.x,j.y);
        const atStart = xAt <= (Number(raw.width)||0)/2;
        const baseX = atStart ? 0 : Math.max(0, target.width-f);
        const extraCount = g.cornerLType === 'threeStuds' ? 2 : 1;
        let added = 0;
        for(let k=1;k<=extraCount;k++){
          const x = atStart ? k*f : target.width-(k+1)*f;
          if(addStud(target,x,H)) added++;
        }
        const blockX = atStart ? 0 : Math.max(0,target.width-f);
        // Bloqueo horizontal a nivel de la solera inferior (f)
        target.geometry.push(makePiece('Refuerzo encuentro L', blockX, f, f, 'h'));
        warnings.push(`Encuentro L en (${j.x.toFixed(1)}, ${j.y.toFixed(1)}): ${g.cornerLType === 'threeStuds'?'esquema de 3 montantes':'esquema California'} representado con ${added} montante(s) adicional(es) y bloqueo en ${atStart?'inicio':'final'} de "${target.name}". Verificar el detalle físico de esquina antes de construir.`);
      } else if(j.type === 'T'){
        const raw = j.b; // La detección orienta b como pared continua.
        const target = wallsData.find(wd => wd.id === raw.id);
        if(!target) continue;
        const xCenter = localX(raw,j.x,j.y);
        const x = Math.max(0,Math.min(target.width-f,xCenter-f/2));
        if(g.cornerTType === 'blocking'){
          // Bloqueo horizontal a nivel de la solera inferior (f)
          target.geometry.push(makePiece('Refuerzo encuentro T', x, f, f, 'h'));
          warnings.push(`Encuentro T en (${j.x.toFixed(1)}, ${j.y.toFixed(1)}): bloqueo ubicado a ${x.toFixed(1)} cm del inicio local de "${target.name}". Verificar fijación y continuidad en obra.`);
        } else {
          const studX = x;
          if(studX >= 0 && studX+f <= target.width){
            // Montante T: base en f, tope en target.height - topLayers*f
            target.geometry.push(makePiece('Refuerzo encuentro T', studX, f, Math.max(0,target.height-(1+g.topLayers)*f), 'v'));
            warnings.push(`Encuentro T en (${j.x.toFixed(1)}, ${j.y.toFixed(1)}): montante duplicado ubicado a ${studX.toFixed(1)} cm del inicio local de "${target.name}". Verificar el detalle físico antes de construir.`);
          }
        }
      }
    }
    for(const wd of wallsData){
      const byType = {};
      wd.geometry.forEach(p => { (byType[p.type] ??= []).push(p); });
      wd.items = Object.entries(byType).map(([nombre, arr]) => ({
        nombre, count:arr.length, lengths:arr.map(p=>p.len),
        avgLen:arr.reduce((sum,p)=>sum+p.len,0)/arr.length,
        maxLen:Math.max(...arr.map(p=>p.len)), pieces:arr
      }));
    }
    return { warnings };
  }

  function optimizeCuts(walls, g){
    const pieces = [];
    walls.forEach(w => (w.items||[]).forEach(it => (it.pieces||[]).forEach(p => {
      const faceMm = (p.section?.w ?? g.face/10)*10;
      const depthMm = (p.section?.d ?? (w.depth ?? (w.wallType === 'internal' ? g.internalDepth : g.externalDepth) ?? g.depth)/10)*10;
      pieces.push({ ...p, wall:w.name, wallId:w.id, section:`${faceMm}×${depthMm} mm` });
    })));
    const bySection = {};
    pieces.forEach(p => { (bySection[p.section] ||= []).push(p); });
    const lengths = [...new Set(String(g.stockLengths||'').split(',').map(x=>Number(x.trim())).filter(x=>Number.isFinite(x)&&x>0))].sort((a,b)=>a-b);
    if(!lengths.length) throw Error('Ingresá al menos una longitud comercial válida.');
    const kerf = Math.max(0,Number(g.kerf)||0)/10; // mm a cm
    const EPS = 1e-6;

    function buildSection(sectionPieces, strategy){
      const sorted = sectionPieces.slice().sort((a,b) => {
        const diff = b.len-a.len;
        if(Math.abs(diff)>EPS) return diff;
        if(strategy === 'type') return String(a.type).localeCompare(String(b.type),'es');
        if(strategy === 'id') return String(a.id).localeCompare(String(b.id),'es');
        return 0;
      });
      const commercial = [];
      const remnants = [];
      const tooLong = [];
      for(let pieceIndex=0;pieceIndex<sorted.length;pieceIndex++){
        const piece=sorted[pieceIndex];
        const nextPiece=sorted[pieceIndex+1];
        const L = Number(piece.len);
        if(!Number.isFinite(L) || L <= 0){ tooLong.push(piece); continue; }
        // Primero se aprovecha el remanente que deja menor sobrante.
        const candidates = remnants.filter(o => o.remaining + EPS >= L+kerf);
        let chosen = null;
        if(candidates.length){
          if(strategy === 'first') chosen = candidates[0];
          else chosen = candidates.reduce((best,o) => !best || (o.remaining-L-kerf) < (best.remaining-L-kerf) ? o : best, null);
        }
        if(chosen){
          chosen.remaining = Math.max(0,chosen.remaining-L-kerf);
          chosen.parts.push(piece);
          chosen.cuts++;
          continue;
        }
        const stockOptions=lengths.filter(n=>n+EPS>=L+kerf);
        if(!stockOptions.length){tooLong.push(piece);continue;}
        let stock=stockOptions[0];
        if(strategy==='long') stock=stockOptions[stockOptions.length-1];
        else if(strategy==='lookahead'&&nextPiece){
          const targetRemnant=Number(nextPiece.len)+kerf;
          stock=stockOptions.reduce((best,n)=>{
            const rem=n-L-kerf;
            const bestRem=best-L-kerf;
            const score=rem>=targetRemnant?rem-targetRemnant:targetRemnant-rem+10000;
            const bestScore=bestRem>=targetRemnant?bestRem-targetRemnant:targetRemnant-bestRem+10000;
            return score<bestScore? n:best;
          },stockOptions[0]);
        }
        const board = { length:stock, remaining:Math.max(0,stock-L-kerf), parts:[piece], cuts:1 };
        commercial.push(board);
        if(board.remaining > 0.01){
          remnants.push({ length:board.remaining, originLength:board.remaining, remaining:board.remaining, parts:[], cuts:0, sourceBoard:commercial.length });
        }
      }
      const plan = commercial.map(b => ({ length:b.length, remaining:0, parts:b.parts, isFromOffcut:false, section:sectionPieces[0]?.section }));
      remnants.forEach(o => {
        if(o.parts.length){
          plan.push({ length:o.originLength, remaining:o.remaining, parts:o.parts, isFromOffcut:true, section:sectionPieces[0]?.section });
        }
      });
      const unused = remnants.filter(o => o.remaining > 0.01);
      const summaryMap = new Map();
      unused.forEach(o => {
        const key = Math.round(o.remaining*10)/10;
        summaryMap.set(key,(summaryMap.get(key)||0)+1);
      });
      const unusedOffcutsSummary = [...summaryMap.entries()].map(([length,qty])=>({length,qty})).sort((a,b)=>b.length-a.length);
      const unusedOffcutsCm = unused.reduce((sum,o)=>sum+o.remaining,0);
      const boughtCm = commercial.reduce((sum,b)=>sum+b.length,0);
      const usedCm = plan.reduce((sum,b)=>sum+b.parts.reduce((s,p)=>s+p.len,0),0);
      const cutCount = commercial.reduce((sum,b)=>sum+b.cuts,0) + remnants.reduce((sum,o)=>sum+o.cuts,0);
      return { plan, tooLong, unusedOffcutsSummary, unusedOffcutsCm, boughtCm, usedCm, cutCount };
    }

    const allPlans = [];
    for(const [sectionKey, sectionPieces] of Object.entries(bySection)){
      const strategies = ['best','first','long','lookahead','type','id'];
      const candidates = strategies.map(strategy => buildSection(sectionPieces,strategy));
      candidates.sort((a,b) => {
        const boardsA = a.plan.filter(x=>!x.isFromOffcut).length;
        const boardsB = b.plan.filter(x=>!x.isFromOffcut).length;
        if(boardsA !== boardsB) return boardsA-boardsB;
        if(Math.abs(a.unusedOffcutsCm-b.unusedOffcutsCm)>EPS) return a.unusedOffcutsCm-b.unusedOffcutsCm;
        return a.plan.length-b.plan.length;
      });
      allPlans.push({ ...candidates[0], sectionKey });
    }
    const plan = [];
    const tooLongAll = [];
    const unusedOffcutsSummary = [];
    let unusedOffcutsCm = 0, boughtCm = 0, usedCm = 0, cutCount = 0;
    allPlans.forEach(sp => {
      sp.plan.forEach(b => { b.number=plan.length+1; plan.push(b); });
      tooLongAll.push(...sp.tooLong);
      sp.unusedOffcutsSummary.forEach(u => {
        const found=unusedOffcutsSummary.find(x=>x.length===u.length);
        if(found) found.qty+=u.qty; else unusedOffcutsSummary.push({length:u.length,qty:u.qty});
      });
      unusedOffcutsCm+=sp.unusedOffcutsCm; boughtCm+=sp.boughtCm; usedCm+=sp.usedCm;
      cutCount += sp.cutCount;
    });
    unusedOffcutsSummary.sort((a,b)=>b.length-a.length);
    const kerfWasteCm = cutCount*kerf;
    const wasteCm = unusedOffcutsCm + kerfWasteCm;
    const wastePercent = boughtCm>0 ? wasteCm/boughtCm*100 : 0;
    const aprovechamiento = boughtCm>0 ? usedCm/boughtCm*100 : 0;
    const realBoards = plan.filter(b=>!b.isFromOffcut);
    const boardsByLength = {};
    realBoards.forEach(b=>{boardsByLength[b.length]=(boardsByLength[b.length]||0)+1;});
    const boardsWithWasteByLength = {};
    let boardsWithWasteTotal=0;
    Object.entries(boardsByLength).forEach(([len,qty])=>{
      const withWaste=Math.ceil(qty*(1+(Number(g.waste)||0)));
      boardsWithWasteByLength[len]=withWaste; boardsWithWasteTotal+=withWaste;
    });
    return {
      plan, tooLong:tooLongAll, unusedOffcutsSummary, unusedOffcutsCm,
      totalPieces:pieces.length, boardCount:realBoards.length,
      boardsFromOffcutCount:plan.filter(b=>b.isFromOffcut).length,
      boardsWithWaste:boardsWithWasteTotal, boardsWithWasteByLength,
      boughtCm, usedCm, wasteCm, kerfWasteCm, cutCount, wastePercent,
      aprovechamiento, kerfCm:kerf, stockLengths:lengths
    };
  }

  function defaultPlateForFace(w, side, plates){
    const isExt = (w.wallType === 'perimeter' && side === 'A');
    return (plates||[]).find(pl => isExt ? pl.isDefaultExt : pl.isDefaultInt) || null;
  }

  function resolveFacePlate(w, side, plates){
    const f = w.faces && w.faces[side];
    if(!f || f.kind === 'none') return null;
    if(f.kind === 'plate') return (plates||[]).find(pl => pl.id === f.plateId) || null;
    return defaultPlateForFace(w, side, plates);
  }

  function wallPanelParts(w, plate, wallName, face, kerfCm,g={}){
    const parts=[];
    const W=Math.max(0,Number(w.width)||0), H=Math.max(0,Number(w.height)||0);
    const sw=Math.max(1,Number(plate.w)||1), sh=Math.max(1,Number(plate.h)||1);
    const openings=(w.openings||[]).map(o=>({
      x:Number(o.x)||0, x2:(Number(o.x)||0)+(Number(o.width)||0),
      y:Number(o.type==='door'?0:(Number(o.sill)||0)),
      y2:(Number(o.type==='door'?0:(Number(o.sill)||0))+(Number(o.height)||0))
    }));
    let seq=1;
    for(let px=0;px<W-0.001;px+=sw){
      const x0=px, x1=Math.min(W,px+sw);
      for(let py=0;py<H-0.001;py+=sh){
        const y0=py, y1=Math.min(H,py+sh);
        const xCuts=[x0,x1];
        openings.forEach(o=>{ if(o.x>x0+0.001&&o.x<x1-0.001)xCuts.push(o.x); if(o.x2>x0+0.001&&o.x2<x1-0.001)xCuts.push(o.x2); });
        xCuts.sort((a,b)=>a-b);
        const active=new Map();
        for(let xi=0;xi<xCuts.length-1;xi++){
          const xa=xCuts[xi], xb=xCuts[xi+1], mid=(xa+xb)/2;
          const blocked=openings.filter(o=>mid>o.x-0.001&&mid<o.x2+0.001&&o.y2>y0&&o.y<y1)
            .map(o=>[Math.max(y0,o.y),Math.min(y1,o.y2)]).sort((a,b)=>a[0]-b[0]);
          const merged=[];
          blocked.forEach(r=>{const last=merged[merged.length-1]; if(last&&r[0]<=last[1]+0.001)last[1]=Math.max(last[1],r[1]);else merged.push(r.slice());});
          const available=[]; let cursor=y0;
          merged.forEach(r=>{if(r[0]>cursor+0.1)available.push([cursor,r[0]]);cursor=Math.max(cursor,r[1]);});
          if(cursor<y1-0.1)available.push([cursor,y1]);
          const next=new Map();
          available.forEach(([ya,yb])=>{
            const key=`${ya.toFixed(2)}|${yb.toFixed(2)}`;
            const prev=active.get(key);
            if(prev){prev.w=xb-prev.x;next.set(key,prev);}
            else next.set(key,{x:xa,y:ya,w:xb-xa,h:yb-ya});
          });
          active.forEach((r,key)=>{if(!next.has(key))parts.push(r);});
          active.clear(); next.forEach((v,k)=>active.set(k,v));
        }
        active.forEach(r=>parts.push(r));
      }
    }
    parts.forEach(r=>{
      r.id=`${wallName}-${face}-P${seq++}`; r.wall=wallName; r.face=face;
      r.kind='rect'; r.area=r.w*r.h; r.label=`${wallName} · ${face}`;
    });

    // El gable se divide en paños cuya envolvente cabe en una placa.
    // La superficie neta se calcula como trapecio exacto; el anidamiento usa su rectángulo envolvente (conservador).
    if(hasGable(w)){
      const maxH=Math.max(...gableProfilePoints(w,g).map(point=>point.y),0), openingsGable=(w.openings||[]).map(o=>({
        x:Number(o.x)||0,x2:(Number(o.x)||0)+(Number(o.width)||0),
        y:Math.max(0,(Number(o.type==='door'?0:o.sill)||0)-H),
        y2:Math.max(0,(Number(o.type==='door'?0:o.sill)||0)+(Number(o.height)||0)-H)
      }));
      let bandIndex=1;
      for(let sheetX=0;sheetX<W-0.001;sheetX+=sw){
        const sheetEnd=Math.min(W,sheetX+sw),xCuts=[sheetX,sheetEnd];
        openingsGable.forEach(o=>{if(o.x>sheetX+0.001&&o.x<sheetEnd-0.001)xCuts.push(o.x);if(o.x2>sheetX+0.001&&o.x2<sheetEnd-0.001)xCuts.push(o.x2);});
        xCuts.sort((a,b)=>a-b);
        for(let xi=0;xi<xCuts.length-1;xi++){
          const x0=xCuts[xi],x1=xCuts[xi+1],yCuts=[0,maxH];
          for(let y=sh;y<maxH-0.001;y+=sh)yCuts.push(y);
          openingsGable.forEach(o=>{if(o.x<=x0+0.001&&o.x2>=x1-0.001){if(o.y>0&&o.y<maxH)yCuts.push(o.y);if(o.y2>0&&o.y2<maxH)yCuts.push(o.y2);}});
          yCuts.sort((a,b)=>a-b);
          for(let yi=0;yi<yCuts.length-1;yi++){
            const y0=yCuts[yi],y1=yCuts[yi+1];if(y1-y0<=0.001)continue;
            let area=gableBandArea(w,x0,x1,y0,y1,g);
            openingsGable.forEach(o=>{if(o.x<=x0+0.001&&o.x2>=x1-0.001)area-=Math.max(0,Math.min(y1,o.y2)-Math.max(y0,o.y))*(x1-x0);});
            if(area<=0.1)continue;
            parts.push({id:`${wallName}-${face}-G${bandIndex++}`,wall:wallName,face,x:0,y:0,w:x1-x0,h:y1-y0,area,kind:'gable',label:`${wallName} · frontón`});
          }
        }
      }
    }
    return parts.filter(p=>p.w>0.1&&p.h>0.1);
  }

  function packPlateRectangles(inputParts, sheetW, sheetH, kerfCm){
    const EPS=0.001;
    function pack(order){
      const sorted=inputParts.slice().sort(order);
      const sheets=[];
      const intersects=(a,b)=>!(b.x>=a.x+a.w-EPS||b.x+b.w<=a.x+EPS||b.y>=a.y+a.h-EPS||b.y+b.h<=a.y+EPS);
      const splitFree=(free,used)=>{
        const out=[];
        free.forEach(fr=>{
          if(!intersects(fr,used)){out.push(fr);return;}
          if(used.x>fr.x+EPS)out.push({x:fr.x,y:fr.y,w:used.x-fr.x,h:fr.h});
          if(used.x+used.w<fr.x+fr.w-EPS)out.push({x:used.x+used.w,y:fr.y,w:fr.x+fr.w-(used.x+used.w),h:fr.h});
          if(used.y>fr.y+EPS)out.push({x:fr.x,y:fr.y,w:fr.w,h:used.y-fr.y});
          if(used.y+used.h<fr.y+fr.h-EPS)out.push({x:fr.x,y:used.y+used.h,w:fr.w,h:fr.y+fr.h-(used.y+used.h)});
        });
        const clean=out.filter(r=>r.w>EPS&&r.h>EPS);
        return clean.filter((r,i)=>!clean.some((q,j)=>i!==j&&q.x<=r.x+EPS&&q.y<=r.y+EPS&&q.x+q.w>=r.x+r.w-EPS&&q.y+q.h>=r.y+r.h-EPS));
      };
      for(const part of sorted){
        const orientations=[{w:part.w,h:part.h,rotated:false},{w:part.h,h:part.w,rotated:true}];
        let best=null;
        sheets.forEach((sheet,si)=>sheet.free.forEach((fr,fi)=>orientations.forEach(o=>{
          const rw=o.w+(o.w<sheetW-EPS?kerfCm:0), rh=o.h+(o.h<sheetH-EPS?kerfCm:0);
          if(rw<=fr.w+EPS&&rh<=fr.h+EPS){
            const dw=fr.w-rw,dh=fr.h-rh;
            const score=[Math.min(dw,dh),Math.max(dw,dh),si,fi];
            if(!best||score.some((v,k)=>v<best.score[k]&&score.slice(0,k).every((z,j)=>z===best.score[j])))best={sheet,si,fi,fr,o,rw,rh,score};
          }
        })));
        if(!best){
          const sheet={number:sheets.length+1,parts:[],free:[{x:0,y:0,w:sheetW,h:sheetH}],usedBoundingArea:0,actualArea:0};
          sheets.push(sheet);
          orientations.forEach(o=>{const rw=o.w+(o.w<sheetW-EPS?kerfCm:0),rh=o.h+(o.h<sheetH-EPS?kerfCm:0);if(!best&&rw<=sheetW+EPS&&rh<=sheetH+EPS){best={sheet,si:sheets.length-1,fi:0,fr:sheet.free[0],o,rw,rh,score:[0,0,sheets.length-1,0]};}});
        }
        if(!best){
          // Pieza no compatible con esta orientación de placa: se marca como pendiente para no perderla.
          (sheets[sheets.length-1].oversize||=[]).push(part); continue;
        }
        const placed={...part,x:best.fr.x,y:best.fr.y,placedW:best.o.w,placedH:best.o.h,rotated:best.o.rotated};
        best.sheet.parts.push(placed);
        best.sheet.usedBoundingArea+=best.o.w*best.o.h;
        best.sheet.actualArea+=part.area;
        best.sheet.free=splitFree(best.sheet.free,{x:best.fr.x,y:best.fr.y,w:best.rw,h:best.rh});
      }
      return sheets;
    }
    const orders=[
      (a,b)=>b.w*b.h-a.w*a.h,
      (a,b)=>Math.max(b.w,b.h)-Math.max(a.w,a.h),
      (a,b)=>Math.min(b.w,b.h)-Math.min(a.w,a.h)
    ];
    const candidates=orders.map(pack);
    candidates.sort((a,b)=>{
      const oversA=a.reduce((s,x)=>s+(x.oversize||[]).length,0),oversB=b.reduce((s,x)=>s+(x.oversize||[]).length,0);
      if(oversA!==oversB)return oversA-oversB;
      if(a.length!==b.length)return a.length-b.length;
      const wasteA=a.reduce((s,x)=>s+x.usedBoundingArea,0),wasteB=b.reduce((s,x)=>s+x.usedBoundingArea,0);
      return wasteB-wasteA;
    });
    return candidates[0]||[];
  }

  function computeAllPlates(wallsData, g, plates){
    const wastePct=Math.max(0,Number(g.plateWaste)||0);
    const totalsByPlate={};
    (plates||[]).forEach(pl=>{totalsByPlate[pl.id]={plate:pl,area:0,platesBase:0,platesWaste:0,wastePlates:0,wasteArea:0,wallsUsed:new Set(),parts:[]};});
    const rows=[];
    wallsData.forEach(wd=>{
      const w=wd.rawWall||wd;
      const wallArea=(Number(w.width)||0)*(Number(w.height)||0)/10000;
      const gableM2=hasGable(w)?gableArea(w,g)/10000:0;
      const wallOpeningArea=(w.openings||[]).reduce((sum,o)=>sum+openingAreaInWall(w,o),0)/10000;
      const gableOpeningAreaTotal=(w.openings||[]).reduce((sum,o)=>sum+openingAreaInGable(w,o,g),0)/10000;
      const totalArea=Math.max(0,wallArea-wallOpeningArea+gableM2-gableOpeningAreaTotal);
      const row={wallName:wd.name,wallType:w.wallType,faces:{}};
      ['A','B'].forEach(side=>{
        const pl=resolveFacePlate(w,side,plates);
        if(!pl){row.faces[side]={plate:null,area:0,platesBase:0,platesWaste:0,partsCount:0};return;}
        const t=totalsByPlate[pl.id];
        if(!t){row.faces[side]={plate:null,area:0,platesBase:0,platesWaste:0,partsCount:0};return;}
        const parts=wallPanelParts(w,pl,wd.name,side,Math.max(0,Number(g.kerf)||0)/10,g);
        t.parts.push(...parts); t.area+=totalArea; t.wallsUsed.add(wd.name);
        const plateArea=(pl.w*pl.h)/10000;
        row.faces[side]={plate:pl,area:totalArea,platesBase:Math.ceil(totalArea/plateArea),platesWaste:Math.ceil(totalArea*(1+wastePct/100)/plateArea),partsCount:parts.length};
      });
      rows.push(row);
    });
    const totalsArray=[];
    Object.values(totalsByPlate).forEach(t=>{
      if(t.area<=0)return;
      const pl=t.plate, plateArea=(pl.w*pl.h)/10000;
      const cuttingPlan=packPlateRectangles(t.parts,Number(pl.w),Number(pl.h),Math.max(0,Number(g.kerf)||0)/10);
      const oversize=cuttingPlan.flatMap(sh=>sh.oversize||[]);
      const baseSheets=cuttingPlan.length;
      t.platesBase=baseSheets;
      t.platesWaste=Math.ceil(baseSheets*(1+wastePct/100));
      t.wastePlates=t.platesWaste-t.platesBase;
      t.wasteArea=Math.max(0,t.platesWaste*plateArea-t.area);
      t.cuttingPlan=cuttingPlan;
      t.partsCount=t.parts.length;
      t.oversize=oversize;
      t.rectangularArea=t.parts.reduce((s,p)=>s+p.w*p.h,0)/10000;
      totalsArray.push(t);
    });
    return {rows,totalsArray,wastePct,method:'Anidamiento rectangular MaxRects con rotación, kerf y reutilización de espacios libres. Los frontones se subdividen por perfil y aberturas; las bandas parciales conservan envolventes rectangulares conservadoras.'};
  }

  function calc(walls, g, plates){
    pieceId = 1;
    if(!(g.spacing >= 20 && g.face > 0 && g.depth > 0 && g.blockingSpacing > 0)) throw Error('Revisá separación y dimensiones de sección.');
    if(g.waste < 0 || g.waste > 100) throw Error('El desperdicio de madera debe estar entre 0 y 100%.');
    if(g.plateWaste < 0 || g.plateWaste > 100) throw Error('El desperdicio de placas debe estar entre 0 y 100%.');
    const defaultGablePitch=Number(g.gablePitch??6), gableStudSpacing=Number(g.gableStudSpacing??g.spacing), gableRafterLayers=Number(g.gableRafterLayers??1);
    if(!Number.isFinite(defaultGablePitch)||defaultGablePitch<0.1||defaultGablePitch>24) throw Error('La pendiente predeterminada de los frontones debe estar entre 0,1:12 y 24:12.');
    if(!Number.isFinite(gableStudSpacing)||gableStudSpacing<20||gableStudSpacing>1000) throw Error('La separación de montantes del frontón debe estar entre 20 y 1000 cm.');
    if(![1,2,3].includes(gableRafterLayers)) throw Error('Los cabios inclinados deben tener 1, 2 o 3 capas.');
    const gCalc = { ...g, waste: g.waste/100 };
    const errors = walls.flatMap(w => validateWall(w, gCalc)); if(errors.length) throw Error(errors.join('\n'));
    const wallsCalc = walls.map(w => calcWall(w, gCalc));
    const wallsData = wallsCalc.map((wr,i) => ({ ...wr, rawWall: walls[i], id: walls[i].id }));
    const jinfo = addJunctionReinforcement(wallsData, gCalc);
    const cuts = optimizeCuts(wallsData, gCalc);
    const plateResult = computeAllPlates(wallsData, gCalc, plates);
    return { g: gCalc, walls:wallsData, cuts, junctionWarnings:jinfo.warnings, plates:plateResult };
  }

  window.WFEngine = {
    pieceColor,
    wallEnds,
    pointSegmentDistance,
    detectJunctions,
    hasGable,
    gableProfilePoints,
    gableRoofPoints,
    gableHeightAt,
    gableBandArea,
    gableArea,
    openingAreaInWall,
    openingAreaInGable,
    validateWall,
    makePiece,
    computeOpeningFraming,
    reconcileWallPieces,
    splitPlateByStock,
    splitPlateWithForcedCuts,
    splitRafterByStock,
    buildGable,
    calcWall,
    addJunctionReinforcement,
    optimizeCuts,
    defaultPlateForFace,
    resolveFacePlate,
    computeAllPlates,
    calc
  };
})(window);