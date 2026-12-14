'use strict';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const svg=id=>'<svg aria-hidden="true"><use href="#'+id+'"/></svg>';
const fmt=n=>String(n).padStart(3,'0'), text=(tag,t)=>Object.assign(document.createElement(tag),{textContent:t});
const key=CONFIG.key, store=CONFIG.store, state={votes:{},notes:{}};
const filters=['all','left','kept','super','killed','notes'], labels={K:'Kept',S:'Superlike',D:'Killed','':''};
const byID=new Map(), sections=new Map(), token=crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
const editor=$('#editor'), box=$('textarea'), zoom=$('#zoom'), summary=$('#summary'), groups=$('#groups'), main=$('main');
let items,feed,filter='all',editing,large,db,localOK=false,backupOK=false,changed=false,active=false,follow=true,clock=0;
let syncTimer,again=false,busy=false,attempts=0,firstPending=0,undoTimer,scrollTimer,scrollLock=0;

const vote=id=>state.votes[id]?.v||'',note=id=>state.notes[id]?.all||'',noted=id=>!!note(id).trim();
const newer=(a,b)=>a&&(!b||a.t>b.t||(a.t===b.t&&String(a.device)>String(b.device)));
const stamp=data=>({...data,t:clock=Math.max(Date.now(),clock+1),device:token});
function merge(data){
 let redraw=false,write=false;
 if(!data||typeof data!=='object')return false;
 for(const field of ['votes','notes']){
  for(const [id,r] of Object.entries(data[field]||{})){
   if(!byID.has(id)||!r||!Number.isSafeInteger(r.t)||r.t>Date.now()+86400000)continue;
   if(field==='votes'?!['','S','K','D'].includes(r.v):typeof r.all!=='string')continue;
   if(newer(r,state[field][id])){
    state[field][id]=r;clock=Math.max(clock,r.t);redraw=write=true;
    if(field==='notes'&&editing===id&&editor.open&&box.value!==r.all){
      if(document.activeElement!==box)box.value=r.all;
      else if(!box.value)box.value=r.all;
    }
   }
  }
 }
 const p=data.progress;
 if(p&&byID.has(p.id)&&Number.isSafeInteger(p.t)&&p.t<Date.now()+86400000&&filters.includes(p.filter)&&newer(p,state.progress)){
  state.progress=p;clock=Math.max(clock,p.t);write=true;
 }
 if(redraw&&active)refresh();
 return write;
}
function ahead(data){
 for(const field of ['votes','notes'])for(const [id,r] of Object.entries(state[field]))if(newer(r,data[field]?.[id]))return true;
 return !!newer(state.progress,data.progress);
}
function database(){
 return new Promise(resolve=>{
  let req;
  try{req=indexedDB.open(key,1)}catch{resolve();return}
  req.onupgradeneeded=()=>req.result.createObjectStore('snapshots');
  req.onsuccess=()=>{
   db=req.result;
   const r=db.transaction('snapshots').objectStore('snapshots').get('latest');
   r.onsuccess=()=>{backupOK=true;merge(r.result);resolve()};
   r.onerror=()=>resolve();
  };
  req.onerror=req.onblocked=()=>resolve();
  setTimeout(resolve,1200);
 });
}
function persist(){
 try{localStorage.setItem(key,JSON.stringify(state));localOK=true}catch{localOK=false}
 if(db)try{
  const tx=db.transaction('snapshots','readwrite');
  tx.objectStore('snapshots').put(state,'latest');
  tx.oncomplete=()=>{backupOK=true};tx.onabort=()=>{backupOK=false};
 }catch{backupOK=false}
}
function status(short,detail,bad=false){

 if(!localOK&&!backupOK&&short!=='Synced'){short='Unsaved';detail='Device storage unavailable. Keep this page open until synced or save a backup.';bad=true}
 for(const el of $$('.sync')){el.textContent=short;el.classList.toggle('warn',bad)}
 $('#info').textContent=detail;$('#info').classList.toggle('warn',bad);
 $('#status').title=detail;
}
function queue(ms=480){
 clearTimeout(syncTimer);
 syncTimer=setTimeout(sync,ms);
}
function save(ms=480){
 changed=true;follow=false;persist();
 if(!store){status('On device','Saved on this device only.');return}
 if(!firstPending)firstPending=Date.now();
 status('Saving…','Saved on this device. Waiting for online confirmation.');
 queue(Math.max(0,Math.min(ms,firstPending+2500-Date.now())));
}
async function request(payload){
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),14000);
 try{
  const res=await fetch(store+(payload?'':'?t='+Date.now()+'-'+Math.random()),{
   signal:ctrl.signal,cache:'no-store',...(payload?{method:'POST',headers:{'Content-Type':'application/json'},body:payload,keepalive:payload.length<15500}:{})
  });
  if(!res.ok)throw Error('Network '+res.status);
  if(payload){await res.text();return}
  const data=await res.json();
  if(!data||!data.votes||typeof data.votes!=='object'||Array.isArray(data.votes)||data.notes&&typeof data.notes!=='object')throw Error('Invalid reply');
  return data;
 }finally{clearTimeout(timer)}
}
async function sync(){
 if(!store||!active)return;
 if(busy){again=true;return}
 clearTimeout(syncTimer);busy=true;firstPending=0;
 try{
  let data=await request();
  if(merge(data))persist();
  if(follow&&state.progress){restore();follow=false}
  if(ahead(data)){
   // Re-read before every write, merge by photo and field, then confirm the actual saved document.
   const pack=JSON.stringify({...data,...state,votes:{...data.votes,...state.votes},notes:{...data.notes,...state.notes}});
   await request(pack);data=await request();
   if(merge(data))persist();
   if(ahead(data)){changed=true;again=true;return}
  }
  changed=false;attempts=0;
  status('Synced','Votes, notes and progress match the online copy. Anyone with this public link can view and edit them.');
 }catch{
  attempts++;status('Retrying','Saved on this device. Waiting for a connection to sync. Keep this page or reopen it on this device.',true);
 }finally{
  busy=false;
  if(again){again=false;queue(400)}
  else if(attempts)queue(Math.min(30000,1000*Math.pow(2,Math.min(attempts,5))));
  else if(!document.hidden)queue(changed?500:16000);
 }
}
function matches(id,f=filter){
 const v=vote(id);
 return f==='all'||(f==='left'&&!v)||(f==='kept'&&(v==='K'||v==='S'))||(f==='super'&&v==='S')||(f==='killed'&&v==='D')||(f==='notes'&&noted(id));
}
function actions(x,expanded=false){
 const row=document.createElement('div');row.className='tools';
 row.innerHTML=(expanded?'<button class="keep">'+svg('tick')+'Keep</button>':'')+
 '<button class="super" title="Superlike" aria-label="Superlike">'+svg('star')+'</button>'+
 '<button class="note">'+svg('pencil')+'Notes</button><button class="kill">Kill</button>';
 for(const [name,value] of [['keep','K'],['super','S'],['kill','D']]){
  const b=row.querySelector('.'+name);if(b)b.onclick=()=>decide(x,value);
 }
 row.querySelector('.note').onclick=()=>edit(x);
 return row;
}
function paint(row,id){
 const v=vote(id);
 for(const [name,value] of [['keep','K'],['super','S'],['kill','D']]){
  const b=row.querySelector('.'+name);if(b)b.setAttribute('aria-pressed',v===value);
 }
 row.querySelector('.note').classList.toggle('noted',noted(id));
 row.querySelector('.note').title=note(id)||'Notes';
}
function tile(x){
 const a=x.el=document.createElement('article');a.id='photo-'+x.id;a.setAttribute('aria-label','Photo '+x.n+', '+x.id);
 a.innerHTML='<div class="frame"><button class="photo" disabled><img alt="" decoding="async"><span class="num"></span><span class="stamp"></span></button><button class="plus">'+svg('plus')+'</button></div>';
 x.tools=actions(x);a.append(x.tools);
 x.photo=a.querySelector('.photo');x.img=a.querySelector('img');x.mark=a.querySelector('.stamp');
 x.photo.style.aspectRatio=x.w+'/'+x.h;
 x.photo.setAttribute('aria-label','Keep photo '+x.n);
 a.querySelector('.num').textContent=fmt(x.n);
 x.photo.onclick=()=>x.error?loadPhoto(x,true):decide(x,'K');
 const plus=a.querySelector('.plus');plus.setAttribute('aria-label','Enlarge photo '+x.n);plus.onclick=()=>enlarge(x);
 x.img.onload=()=>{doneLoading(x);x.error=false;x.photo.disabled=false;a.querySelector('.num').textContent=fmt(x.n)};
 x.img.onerror=()=>{doneLoading(x);if(!x.img.hasAttribute('src'))return;x.error=true;x.photo.disabled=false;a.querySelector('.num').textContent='Retry'};
 return a;
}
// Keep visible rows ahead of look-ahead previews, including after long jumps.
const waiting=new Set(),inFlight=new Set();
let pumping=0;
function schedule(){
 if(pumping)return;
 pumping=setTimeout(()=>{
  pumping=0;
  const top=$('header').offsetHeight,bottom=innerHeight;
  const ranked=[];
  for(const x of waiting){
   if(x.el.hidden||x.img.hasAttribute('src')){waiting.delete(x);continue}
   const r=x.el.getBoundingClientRect();
   const score=r.bottom<=top?bottom+(top-r.bottom)*2:r.top>=bottom?r.top:Math.max(0,r.top);
   ranked.push({x,score});
  }
  ranked.sort((a,b)=>a.score-b.score);
  for(const {x,score} of ranked){
   if(inFlight.size>=(score<bottom?5:3))break;
   x.img.fetchPriority=score<bottom?'high':'low';loadPhoto(x);
  }
 });
}
function doneLoading(x){inFlight.delete(x);if(waiting.size)schedule()}
function loadPhoto(x,retry=false){
 waiting.delete(x);
 if(!x.img.hasAttribute('src')||retry){inFlight.add(x);x.photo.disabled=true;x.img.src=x.thumb+(retry?'?retry='+Date.now():'')}
}
// Drop distant decoded bitmaps. Thumbnails stay in the browser's own cache.
const distant=new IntersectionObserver(entries=>{
 for(const e of entries)if(!e.isIntersecting){
  const x=byID.get(e.target.id.slice(6));
  distant.unobserve(e.target);waiting.delete(x);doneLoading(x);x.photo.disabled=true;x.img.removeAttribute('src');
  aheadPhotos.observe(e.target);
 }
},{rootMargin:'3200px'});
const aheadPhotos=new IntersectionObserver(entries=>{
 for(const e of entries)if(e.isIntersecting){const x=byID.get(e.target.id.slice(6));waiting.add(x);aheadPhotos.unobserve(e.target);distant.observe(e.target);schedule()}
},{rootMargin:navigator.connection?.saveData?'500px':'1500px'});
function refresh(){
 let visible=0,voted=0;
 for(const [id,g] of sections){
  let count=0,done=0;
  for(const x of g.items){
   const v=vote(x.id),n=noted(x.id);
   if(v){done++;voted++}
   if(x.render!==v+n){
    x.render=v+n;x.el.dataset.v=v;x.mark.textContent=labels[v];x.photo.setAttribute('aria-pressed',v==='K'||v==='S');paint(x.tools,x.id);
   }
   const show=matches(x.id);
   if(x.el.hidden===show)x.el.hidden=!show;
   if(show){count++;visible++}
  }
  g.el.hidden=!count;
  g.count.textContent=filter==='all'?done+' / '+g.items.length:count+' of '+g.items.length;
 }
 $('#tally').textContent=voted+' / '+items.length;
 $('#bar').style.width=100*voted/items.length+'%';
 $('#empty').hidden=!!visible;$('#empty p').textContent=filter==='left'?'Every photo has a vote.':'No photos in this view yet.';
 for(const b of $$('nav button'))b.setAttribute('aria-pressed',b.dataset.filter===filter);
 if(zoom.open)paint($('#zoomTools'),large.id);
 if(summary.open)summaryCounts();
}
function summaryCounts(){
 const counts=$('#counts');counts.replaceChildren();
 for(const [name,f] of [['Left to review','left'],['Kept, including stars','kept'],['Superlikes','super'],['Killed','killed'],['With notes','notes']]){
  const row=text('div',name);row.append(text('b',items.filter(x=>matches(x.id,f)).length));counts.append(row);
 }
}
function remember(){
 if(!active||scrollLock||zoom.open||editor.open)return;
 const top=$('header').getBoundingClientRect().bottom;
 const x=items.find(x=>!x.el.hidden&&x.el.getBoundingClientRect().bottom>top+3);
 if(!x)return;
 const offset=Math.round((x.el.getBoundingClientRect().top-top)*1000/x.el.offsetHeight);
 const p=state.progress;
 if(p&&p.id===x.id&&p.offset===offset&&p.filter===filter)return;
 state.progress=stamp({id:x.id,filter,offset});save(1200);
}
function go(el,offset=0){
 scrollLock++;const y=el.getBoundingClientRect().top+scrollY-$('header').offsetHeight-offset;
 window.scrollTo(0,y);
 requestAnimationFrame(()=>requestAnimationFrame(()=>{scrollLock--}));
}
function restore(){
 const p=state.progress;if(!p)return;
 const x=byID.get(p.id);if(!x)return;
 filter=matches(p.id,p.filter)?p.filter:'all';refresh();
 const section=sections.get(x.group);
 if(p.offset>0&&section.items[0]===x)go(section.el);
 else go(x.el,Math.max(-1,Math.min(.6,Number(p.offset)/1000||0))*x.el.offsetHeight);
}
function choose(f){
 follow=false;filter=f;refresh();go(main);setTimeout(remember,140);
}
function decide(x,v){
 const old=vote(x.id), next=v===old?'':v;
 state.votes[x.id]=stamp({v:next});save();refresh();
 const undo=$('#undo');clearTimeout(undoTimer);undo.hidden=true;
 if(x.el.hidden&&!zoom.open){
  undo.querySelector('span').textContent=fmt(x.n)+' · '+(labels[next]||'Vote cleared');
  const mark=state.votes[x.id].t;
  undo.querySelector('button').onclick=()=>{
   undo.hidden=true;
   if(state.votes[x.id].t===mark){state.votes[x.id]=stamp({v:old});save();refresh();remember()}
  };
  undo.hidden=false;undoTimer=setTimeout(()=>undo.hidden=true,3800);
 }
 remember();
}
function edit(x){
 editing=x.id;$('#editor h2').textContent='Notes · '+fmt(x.n);
 $('#editor img').src=x.thumb;box.value=note(x.id);editor.showModal();box.focus();
}
box.oninput=()=>{
 state.notes[editing]=stamp({all:box.value,shots:{}});save(720);
};
editor.onclose=()=>{editing=null;refresh();remember();if(changed)queue(0)};
function links(){
 const q=$('#search').value.trim().toLowerCase(),el=$('#links');el.replaceChildren();
 function add(label,caption,x,group){
  const a=text('a',label);a.append(text('span',caption));a.href='#'+(group?group.el.id:x.el.id);
  a.onclick=e=>{
   e.preventDefault();follow=false;groups.close();filter='all';refresh();
   go(group?group.el:x.el);loadPhoto(x);setTimeout(remember,120);
  };el.append(a);
 }
 if(!q)for(const [k,g] of sections)add(feed.groups[k],g.items.length+' photos',g.items[0],g);
 else for(const x of items)if(x.id.toLowerCase().includes(q)||fmt(x.n).includes(q)||feed.groups[x.group].toLowerCase().includes(q))add(fmt(x.n)+' · '+x.id,labels[vote(x.id)],x);
 if(!el.children.length)el.append(text('p','No matching photos.'));
 el.scrollTop=0;
}
$('#jump').onclick=()=>{$('#search').value='';links();groups.showModal()};
$('#search').oninput=links;
$('#status').onclick=()=>{summaryCounts();summary.showModal()};
$('#save').onclick=()=>{status('Checking…','Checking online copy…');sync()};
$('#backup').onclick=()=>{
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(state,null,2)],{type:'application/json'}));
 a.download='venture-13dec-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
};
for(const button of $$('nav button'))button.onclick=()=>choose(button.dataset.filter);
$('#all').onclick=()=>choose('all');
for(const button of $$('.close'))button.onclick=()=>button.closest('dialog').close();
for(const d of $$('dialog'))d.onclick=e=>{if(e.target===d){const r=d.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close()}};
// Magnify the original around the fingers' midpoint. Constrain panning to the actual photo bounds.
const stage=$('#stage'), plane=$('#plane'), full=$('#full'), points=new Map();
let scale=1,tx=0,ty=0,start,tap,gesture=false,drawFrame,loadNumber=0;
const clamp=(v,b)=>Math.min(b,Math.max(-b,v));
function draw(){
 const w=stage.clientWidth,h=stage.clientHeight,fit=Math.min(w/large.w,h/large.h);
 tx=clamp(tx,Math.max(0,(large.w*fit*scale-w)/2));ty=clamp(ty,Math.max(0,(large.h*fit*scale-h)/2));
 if(!drawFrame)drawFrame=requestAnimationFrame(()=>{plane.style.transform='translate3d('+tx+'px,'+ty+'px,0) scale('+scale+')';stage.style.cursor=scale>1?'grab':'zoom-in';drawFrame=0});
}
function reset(){scale=1;tx=ty=0;points.clear();tap=null;draw()}
function locationOf(e){const r=stage.getBoundingClientRect();return {x:e.clientX-r.left-r.width/2,y:e.clientY-r.top-r.height/2}}
function centre(){
 const [a,b]=points.values();
 return b?{x:(a.x+b.x)/2,y:(a.y+b.y)/2,d:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))}:{...a,d:1};
}
function begin(){start={...centre(),scale,tx,ty,time:performance.now()}}
function transform(from,to,s){
 scale=Math.min(10,Math.max(1,s));
 tx=to.x-(from.x-from.tx)*scale/from.scale;ty=to.y-(from.y-from.ty)*scale/from.scale;draw();
}
function zoomAt(p,s){transform({...p,scale,tx,ty},p,s)}
stage.onpointerdown=e=>{
 if(e.target!==stage||e.button!==0)return;
 stage.setPointerCapture(e.pointerId);points.set(e.pointerId,locationOf(e));begin();gesture=points.size>1;
};
stage.onpointermove=e=>{
 if(!points.has(e.pointerId))return;
 points.set(e.pointerId,locationOf(e));const p=centre();
 if(Math.hypot(p.x-start.x,p.y-start.y)>6)gesture=true;
 if(gesture)transform(start,p,start.scale*p.d/start.d);
};
stage.onpointerup=stage.onpointercancel=stage.onlostpointercapture=e=>{
 if(!points.delete(e.pointerId))return;
 if(points.size){begin();gesture=true;return}
 const now=performance.now(),p=locationOf(e);
 if(e.type==='pointerup'&&!gesture&&now-start.time<320){
  if(e.pointerType==='mouse'||(tap&&now-tap.time<360&&Math.hypot(tap.x-p.x,tap.y-p.y)<42)){
   zoomAt(p,scale>1?1:2.5);tap=null;
  }else tap={...p,time:now};
 }else tap=null;
};
stage.addEventListener('wheel',e=>{e.preventDefault();zoomAt(locationOf(e),scale*Math.exp(-e.deltaY*.008))},{passive:false});
stage.addEventListener('gesturestart',e=>e.preventDefault());
stage.addEventListener('gesturechange',e=>e.preventDefault());
function loadOriginal(retry=false){
 const n=++loadNumber,x=large;
 $('#retry').hidden=true;$('#original').textContent='Loading…';
 const img=new Image();img.decoding='async';img.fetchPriority='high';
 img.onload=()=>{
  if(n!==loadNumber)return;
  full.src=img.src;$('#original').textContent=x.w+' × '+x.h;
 };
 img.onerror=()=>{if(n===loadNumber){$('#retry').hidden=false;$('#original').textContent='Original'}};
 img.src=x.src+(retry?'?retry='+Date.now():'');
}
function enlarge(x){
 large=x;$('#preview').src=x.thumb;full.removeAttribute('src');
 $('#file').textContent=fmt(x.n)+' · '+x.id;$('#original').href=x.src;
 $('#zoomTools').replaceChildren(actions(x,true));paint($('#zoomTools'),x.id);
 zoom.showModal();reset();loadOriginal();
}
$('#retry').onclick=()=>loadOriginal(true);
zoom.onclose=()=>{loadNumber++;full.removeAttribute('src');$('#preview').removeAttribute('src');points.clear();large=null;remember()};
window.addEventListener('resize',()=>{if(zoom.open)reset()});
window.addEventListener('scroll',()=>{
 if(!active||scrollLock||zoom.open||editor.open||summary.open||groups.open)return;
 follow=false;clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>{scrollTimer=null;remember()},220);
},{passive:true});
function flush(){
 if(!active)return;
 if(scrollTimer){clearTimeout(scrollTimer);scrollTimer=null;remember()}
 if(changed)sync();
}
window.addEventListener('pagehide',flush);
document.addEventListener('visibilitychange',()=>document.hidden?flush():sync());
window.addEventListener('online',()=>queue(50));
window.addEventListener('storage',e=>{
 if(e.key===key&&e.newValue&&active)try{if(merge(JSON.parse(e.newValue)))queue(300)}catch{}
});
window.addEventListener('pageshow',e=>{if(e.persisted)sync()});
async function boot(){
 history.scrollRestoration='manual';
 feed=await fetch('feed.json?v=1797216864').then(r=>r.json());items=feed.items;
 for(const [i,x] of items.entries()){
  x.n=i+1;x.src='media/'+x.id+'.jpg';x.thumb='thumbs/'+x.id+'.jpg';byID.set(x.id,x);
 }
 try{merge(JSON.parse(localStorage.getItem(key)))}catch{}
 const ready=database();
 const fragment=document.createDocumentFragment();
 for(const k of feed.order){
  const el=document.createElement('section'),title=text('h3',feed.groups[k]),count=text('span',''),grid=document.createElement('div');
  el.id='group-'+k;title.append(count);grid.className='grid';el.append(title,grid);fragment.append(el);
  const list=items.filter(x=>x.group===k);sections.set(k,{el,items:list,count});
  for(const x of list)grid.append(tile(x));
 }
 await ready;
 main.replaceChildren(fragment);active=true;refresh();persist();
 if(state.progress)restore();
 for(const x of items)aheadPhotos.observe(x.el);
 $('#jump').disabled=$('#status').disabled=false;
 if(store){status('Checking…','Checking the online copy…');await sync()}
 else status('On device','Saved on this device only.');
}
$('#jump').disabled=$('#status').disabled=true;
boot().catch(e=>{console.error(e);main.replaceChildren(text('p','Unable to open photos. Check your connection and reload.'));main.firstChild.id='loading'});
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
