import * as THREE from '/node_modules/three/build/three.module.js';
import { OrbitControls } from '/node_modules/three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from '/node_modules/three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from '/node_modules/three/examples/jsm/loaders/DRACOLoader.js';

const $ = s => document.querySelector(s);
const host = $('#canvasHost'), listEl = $('#partList'), detailContent = $('#detailContent'), detailEmpty = $('#detailEmpty'), manualOverlay = $('#manualOverlay');
const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
let parts = [], repairData = null, sources = [], repairs = [], mode = 'parts', filter = 'all', manualPartId = null, manualOpId = null;
let scene, camera, renderer, controls, carRoot, hoodPivot, hoodOpen = false, hoveredId = null, selectedId = null, selectedRepairId = null;
const hitMeshes = [], byPart = new Map(), baseEmissive = new WeakMap();
const focus = {hood:[0,1.25,-2], 'cylinder-head':[0,1.25,-1.7],engine:[0,1,-1.8],spark:[0,1.35,-1.8],battery:[-.75,1,-1.8],door:[1.3,1.1,.1],headlight:[.8,1.2,-3],wheel:[1.3,.65,-2.1],brake:[1.48,.65,-2.1]};
const iconSvg = {
 hood:'<path d="M3 14 5 8h14l2 6v2H3zM6 8l2-3h8l2 3"/>', engine:'<path d="M4 9h3l2-3h5l2 3h4v7h-3l-2 2H9l-2-2H4zM9 6V4m5 2V4"/>',
 head:'<path d="M4 7h16v9H4zM7 7V5h3v2m3 0V5h3v2m-9 9v2m8-2v2"/>', spark:'<path d="m12 2-2 7h4l-4 9 1-7H8z"/>', battery:'<rect x="4" y="6" width="16" height="12" rx="2"/><path d="M8 6V4m8 2V4M8 12h4m-2-2v4m4-2h3"/>',
 door:'<path d="M5 19V5h11l3 3v11zM8 8h7v8H8zm8 4h1"/>', light:'<path d="M4 7h7a5 5 0 0 1 0 10H4zM15 8l4-2m-3 6h5m-6 4 4 2"/>', wheel:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 3v5m0 8v5M3 12h5m8 0h5"/>', brake:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><path d="M4 8h3m10 8h3"/>'
};
const safe = x => String(x ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true">${iconSvg[name] || iconSvg.engine}</svg>`;

async function loadData(){
  const [p,r,s] = await Promise.all([fetch('/data/parts.json'),fetch('/data/repairs.json'),fetch('/data/sources.json')]);
  if(!p.ok||!r.ok||!s.ok) throw new Error('Не удалось загрузить локальные данные');
  parts=await p.json(); repairData=await r.json(); sources=await s.json();
  repairs=repairData.systems.flatMap(system=>system.operations.map(op=>({...op,systemId:system.id,systemName:system.name,category:system.category})));
  renderCatalog();
}
function renderCatalog(){
  const isParts=mode==='parts', items=isParts?parts:repairs;
  $('.catalog-count').textContent=String(items.length).padStart(2,'0');
  $('.catalog-heading .eyebrow').innerHTML=`${isParts?'КАТАЛОГ УЗЛОВ':'РЕМОНТНЫЙ СПРАВОЧНИК'} <span>${String(items.length).padStart(2,'0')} ПОЗИЦИЙ</span>`;
  $('.catalog-heading h1').innerHTML=isParts?'Что будем<br/>смотреть?':'Что нужно<br/>отремонтировать?';
  document.querySelectorAll('.catalog-mode').forEach(b=>{const active=b.dataset.mode===mode;b.classList.toggle('active',active);b.setAttribute('aria-selected',String(active));});
  const query=$('#searchInput').value.trim().toLocaleLowerCase('ru');
  const visible=items.filter(item=>{
    const cat=isParts?item.category:item.category;
    const text=isParts?`${item.name} ${item.subtitle} ${item.group}`:`${item.title} ${item.systemName} ${item.summary} ${(item.sourceSections||[]).join(' ')}`;
    const matchesFilter=filter==='all'||cat===filter||(isParts&&filter==='brakes'&&item.id==='brake')||(isParts&&filter==='electrical'&&['battery','spark','headlight'].includes(item.id));
    return matchesFilter&&(!query||text.toLocaleLowerCase('ru').includes(query));
  });
  listEl.innerHTML=visible.map((item,i)=>isParts?`<button class="part-card ${selectedId===item.id?'selected':''}" data-id="${safe(item.id)}"><span class="part-icon">${icon(item.icon)}</span><span class="part-info"><b>${safe(item.name)}</b><small>${safe(item.group)}</small></span><span class="part-chevron">›</span></button>`:`<button class="part-card operation-card ${selectedRepairId===item.id?'selected':''}" data-id="${safe(item.id)}"><span class="part-icon repair-number">${String(i+1).padStart(2,'0')}</span><span class="part-info"><b>${safe(item.title)}</b><small>${safe(item.systemName)} · ${safe(statusLabel(item.status))}</small></span><span class="part-chevron">›</span></button>`).join('');
  listEl.querySelectorAll('.part-card').forEach(card=>card.addEventListener('click',()=>isParts?selectPart(card.dataset.id):selectRepair(card.dataset.id)));
}
function statusLabel(status){return ({'secondary-detailed':'ВЕБ-КОПИЯ · СВЕРИТЬ','secondary-conflict':'КОНФЛИКТ ДАННЫХ','blocked-conflict':'ЗАБЛОКИРОВАНО','index-only':'ЕСТЬ В УКАЗАТЕЛЕ'})[status]||'ПРОВЕРИТЬ';}
function sourceHtml(ids,sections=[]){
  const found=(ids||[]).map(id=>sources.find(s=>s.id===id)).filter(Boolean);
  if(!found.length)return '';
  return `<section class="detail-section source-section"><div class="section-title"><b>ИСТОЧНИКИ</b><span>ВТОРИЧНЫЕ · СВЕРИТЬ</span></div>${found.map((s,i)=>`<a class="source-item" href="${safe(s.url)}" target="_blank" rel="noreferrer"><span class="source-kind">${safe(s.title)}</span><span>${safe(s.edition)}${sections[i]?` · раздел: ${safe(sections[i])}`:''}</span><i>↗</i></a><div class="source-note">${safe(s.applicability)} ${safe(s.notes)}${s.localPdf?` <a class="local-pdf-link" href="/${safe(s.localPdf)}" target="_blank">Открыть локальный PDF ↗</a>`:' <b>Локальный PDF не приложен.</b>'}</div>`).join('')}</section>`;
}
function selectRepair(id){
  const item=repairs.find(x=>x.id===id); if(!item)return;
  selectedRepairId=id; selectedId=null; hoveredId=null; refreshHighlights(); renderCatalog();
  detailEmpty.hidden=true; detailContent.hidden=false;
  const blocked=['blocked-conflict','secondary-conflict'].includes(item.status);
  const specs=item.specifications?.length?`<section class="detail-section"><div class="section-title"><b>РАЗМЕРЫ И НОРМЫ</b><span>ИЗ ВТОРИЧНЫХ ИСТОЧНИКОВ</span></div><div class="spec-list">${item.specifications.map(s=>`<div class="spec-row"><span>${safe(s.label)}</span><b>${safe(s.value)}</b><small>${safe(s.status)}</small></div>`).join('')}</div></section>`:'';
  const tools=item.tools?.length?`<section class="detail-section"><div class="section-title"><b>ИНСТРУМЕНТЫ</b><span>${item.tools.length} ПОЗ.</span></div><ul class="tool-list">${item.tools.map(t=>`<li>${safe(t)}</li>`).join('')}</ul></section>`:'';
  const steps=item.steps?.length?`<section class="detail-section"><div class="section-title"><b>ПОСЛЕДОВАТЕЛЬНОСТЬ</b><span>${item.steps.length} ШАГОВ</span></div><ol class="steps">${item.steps.map(t=>`<li>${safe(t)}</li>`).join('')}</ol></section>`:`<div class="operation-empty"><b>${blocked?'ДАННЫЕ ЗАБЛОКИРОВАНЫ':'КАРТОЧКА ЕЩЁ НЕ ОЦИФРОВАНА'}</b><p>${safe(item.summary)}</p><p>Полный текст, иллюстрации и применимые нормативы нужно сверить по указанной редакции руководства. Этот пункт пока не является инструкцией для выполнения ремонта.</p></div>`;
  const warnings=item.warnings?.length?`<section class="detail-section safety-inline"><span>!</span><div><b>ОГРАНИЧЕНИЯ / БЕЗОПАСНОСТЬ</b><ul>${item.warnings.map(w=>`<li>${safe(w)}</li>`).join('')}</ul></div></section>`:'';
  const diagram=item.id==='engine-head-install'?`<div class="detail-section"><div class="diagram"><img src="/assets/head-bolt-order.svg" alt="Учебная схема расположения болтов ГБЦ"/></div><div class="diagram-caption">Только учебная схема. Не заводская нумерация для ремонта.</div></div>`:'';
  detailContent.innerHTML=`<div class="detail-head"><div><div class="detail-label">${safe(item.systemName.toLocaleUpperCase('ru'))} / ${safe(statusLabel(item.status))}</div><h2>${safe(item.title)}</h2></div><button class="detail-close" aria-label="Закрыть">×</button></div><p class="part-subtitle">${safe(item.summary)}</p><div class="detail-meta"><span class="meta-pill">${safe(repairData.vehicle.model)} · ${repairData.vehicle.year}</span><span class="meta-pill muted">${safe(repairData.vehicle.engine)}</span></div>${steps}${tools}${specs}${diagram}${warnings}${sourceHtml(item.sources,item.sourceSections)}`;
  detailContent.querySelector('.detail-close').addEventListener('click',closeDetails);
  $('#sceneNote').classList.add('hide');
}
const manualOperationIds={
 wheel:['wheel-tyre','wheel-bearing','wheel-grease','front-suspension','rear-suspension','alignment','front-brake-pads','front-brake-disc','rear-brake-shoes','brake-bleed','brake-master'],
 brake:['wheel-tyre','wheel-bearing','front-brake-pads','front-brake-disc','rear-brake-shoes','brake-bleed','brake-master'],
 engine:['engine-compression','engine-valve-clearance','engine-chain-adjust','engine-chain-wear','engine-chain-replace','engine-head-install','engine-remove-install','cylinder-block','piston-rod','crankshaft','oil-service','oil-pump','coolant-service','thermostat','water-pump','exhaust-leak','exhaust-remove'],
 hood:['engine-compression','engine-valve-clearance','engine-chain-adjust','engine-chain-wear','engine-chain-replace','engine-head-install','engine-remove-install','fuel-carb-id','fuel-carb-idle','fuel-carb-start','fuel-pump','fuel-carb-float','coolant-service','thermostat','water-pump','ignition-timing'],
 'cylinder-head':['engine-valve-clearance','engine-chain-adjust','engine-chain-wear','engine-chain-replace','engine-head-install','cylinder-head-repair'],
 spark:['ignition-timing','engine-compression','engine-valve-clearance'],
 battery:['battery-service','charging-check','generator-service','starter-check','electrical-wiring'],
 headlight:['electrical-wiring'],door:['body-doors','body-corrosion']
};
function opById(id){return repairs.find(op=>op.id===id);}
function manualGroup(op){
 if(op.systemId==='brakes')return 'Тормозная система';
 if(['wheel-tyre','wheel-bearing','wheel-grease','alignment'].includes(op.id))return 'Колесо и ступица';
 if(op.systemId==='chassis')return 'Подвеска и ходовая';
 if(['fuel','cooling'].includes(op.systemId))return 'Смежные системы';
 return op.systemName;
}
function manualStatus(status){
 return status==='secondary-detailed'?'ПРОЦЕДУРА · ВТОРИЧНЫЙ ИСТОЧНИК':status==='secondary-conflict'||status==='blocked-conflict'?'КОНФЛИКТ · НЕ ИСПОЛЬЗОВАТЬ':status==='index-only'?'ТОЛЬКО УКАЗАТЕЛЬ · ИНСТРУКЦИИ НЕТ':'ТРЕБУЕТ ПРОВЕРКИ';
}
function manualArticle(op,part){
 if(!op)return `<div class="manual-cover"><p class="manual-kicker">ИНТЕРАКТИВНОЕ РЕМОНТНОЕ ПОСОБИЕ</p><h1>${safe(part.name)}<br/><span>РАЗДЕЛЫ И ОПЕРАЦИИ</span></h1><p class="manual-intro">Выберите главу в оглавлении. Здесь показаны все связанные с узлом ремонтные карточки. У каждой указаны полнота, применимость и источники; запись «только указатель» не является инструкцией.</p><div class="manual-summary"><b>${repairData.vehicle.model} · ${repairData.vehicle.year}</b><span>${safe(repairData.vehicle.engine)} · штатная конфигурация — уточнять по автомобилю</span></div><div class="manual-index-grid">${relatedManualOps(part.id).map((item,i)=>`<button class="manual-index-card" data-manual-op="${safe(item.id)}"><span>${String(i+1).padStart(2,'0')} / ${safe(manualGroup(item))}</span><b>${safe(item.title)}</b><small>${safe(manualStatus(item.status))}</small></button>`).join('')}</div></div>`;
 const blocked=['blocked-conflict','secondary-conflict'].includes(op.status);
 const steps=op.steps?.length?`<section class="manual-section"><div class="manual-section-title"><span>ПОРЯДОК РАБОТ</span><b>${op.steps.length} ЭТАПОВ</b></div><ol class="manual-steps">${op.steps.map(x=>`<li>${safe(x)}</li>`).join('')}</ol></section>`:`<div class="manual-not-ready"><b>${blocked?'ДАННЫЕ ПРОТИВОРЕЧИВЫ — РАЗДЕЛ ЗАБЛОКИРОВАН':'ПОЛНАЯ ИНСТРУКЦИЯ ПОКА НЕ ПОДГОТОВЛЕНА'}</b><p>${safe(op.summary)}</p><p>Не использовать эту карточку как порядок ремонта. Нужны подтверждённые этапы и данные для фактической модификации автомобиля.</p></div>`;
 const tools=op.tools?.length?`<section class="manual-section"><div class="manual-section-title"><span>ИНСТРУМЕНТ И МАТЕРИАЛЫ</span><b>${op.tools.length}</b></div><ul class="manual-tools">${op.tools.map(x=>`<li>${safe(x)}</li>`).join('')}</ul></section>`:'';
 const specs=op.specifications?.length?`<section class="manual-section"><div class="manual-section-title"><span>РАЗМЕРЫ И НОРМЫ</span><b>СВЕРИТЬ С ИСТОЧНИКОМ</b></div><div class="manual-specs">${op.specifications.map(x=>`<div><span>${safe(x.label)}</span><b>${safe(x.value)}</b><small>${safe(x.status)}</small></div>`).join('')}</div></section>`:'';
 const warnings=op.warnings?.length?`<section class="manual-warning"><b>ОГРАНИЧЕНИЯ И БЕЗОПАСНОСТЬ</b><ul>${op.warnings.map(x=>`<li>${safe(x)}</li>`).join('')}</ul></section>`:'';
 const diagram=op.id==='engine-head-install'?`<section class="manual-section"><div class="diagram"><img src="/assets/head-bolt-order.svg" alt="Учебная схема расположения болтов ГБЦ"/></div><p class="diagram-caption">Учебная схема, не заводская нумерация для ремонта.</p></section>`:'';
 return `<article class="manual-chapter"><div class="manual-breadcrumb">РЕМОНТНОЕ ПОСОБИЕ <span>/</span> ${safe(manualGroup(op).toLocaleUpperCase('ru'))}</div><div class="manual-chapter-meta"><span>${safe(manualStatus(op.status))}</span><span>${safe(repairData.vehicle.model)} · ${repairData.vehicle.year}</span></div><h1>${safe(op.title)}</h1><p class="manual-intro">${safe(op.summary)}</p>${steps}${tools}${specs}${diagram}${warnings}<section class="manual-sources"><div class="manual-section-title"><span>ИСТОЧНИКИ И ПРОИСХОЖДЕНИЕ ДАННЫХ</span><b>ОФЛАЙН-КАРТОЧКА</b></div>${sourceHtml(op.sources,op.sourceSections)||'<p>Для этой карточки источник ещё не прикреплён; инструкция не опубликована.</p>'}</section></article>`;
}
function relatedManualOps(partId){
 const ids=manualOperationIds[partId]||[];
 return ids.map(opById).filter(Boolean);
}
function openManual(id,opId=null){
 const part=parts.find(x=>x.id===id);if(!part)return;
 manualPartId=id;manualOpId=opId;selectedId=id;selectedRepairId=null;hoveredId=null;refreshHighlights();renderCatalog();
 manualOverlay.hidden=false;manualOverlay.setAttribute('aria-hidden','false');document.body.classList.add('manual-active');renderManual();
 const point=focus[id];if(point&&controls){controls.target.set(...point);controls.update();}
}
function renderManual(){
 const part=parts.find(x=>x.id===manualPartId);if(!part)return;
 const ops=relatedManualOps(part.id), query=(manualOverlay.querySelector('#manualSearch')?.value||'').trim().toLocaleLowerCase('ru');
 const visible=ops.filter(op=>!query||`${op.title} ${op.systemName} ${op.summary}`.toLocaleLowerCase('ru').includes(query));
 const groups=[...new Set(visible.map(manualGroup))];
 manualOverlay.innerHTML=`<div class="manual-book"><header class="manual-top"><button class="manual-back" id="manualBack">← <span>К МОДЕЛИ</span></button><div class="manual-brand"><b>ГАРАЖ 05 <i>/</i> РЕМОНТНЫЙ СПРАВОЧНИК</b><small>${safe(repairData.vehicle.model)} · ${repairData.vehicle.year} · ${safe(repairData.vehicle.engine)}</small></div><button class="manual-close" id="manualClose" aria-label="Закрыть пособие">×</button></header><div class="manual-body-layout"><aside class="manual-toc"><p class="manual-kicker">ВЫБРАННЫЙ УЗЕЛ</p><h2>${safe(part.name)}</h2><p class="manual-part-sub">${safe(part.subtitle)}</p><label class="manual-search"><span>⌕</span><input id="manualSearch" value="${safe(query)}" placeholder="Поиск в главах…"></label><div class="manual-toc-list"><button class="manual-toc-item ${manualOpId?'':'active'}" data-manual-op="">Обзор и все разделы <small>${ops.length} операций</small></button>${groups.map(group=>`<div class="manual-toc-group"><span>${safe(group)}</span>${visible.filter(x=>manualGroup(x)===group).map(op=>`<button class="manual-toc-item ${manualOpId===op.id?'active':''}" data-manual-op="${safe(op.id)}"><b>${safe(op.title)}</b><small>${safe(manualStatus(op.status))}</small></button>`).join('')}</div>`).join('')||'<p class="manual-no-results">Ничего не найдено.</p>'}</div><p class="manual-toc-note">Карточки с пометкой «только указатель» ещё не являются инструкциями.</p></aside><main class="manual-reading" id="manualReading">${manualArticle(opById(manualOpId),part)}</main></div></div>`;
 manualOverlay.querySelector('#manualBack').addEventListener('click',closeManual);manualOverlay.querySelector('#manualClose').addEventListener('click',closeManual);
 manualOverlay.querySelector('#manualSearch').addEventListener('input',e=>{const value=e.target.value;renderManual();const input=manualOverlay.querySelector('#manualSearch');input.focus();input.setSelectionRange(value.length,value.length);});
 manualOverlay.querySelectorAll('[data-manual-op]').forEach(button=>button.addEventListener('click',()=>{manualOpId=button.dataset.manualOp||null;renderManual();manualOverlay.querySelector('#manualReading').scrollTop=0;}));
}
function closeManual(){manualOverlay.hidden=true;manualOverlay.setAttribute('aria-hidden','true');document.body.classList.remove('manual-active');manualPartId=null;manualOpId=null;selectedId=null;detailContent.hidden=true;detailEmpty.hidden=false;refreshHighlights();renderCatalog();}
function selectPart(id){openManual(id);}
function closeDetails(){if(!manualOverlay.hidden){closeManual();return;}selectedId=null;selectedRepairId=null;detailContent.hidden=true;detailEmpty.hidden=false;refreshHighlights();renderCatalog();}

function initScene(){
 scene=new THREE.Scene();scene.fog=new THREE.FogExp2(0x171d19,.018);
 camera=new THREE.PerspectiveCamera(34,1,.1,100);camera.position.set(7.5,5.1,8.4);
 renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance'});renderer.setPixelRatio(Math.min(devicePixelRatio||1,2));renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.12;renderer.shadowMap.enabled=true;renderer.domElement.setAttribute('aria-label','Интерактивная 3D модель автомобиля');host.appendChild(renderer.domElement);
 scene.add(new THREE.HemisphereLight(0xe1e9dc,0x263129,2));const key=new THREE.DirectionalLight(0xfff0d5,3);key.position.set(-4,8,5);key.castShadow=true;key.shadow.mapSize.set(1024,1024);scene.add(key);const rim=new THREE.DirectionalLight(0xc2e96b,2);rim.position.set(5,4,-5);scene.add(rim);
 const floor=new THREE.Mesh(new THREE.PlaneGeometry(100,100),new THREE.MeshStandardMaterial({color:0x171d19,roughness:.9}));floor.rotation.x=-Math.PI/2;floor.position.y=-.02;floor.receiveShadow=true;scene.add(floor);const grid=new THREE.GridHelper(32,32,0x394338,0x28302a);grid.position.y=-.01;grid.material.transparent=true;grid.material.opacity=.22;scene.add(grid);
 carRoot=new THREE.Group();carRoot.name='vaz-21053-procedural';scene.add(carRoot);buildCar();loadLocalModel();
 controls=new OrbitControls(camera,renderer.domElement);controls.target.set(0,1.05,0);controls.enableDamping=true;controls.dampingFactor=.06;controls.minDistance=5;controls.maxDistance=16;controls.maxPolarAngle=Math.PI/2.03;controls.update();
 renderer.domElement.addEventListener('pointermove',onMove);renderer.domElement.addEventListener('pointerleave',()=>{hoveredId=null;refreshHighlights()});renderer.domElement.addEventListener('click',e=>{const hit=raycast(e);if(hit?.userData.partId)selectPart(hit.userData.partId)});
 resize();window.addEventListener('resize',resize);$('#loader').classList.add('done');animate();
}
function material(color,opts={}){return new THREE.MeshStandardMaterial({color,roughness:.43,metalness:.16,...opts});}
function addMesh(mesh,parent,id){mesh.castShadow=true;mesh.receiveShadow=true;if(id){mesh.userData.partId=id;hitMeshes.push(mesh);if(!byPart.has(id))byPart.set(id,[]);byPart.get(id).push(mesh);if(mesh.material.emissive)baseEmissive.set(mesh,mesh.material.emissive.getHex());}parent.add(mesh);return mesh;}
function box(parent,name,size,pos,color,id=null,opts={}){const m=new THREE.Mesh(new THREE.BoxGeometry(...size),material(color,opts));m.name=name;m.position.set(...pos);if(opts.rotation)m.rotation.set(...opts.rotation);return addMesh(m,parent,id);}
function cyl(parent,name,r,depth,pos,color,id=null,rotation=[0,0,0],metal=.35){const m=new THREE.Mesh(new THREE.CylinderGeometry(r,r,depth,32),material(color,{metalness:metal}));m.name=name;m.position.set(...pos);m.rotation.set(...rotation);return addMesh(m,parent,id);}
function buildCar(){
 const body=0xa5ad84, trim=0xc0c5b5, glass=0x263b3d;
 box(carRoot,'body_shell',[2.72,.64,5.7],[0,.91,0],body);box(carRoot,'sill',[2.8,.14,4.9],[0,.62,0],0x60684f);
 box(carRoot,'roof',[2.1,.18,2.05],[0,2.08,.35],body);box(carRoot,'windshield',[2.03,.08,.87],[0,1.88,-1.0],glass,null,{rotation:[-.48,0,0],roughness:.18,metalness:.25,transparent:true,opacity:.8});box(carRoot,'rear-window',[2.02,.08,.76],[0,1.88,1.5],glass,null,{rotation:[.45,0,0],transparent:true,opacity:.8});
 for(const side of [-1,1]){const x=side*1.37;box(carRoot,`door-front-${side}`,[.1,.72,1.42],[x,1.16,-.45],body,'door');box(carRoot,`door-rear-${side}`,[.1,.7,1.02],[x,1.15,1.02],body,'door');box(carRoot,`window-front-${side}`,[.04,.52,1.25],[side*1.25,1.76,-.45],glass,null,{transparent:true,opacity:.7});box(carRoot,`window-rear-${side}`,[.04,.5,.88],[side*1.25,1.75,1.02],glass,null,{transparent:true,opacity:.7});box(carRoot,`pillar-front-${side}`,[.08,.7,.09],[side*1.14,1.8,-.9],trim);box(carRoot,`pillar-mid-${side}`,[.08,.68,.09],[side*1.28,1.8,.42],trim);box(carRoot,`pillar-rear-${side}`,[.08,.7,.09],[side*1.14,1.8,1.55],trim);box(carRoot,`belt-${side}`,[.025,.03,4],[side*1.39,1.48,0],trim);box(carRoot,`handle-${side}`,[.06,.04,.22],[side*1.44,1.38,-.75],trim);}
 // hinged hood, front points toward -Z
 hoodPivot=new THREE.Group();hoodPivot.position.set(0,1.36,-1.35);hoodPivot.name='hood-pivot';carRoot.add(hoodPivot);const hood=new THREE.Mesh(new THREE.BoxGeometry(2.55,.16,1.62),material(0xb5bd91,{roughness:.32,metalness:.23}));hood.position.set(0,0,-.8);addMesh(hood,hoodPivot,'hood');
 box(carRoot,'front-fascia',[2.62,.45,.2],[0,1.0,-2.97],body);box(carRoot,'rear-fascia',[2.62,.42,.2],[0,.98,2.88],body);box(carRoot,'front-bumper',[2.85,.12,.18],[0,.7,-3.06],trim,null,{metalness:.8,roughness:.25});box(carRoot,'rear-bumper',[2.85,.12,.18],[0,.7,2.98],trim,null,{metalness:.8,roughness:.25});
 for(const s of [-1,1]){const x=s*.88;box(carRoot,`lamp-frame-${s}`,[.68,.38,.1],[x,1.32,-3.05],0x51574e,'headlight');box(carRoot,`lamp-${s}`,[.55,.28,.08],[x,1.33,-3.11],0xe6d9a5,'headlight',{emissive:0x584720,emissiveIntensity:.12});}
 // front engine visible after opening the hood
 const engine=new THREE.Group();engine.name='engine-bay';engine.position.set(0,0,-1.85);carRoot.add(engine);
 box(engine,'block',[1.1,.62,.82],[0,.75,0],0x646d62,'engine');box(engine,'head',[1.14,.24,.9],[0,1.2,0],0x9da191,'cylinder-head',{metalness:.55});box(engine,'valve-cover',[.62,.15,.7],[0,1.4,0],0x68734f,'cylinder-head');
 for(let i=0;i<4;i++){cyl(engine,`spark-${i}`,.05,.16,[.38,1.49,-.3+i*.2],0xd5d2be,'spark',[0,0,0],.75);}
 box(engine,'battery',[.44,.4,.58],[-.75,.84,-.08],0x343c36,'battery');cyl(engine,'air-filter',.28,.12,[.1,1.59,-.22],0x424941,'engine');
 // wheels; front hub faces offer a separate brake hit target
 for(const s of [-1,1])for(const z of [-2.12,2.08]){const g=new THREE.Group();g.position.set(s*1.35,.65,z);carRoot.add(g);cyl(g,'tire',.54,.34,[0,0,0],0x202422,'wheel',[0,0,Math.PI/2],.03);cyl(g,'rim',.34,.05,[s*.19,0,0],0x9ca299,'wheel',[0,0,Math.PI/2],.8);cyl(g,'hub',.14,.06,[s*.225,0,0],0xc3c7ba,z<0?'brake':'wheel',[0,0,Math.PI/2],.85);if(z<0){const cal=box(g,'caliper',[.09,.23,.17],[s*.23,.06,.15],0x9b453a,'brake');const ring=new THREE.Mesh(new THREE.TorusGeometry(.22,.022,8,32),material(0xd0d2c8,{metalness:.8,roughness:.3}));ring.position.set(s*.27,0,0);ring.rotation.y=s*Math.PI/2;addMesh(ring,g,'brake');}}
 // rest of selectable engine-bay items
 for(const s of [-1,1]){box(carRoot,`rear-lamp-${s}`,[.3,.3,.06],[s*.98,1.2,2.98],0xa63c2e);}
}
async function loadLocalModel(){
 const path='/models/vaz_2105.glb';
 try{
  const probe=await fetch(path,{method:'HEAD'});if(!probe.ok)return;
  const draco=new DRACOLoader();draco.setDecoderPath('/node_modules/three/examples/jsm/libs/draco/');
  const loader=new GLTFLoader();loader.setDRACOLoader(draco);
  let gltf;try{gltf=await loader.loadAsync(path);}finally{draco.dispose();}
  const imported=gltf.scene;imported.rotation.y=0;imported.updateMatrixWorld(true);
  let bounds=new THREE.Box3().setFromObject(imported), size=bounds.getSize(new THREE.Vector3());
  if(size.x>size.z)imported.rotation.y=Math.PI/2;
  imported.updateMatrixWorld(true);bounds=new THREE.Box3().setFromObject(imported);size=bounds.getSize(new THREE.Vector3());
  const longest=Math.max(size.x,size.z);if(!longest)throw new Error('Пустая или некорректная модель');
  const scale=5.7/longest, center=bounds.getCenter(new THREE.Vector3());
  imported.scale.setScalar(scale);imported.position.set(-center.x*scale,-bounds.min.y*scale,-center.z*scale);
  const modelRoot=new THREE.Group();modelRoot.name='vaz-2105-local-glb';modelRoot.add(imported);
  scene.remove(carRoot);carRoot=modelRoot;scene.add(carRoot);hitMeshes.length=0;byPart.clear();
  imported.traverse(obj=>{
   if(!obj.isMesh)return;obj.castShadow=true;obj.receiveShadow=true;
   const partId=partIdFromModelNames(obj);
   if(partId)registerModelHit(obj,partId);
  });
  const normalizedSize=size.clone().multiplyScalar(scale);
  if(!byPart.has('wheel'))addWheelHotspots(normalizedSize);
  $('#hoodToggle').disabled=true;$('#hoodToggle').title='Открывание капота для загруженной модели ещё не настроено';
  $('#sceneNote').textContent='Локальная GLB-модель загружена. Выберите деталь или главу в оглавлении.';
  console.info('Загружена локальная модель ВАЗ-2105',size);
 }catch(err){console.warn('Не удалось загрузить models/vaz_2105.glb; оставлена встроенная модель.',err);}
}
function partIdFromModelNames(obj){
 const names=[];let node=obj;for(let i=0;node&&i<3;i++,node=node.parent)names.push(node.name||'');
 const n=names.join(' ').toLocaleLowerCase('ru');
 if(/wheel|tire|tyre|rim|колес|шина|шинок|диск колеса/.test(n))return 'wheel';
 if(/brake|caliper|rotor|тормоз|суппорт|тормозн/.test(n))return 'brake';
 if(/headlight|lamp|фара|оптик/.test(n))return 'headlight';
 if(/spark|свеч/.test(n))return 'spark';
 if(/battery|аккум/.test(n))return 'battery';
 if(/hood|bonnet|капот/.test(n))return 'hood';
 if(/door|двер/.test(n))return 'door';
 if(/cylinder.?head|head.?block|гбц|головк/.test(n))return 'cylinder-head';
 if(/engine|motor|двигател|мотор/.test(n))return 'engine';
 return null;
}
function registerModelHit(mesh,id){
 mesh.userData.partId=id;hitMeshes.push(mesh);if(!byPart.has(id))byPart.set(id,[]);byPart.get(id).push(mesh);
 const mats=Array.isArray(mesh.material)?mesh.material:[mesh.material];
 baseEmissive.set(mesh,mats.map(m=>m?.emissive?.getHex?.()??0));
}
function addWheelHotspots(size){
 const x=Math.max(size.x*.37,.72), z=Math.max(size.z*.34,1.65), y=Math.max(size.y*.2,.35);
 for(const side of [-1,1])for(const axle of [-1,1]){
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(Math.max(size.x*.22,.48),Math.max(size.y*.42,.55),Math.max(size.z*.13,.55)),new THREE.MeshBasicMaterial({transparent:true,opacity:0,depthWrite:false,colorWrite:false}));
  mesh.name=`wheel-hotspot-${side}-${axle}`;mesh.position.set(side*x,y,axle*z);mesh.userData.partId='wheel';carRoot.add(mesh);hitMeshes.push(mesh);
 }
}
function raycast(e){const rect=renderer.domElement.getBoundingClientRect();pointer.x=((e.clientX-rect.left)/rect.width)*2-1;pointer.y=-((e.clientY-rect.top)/rect.height)*2+1;raycaster.setFromCamera(pointer,camera);return raycaster.intersectObjects(hitMeshes,false)[0]?.object||null;}
function onMove(e){if(e.buttons)return;const o=raycast(e);hoveredId=o?.userData.partId||null;renderer.domElement.style.cursor=hoveredId?'pointer':'grab';refreshHighlights();}
function refreshHighlights(){for(const [id,meshes] of byPart)for(const m of meshes){const mats=Array.isArray(m.material)?m.material:[m.material],saved=baseEmissive.get(m);for(let i=0;i<mats.length;i++){const mat=mats[i];if(!mat?.emissive)continue;const original=Array.isArray(saved)?(saved[i]??0):(saved??0);mat.emissive.setHex(id===selectedId?0x799537:id===hoveredId?0x63813a:original);mat.emissiveIntensity=id===selectedId?.34:id===hoveredId?.25:0;}}}
function resize(){if(!renderer)return;const w=Math.max(host.clientWidth,1),h=Math.max(host.clientHeight,1);renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}
function animate(){requestAnimationFrame(animate);controls?.update();renderer?.render(scene,camera);}
function setHood(open){hoodOpen=open;if(hoodPivot)hoodPivot.rotation.x=open ? 0.82 : 0;$('#hoodToggle').classList.toggle('open',open);$('#hoodToggle').setAttribute('aria-pressed',String(open));}

