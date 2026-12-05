document.addEventListener('DOMContentLoaded',()=>{
 'use strict';
 const session=CSAuth.getSession(); if(!session){location.replace('login.html');return;}
 const reg=CSAuth.normalizeRegNo(session.regNo);
 const isAdmin=reg==='ADMIN' && String(session.role||'').toLowerCase()==='admin';
 const status=document.getElementById('load-status'), adminTools=document.getElementById('admin-tools'), editor=document.getElementById('student-editor'), selector=document.getElementById('card-student-select');
 let db=null, root=null, selected=reg, records={};
 const $=id=>document.getElementById(id);
 const safe=(v,max=120)=>CSAuth.cleanText(v||'',max);
 function set(id,v){$(id).textContent=v==null||v===''?'Not added':String(v);}
 function showProfile(data,id){
  data=data||{}; const name=safe(data.name||session.name||'Student',100);
  set('card-name',name);set('card-reg',id);set('card-age',data.age);set('card-semester',data.semester);
  set('card-programme',data.programme||'B.Sc. Computer Science');set('card-role',data.role||'Student');set('card-sgpa',Number.isFinite(Number(data.sgpa))&&data.sgpa!==undefined?Number(data.sgpa).toFixed(3):'Not added');set('card-attendance',data.attendance!==undefined?String(data.attendance)+'%':'Not added');set('card-extra',data.additionalDetails||'Not added');
  const img=$('card-photo'),fallback=$('card-photo-fallback'),url=String(data.photoURL||data.photoUrl||'').trim();
  if(url && /^https:\/\//i.test(url)){img.src=url;img.hidden=false;fallback.hidden=true;img.onerror=()=>{img.hidden=true;fallback.hidden=false;};}
  else {img.removeAttribute('src');img.hidden=true;fallback.hidden=false;fallback.textContent=name.split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase();}
  if(isAdmin) fillEditor(data);
 }
 function fillEditor(d){$('edit-name').value=d.name||'';$('edit-age').value=d.age??'';$('edit-semester').value=d.semester??'';$('edit-photo').value=d.photoURL||d.photoUrl||'';$('edit-programme').value=d.programme||'B.Sc. Computer Science';$('edit-extra').value=d.additionalDetails||'';}
 function renderAdminOptions(){
  selector.replaceChildren();
  Object.keys(records).filter(k=>k!=='ADMIN').sort().forEach(k=>{const o=document.createElement('option');o.value=k;o.textContent=(records[k]?.name||k)+' · '+k;selector.append(o);});
  selector.value=selected;
 }
 function loadSelected(){
  const ref=root.child(selected);
  ref.once('value').then(s=>{const data=s.val();if(!data){status.textContent='No student profile exists for this registration number yet.';showProfile({name:selected},selected);return;}showProfile(data,selected);status.textContent='';});
 }
 try{db=CSAuth.initFirebase();root=db.ref('globalStudentDB');}catch(e){status.textContent='Could not connect to the student database. Please try again later.';return;}
 if(isAdmin){
  adminTools.hidden=false;editor.hidden=false;
  root.once('value').then(s=>{records=s.val()||{};renderAdminOptions();if(!records[selected])selected=selector.value||'ADMIN';loadSelected();});
  selector.addEventListener('change',()=>{selected=selector.value;loadSelected();});
  $('save-card').addEventListener('click',()=>{
   const age=$('edit-age').value, semester=$('edit-semester').value, photo=$('edit-photo').value.trim();
   if(age && (+age<1||+age>100)){ $('card-status').textContent='Enter a valid age.';return;}
   if(semester && (+semester<1||+semester>12)){ $('card-status').textContent='Enter a valid semester.';return;}
   if(photo && !/^https:\/\//i.test(photo)){ $('card-status').textContent='Use a secure HTTPS photo URL.';return;}
   const patch={name:safe($('edit-name').value,100),age:age?Number(age):null,semester:semester?Number(semester):null,photoURL:photo||null,programme:safe($('edit-programme').value,100),additionalDetails:safe($('edit-extra').value,250)};
   $('card-status').textContent='Saving…';
   root.child(selected).update(patch).then(()=>{$('card-status').textContent='Student card updated.';records[selected]={...(records[selected]||{}),...patch};showProfile(records[selected],selected);}).catch(()=>{$('card-status').textContent='Save failed. Check Firebase database permissions.';});
  });
 } else {
  if(selected==='ADMIN'){status.textContent='Admin account profile is not a student card.';return;}
  root.child(reg).once('value').then(s=>{const data=s.val();if(!data){status.textContent='Your student profile is not available yet. Ask an administrator to create it.';showProfile({name:session.name},reg);return;}showProfile(data,reg);status.textContent='Only you and authorised administrators should access this profile.';}).catch(()=>{status.textContent='Unable to load your card. Check your connection and database access rules.';});
 }
});