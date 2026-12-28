
(function(){
const OD0=[
 {id:1,t:'琐事',x:'论文proposal'},
 {id:2,t:'琐事',x:'居留卡材料整理'},
 {id:3,t:'KaiSpan',x:'fix：任务委派可以取消、店长没有完成也不能被阻塞'},
 {id:4,t:'KaiSpan',x:'feat：把门店屏蔽掉'},
 {id:5,t:'KaiSpan',x:'feat：对账-工资/保险不参与对账'},
 {id:6,t:'KaiSpan',x:'feat：统计-工资税+保险+员工成本 pdf + kasse csv'},
 {id:7,t:'KaiSpan',x:'原型理解+同步github'}];
const IN0=[
 {id:11,t:'个人 AI 工作流',x:'do-review 写成手写状态机，脚本降载；记忆联动但只负责模型偏好而不是工作流'},
 {id:12,t:'KaiSpan',x:'HR模块 staging 上线'},
 {id:13,t:'未分类',x:'FSI pattern drill'},
 {id:14,t:'个人 AI 工作流',x:'本地不用langchain的话是怎么使用 ai + tooluse 实现多步骤的'},
 {id:15,t:'个人 AI 工作流',x:'`qa:document` 这种命令怎么实现的，document 是如何被脚本管理起来的、lint 的原理'},
 {id:16,t:'KaiSpan',x:'MailerSend 配置好，测邮箱'}];
const DAYS=[14,15,16,17,18,19,20];
const GRIP='<svg class="grip" viewBox="0 0 10 16" fill="currentColor"><circle cx="2.5" cy="3" r="1.3"/><circle cx="7.5" cy="3" r="1.3"/><circle cx="2.5" cy="8" r="1.3"/><circle cx="7.5" cy="8" r="1.3"/><circle cx="2.5" cy="13" r="1.3"/><circle cx="7.5" cy="13" r="1.3"/></svg>';
let S={od:[],inbox:[],pend:[],today:[],week:[]},nowIdx=0,lastAdded=null,nextId=100;
const $=id=>document.getElementById(id);
const esc=t=>String(t).replace(/&/g,'&amp;').replace(/</g,'&lt;');
const cols=$('cols');

function taskLi(o,list,mode){
 const th=mode==='od'?`<div class="m"><span class="age">逾期 12 天</span><button class="claim" type="button" data-id="${o.id}" data-src="od">放今天</button></div>`:`<p class="th">${esc(o.t)}</p>`;
 return `<li class="task${o.id===lastAdded?' new':''}" data-id="${o.id}" data-from="${list}"><div class="in">${GRIP}<p class="ttl">${esc(o.x)}</p>${th}</div></li>`;
}
function render(){
 document.body.classList.toggle('is-clear',S.od.length===0);
 $('odCnt').textContent=S.od.length;
 $('odLead').textContent='逾期 '+S.od.length+' 条 · 最早卡了 12 天';
 const g={};S.od.forEach(o=>(g[o.t]=g[o.t]||[]).push(o));
 $('odBody').innerHTML=Object.keys(g).map(t=>`<section class="grp"><h4>${esc(t)}<b>${g[t].length}</b></h4><ul class="list" data-list="od">${g[t].map(o=>taskLi(o,'od','od')).join('')}</ul></section>`).join('');
 for(const k of ['inbox','pend','today','week']) $(k+'List').innerHTML=S[k].map(o=>taskLi(o,k,'n')).join('');
 $('inboxCnt').textContent=S.inbox.length;
 $('pendCnt').textContent=S.pend.length;$('pendSub').hidden=S.pend.length>0;$('pendZone').hidden=S.pend.length>0;
 $('weekCnt').textContent=S.week.length;$('weekSub').hidden=S.week.length>0;$('weekZone').hidden=S.week.length>0;
 $('todayCnt').textContent=S.today.length;
 $('todayEmpty').hidden=S.today.length>0;
 $('todayE2').textContent=S.od.length?'右边的旧账不会自己过来。认领一条，它才会落在这里。':'旧账清空了，今天从零开始。想做什么，去收件箱挑。';
 const sg=[...S.od.slice(0,2).map(o=>({o,src:'od'})),...S.inbox.filter(o=>o.x.length<40).slice(0,2).map(o=>({o,src:'inbox'}))];
 $('suggList').innerHTML=sg.map(({o,src})=>`<li class="task nodrag"><div class="in"><div class="sx"><p class="ttl">${esc(o.x)}</p><p class="th">${src==='od'?'逾期 12 天':'收件箱'} · ${esc(o.t)}</p></div><button class="claim" type="button" data-id="${o.id}" data-src="${src}">放今天</button></div></li>`).join('');
 $('week7').innerHTML=(nowIdx?`<span class="past">已过 ${nowIdx} 天 · 无任务</span>`:'')+DAYS.slice(nowIdx).map((d,i)=>`<i class="${i?'':'me'}">${d}</i>`).join('');
 $('pillOd').textContent='逾期 '+S.od.length;
 $('pillIn').textContent='收件箱 '+S.inbox.length;
 lastAdded=null;
}
function take(list,id){const i=S[list].findIndex(o=>o.id===id);return i<0?null:S[list].splice(i,1)[0]}
document.addEventListener('click',e=>{
 const b=e.target.closest('.claim');if(!b)return;
 const o=take(b.dataset.src,+b.dataset.id);if(o){S.today.push(o);lastAdded=o.id;render()}});
$('qa').addEventListener('keydown',e=>{
 if(e.key==='Enter'&&e.target.value.trim()&&!e.isComposing){S.inbox.push({id:nextId++,t:'未分类',x:e.target.value.trim()});e.target.value='';render()}});

/* ---------- focus mode ---------- */
function setFocus(on){
 cols.classList.toggle('focus',on);
 const f=$('fbtn');f.setAttribute('aria-pressed',on);
 const tip=on?'退出专注 (F)':'专注模式 (F)';f.dataset.tip=tip;f.setAttribute('aria-label',tip);
}
$('fbtn').addEventListener('click',()=>setFocus(!cols.classList.contains('focus')));
$('pillOd').addEventListener('click',()=>setFocus(false));
$('pillIn').addEventListener('click',()=>setFocus(false));
document.addEventListener('keydown',e=>{
 if(e.key!=='f'&&e.key!=='F')return;
 if(e.ctrlKey||e.metaKey||e.altKey||e.repeat||e.isComposing)return;
 const t=e.target;
 if(t&&((t.closest&&t.closest('input,textarea,select,[contenteditable]'))||t.isContentEditable))return;
 setFocus(!cols.classList.contains('focus'));
});

/* ---------- drag (pointer events, no library) ---------- */
let drag=null;
const real=(c,skip)=>c.classList.contains('task')&&!c.classList.contains('home')&&!c.classList.contains('slot')&&c!==skip;
function setH(el,h,m){el.style.height=h+'px';el.style.marginBottom=m+'px'}
function expand(el){setH(el,drag.h,8)}
function collapse(el){setH(el,0,0)}
function killSlot(){
 const s=drag.slot;if(!s)return;drag.slot=null;s.classList.add('dying');collapse(s);
 setTimeout(()=>s.remove(),480)}
function nextReal(el,sibs){let n=el.nextElementSibling;while(n&&!sibs.includes(n))n=n.nextElementSibling;return n||null}
function position(el,ul,y){
 const sibs=[...ul.children].filter(c=>real(c,el));
 let before=null;
 for(const c of sibs){const r=c.getBoundingClientRect();if(y<r.top+r.height/2){before=c;break}}
 if(el.parentNode===ul&&nextReal(el,sibs)===before)return;
 ul.insertBefore(el,before);
}
function targetAt(x,y){
 for(const c of document.querySelectorAll('[data-drop]')){
  const r=c.getBoundingClientRect();
  if(r.width>0&&r.height>0&&x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom)return c}
 return null}
function place(card,y){
 document.querySelectorAll('[data-drop].over').forEach(c=>{if(c!==card)c.classList.remove('over')});
 if(!card){if(drag.slot)killSlot();if(drag.originOk){expand(drag.home);drag.homeOn=true}return}
 card.classList.add('over');
 const ul=card.querySelector('ul[data-list]');
 if(ul===drag.originUl&&drag.originOk){
  if(drag.slot)killSlot();
  expand(drag.home);drag.homeOn=true;position(drag.home,ul,y);
 }else{
  collapse(drag.home);drag.homeOn=false;
  if(!drag.slot||drag.slot.parentNode!==ul){
   if(drag.slot)killSlot();
   const s=document.createElement('li');s.className='task slot';setH(s,0,0);ul.appendChild(s);void s.offsetHeight;drag.slot=s;
  }
  position(drag.slot,ul,y);expand(drag.slot);
 }
}
document.addEventListener('pointerdown',e=>{
 if(e.button!==0||drag)return;
 const el=e.target.closest('.task');
 if(!el||el.classList.contains('nodrag')||el.classList.contains('slot')||e.target.closest('button,input'))return;
 drag={el,id:+el.dataset.id,from:el.dataset.from,sx:e.clientX,sy:e.clientY,started:false,lx:e.clientX,slot:null,homeOn:true};
});
document.addEventListener('pointermove',e=>{
 if(!drag)return;
 if(!drag.started){if(Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)<5)return;start(e)}
 const g=drag.ghost;
 g.style.left=(e.clientX-drag.ox)+'px';g.style.top=(e.clientY-drag.oy)+'px';
 const dx=e.clientX-drag.lx;drag.lx=e.clientX;
 drag.rot=Math.max(-2,Math.min(2,drag.rot*.8+dx*.2));
 g.style.rotate=(Math.abs(drag.rot)<1?(drag.rot<0?-1:1):drag.rot)+'deg';
 place(targetAt(e.clientX,e.clientY),e.clientY);
});
function start(e){
 const el=drag.el,r=el.getBoundingClientRect();
 drag.h=r.height;drag.ox=e.clientX-r.left;drag.oy=e.clientY-r.top;drag.rot=1.2;
 drag.home=el;drag.originUl=el.parentNode;drag.originOk=drag.originUl.dataset.list!=='od';
 const g=el.cloneNode(true);g.classList.add('ghost');g.style.width=r.width+'px';g.style.left=r.left+'px';g.style.top=r.top+'px';
 document.body.appendChild(g);drag.ghost=g;
 setH(el,r.height,8);void el.offsetHeight;
 el.classList.add('home');
 document.body.classList.add('dragging');drag.started=true;
 requestAnimationFrame(()=>{g.style.scale='1.02';g.style.rotate='1.2deg'});
}
function finish(cancel){
 const d=drag;drag=null;if(!d||!d.started)return;
 document.body.classList.remove('dragging');
 document.querySelectorAll('[data-drop].over').forEach(c=>c.classList.remove('over'));
 let ph=d.el,dest=null;
 if(!cancel){
  if(d.slot&&d.slot.parentNode){ph=d.slot;dest=d.slot.parentNode}
  else if(d.homeOn&&d.originOk){ph=d.el;dest=d.originUl}
 }
 let idx=0;
 if(dest){for(const c of dest.children){if(c===ph)break;if(real(c))idx++}}
 const r=ph.getBoundingClientRect(),g=d.ghost;
 g.style.transition='left .26s var(--spring),top .26s var(--spring),scale .26s ease,rotate .26s ease';
 g.style.left=r.left+'px';g.style.top=r.top+'px';g.style.scale='1';g.style.rotate='0deg';
 const gi=g.querySelector('.in');if(gi)gi.style.boxShadow='0 1px 2px rgba(0,0,0,.04)';
 setTimeout(()=>{
  g.remove();
  if(dest){const o=take(d.from,d.id);if(o){S[dest.dataset.list].splice(idx,0,o);if(dest.dataset.list!==d.from)lastAdded=o.id}}
  render();
 },290);
}
document.addEventListener('pointerup',()=>finish(false));
document.addEventListener('pointercancel',()=>finish(true));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&drag&&drag.started)finish(true)});
document.addEventListener('dragstart',e=>e.preventDefault());

function apply(){
 const h=location.hash;
 S={od:OD0.slice(),inbox:IN0.slice(),pend:[],today:[],week:[]};
 if(h.includes('clear'))S.od=[];
 nowIdx=h.includes('wed')?2:0;
 if(h.includes('claim2'))S.today=S.od.splice(2,2);
 render();
 if(h.includes('focus')){cols.classList.add('nt');setFocus(true);setTimeout(()=>cols.classList.remove('nt'),60)}
}
addEventListener('hashchange',apply);apply();
})();