// Catalog and controls
for(const b of document.querySelectorAll('.catalog-mode'))b.addEventListener('click',()=>{if(mode!==b.dataset.mode){selectedId=null;selectedRepairId=null;detailContent.hidden=true;detailEmpty.hidden=false;refreshHighlights();}mode=b.dataset.mode;filter='all';document.querySelectorAll('.filter-chip').forEach(x=>x.classList.toggle('active',x.dataset.filter==='all'));renderCatalog();});
for(const b of document.querySelectorAll('.filter-chip'))b.addEventListener('click',()=>{filter=b.dataset.filter;document.querySelectorAll('.filter-chip').forEach(x=>x.classList.toggle('active',x===b));renderCatalog();});
$('#searchInput').addEventListener('input',renderCatalog);$('#searchInput').addEventListener('keydown',e=>{if(e.key==='Escape'){e.currentTarget.value='';renderCatalog();e.currentTarget.blur();}});
$('#resetView').addEventListener('click',()=>{camera.position.set(7.5,5.1,8.4);controls.target.set(0,1.05,0);controls.update();setHood(false);});
$('#hoodToggle').addEventListener('click',()=>setHood(!hoodOpen));$('#zoomIn').addEventListener('click',()=>{camera.position.multiplyScalar(.88);controls.update();});$('#zoomOut').addEventListener('click',()=>{camera.position.multiplyScalar(1.13);controls.update();});
$('#helpButton').addEventListener('click',()=>{$('#modalBackdrop').hidden=false;});$('#safetyButton').addEventListener('click',()=>{$('#modalBackdrop').hidden=false;});$('#modalClose').addEventListener('click',()=>$('#modalBackdrop').hidden=true);$('#modalOk').addEventListener('click',()=>$('#modalBackdrop').hidden=true);$('#modalBackdrop').addEventListener('click',e=>{if(e.target.id==='modalBackdrop')e.currentTarget.hidden=true;});
document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();$('#searchInput').focus();}if(e.key==='Escape'){if(selectedId||selectedRepairId)closeDetails();$('#modalBackdrop').hidden=true;}if(/^[1-9]$/.test(e.key)&&!['INPUT','TEXTAREA'].includes(document.activeElement.tagName)){const i=Number(e.key)-1, item=mode==='parts'?parts[i]:repairs[i];if(item)mode==='parts'?selectPart(item.id):selectRepair(item.id);}});

try{await loadData();initScene();}catch(err){console.error(err);$('#loader').classList.add('done');$('#sceneNote').textContent='Не удалось загрузить данные. Проверьте, что приложение запущено через node server.js.';}
