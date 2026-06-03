firebase.initializeApp({
  apiKey:"AIzaSyAOh3-qZyrDbnSN35KWyFCOYDYs5eDcgYs",
  authDomain:"triplog-a2a96.firebaseapp.com",
  databaseURL:"https://triplog-a2a96-default-rtdb.firebaseio.com",
  projectId:"triplog-a2a96",
  storageBucket:"triplog-a2a96.firebasestorage.app",
  messagingSenderId:"1019781534535",
  appId:"1:1019781534535:web:36855d62044d5a72507262"
});
const auth = firebase.auth();
const db = firebase.database();

// compat helpers to match old API style
const ref = (db, path) => db.ref(path);
const set = (r, v) => r.set(v);
const get = r => r.get();
const push = (r, v) => r.push(v);
const update = (r, v) => r.update(v);
const remove = r => r.remove();
const onValue = (r, cb) => { r.on('value', cb); return () => r.off('value', cb); };

// ── State ─────────────────────────────────────────
let me = null; // current firebase user
let myProfile = {};
let userTrips = [];
let myFriends = {}; // uid → profile
let pendingPhotos = [];
let selectedEmoji = '🌏';
let editPhotoBase64 = null;
let activeChat = null; // { uid, username, photoBase64 }
let chatUnsubscribe = null;
let friendsUnsubscribe = null;
let requestsUnsubscribe = null;
let tripsUnsubscribe = null;
let inboxUnsubscribes = [];

// ── Safety timeout ─────────────────────────────────
setTimeout(() => {
  const ls = document.getElementById('loading-screen');
  if (ls.style.display !== 'none') {
    ls.style.display = 'none';
    document.getElementById('auth-screen').style.display = 'flex';
  }
}, 10000);

// ── Auth state ─────────────────────────────────────
auth.onAuthStateChanged(async user => {
  document.getElementById('loading-screen').style.display = 'none';
  if (user) {
    me = user;
    const snap = await db.ref(`users/${me.uid}/profile`).get();
    myProfile = snap.exists() ? snap.val() : {};
    if (!myProfile.username && me.displayName) {
      myProfile.username = me.displayName;
      await db.ref(`users/${me.uid}/profile`).set({ username: me.displayName, createdAt: Date.now() });
      await db.ref(`usernames/${me.displayName.toLowerCase()}`).set(me.uid);
    }
    launchApp();
  } else {
    me = null;
    document.getElementById('auth-screen').style.display = 'flex';
    document.getElementById('app').style.display = 'none';
  }
});

// ── Auth helpers ───────────────────────────────────
window.switchTab = tab => {
  document.getElementById('tab-signup').classList.toggle('active', tab==='signup');
  document.getElementById('tab-login').classList.toggle('active', tab==='login');
  document.getElementById('signup-form').style.display = tab==='signup'?'':'none';
  document.getElementById('login-form').style.display = tab==='login'?'':'none';
  showAuthError('');
};
function showAuthError(msg){const el=document.getElementById('auth-error');el.textContent=msg;el.style.display=msg?'block':'none'}
function setAuthLoading(id,v){const b=document.getElementById(id);b.disabled=v;b.textContent=v?'Please wait…':(id==='signup-btn'?'Create Account':'Log In')}

window.signup = async () => {
  const name=document.getElementById('signup-name').value.trim();
  const pass=document.getElementById('signup-pass').value;
  const pass2=document.getElementById('signup-pass2').value;
  if(!name) return showAuthError('Please enter a username.');
  if(name.length<3) return showAuthError('Username must be at least 3 characters.');
  if(!/^[a-zA-Z0-9._-]+$/.test(name)) return showAuthError('Only letters, numbers, dots, underscores, hyphens.');
  if(pass.length<6) return showAuthError('Password must be at least 6 characters.');
  if(pass!==pass2) return showAuthError('Passwords do not match.');
  setAuthLoading('signup-btn',true);
  try {
    const email=`${name.toLowerCase()}@triplog.app`;
    const cred=await auth.createUserWithEmailAndPassword(email,pass);
    await cred.user.updateProfile({displayName:name});
    await db.ref(`users/${cred.user.uid}/profile`).set({username:name,createdAt:Date.now()});
    await db.ref(`usernames/${name.toLowerCase()}`).set(cred.user.uid);
  } catch(e){showAuthError(friendlyError(e.code));setAuthLoading('signup-btn',false)}
};

window.login = async () => {
  const name=document.getElementById('login-name').value.trim();
  const pass=document.getElementById('login-pass').value;
  if(!name) return showAuthError('Please enter your username.');
  setAuthLoading('login-btn',true);
  try {
    await auth.signInWithEmailAndPassword(`${name.toLowerCase()}@triplog.app`,pass);
  } catch(e){showAuthError(friendlyError(e.code));setAuthLoading('login-btn',false)}
};

window.logout = async () => {
  [tripsUnsubscribe,friendsUnsubscribe,requestsUnsubscribe,chatUnsubscribe].forEach(u=>u&&u());
  await auth.signOut();
  document.getElementById('avatar-dropdown').classList.remove('open');
};

function friendlyError(code){
  const m={'auth/email-already-in-use':'That username is already taken.','auth/invalid-credential':'Wrong username or password.','auth/user-not-found':'No account found.','auth/wrong-password':'Wrong password.','auth/too-many-requests':'Too many attempts. Try again later.','auth/network-request-failed':'Network error.'};
  return m[code]||'Something went wrong. Please try again.';
}

// ── Launch ─────────────────────────────────────────
function launchApp(){
  document.getElementById('auth-screen').style.display='none';
  document.getElementById('app').style.display='block';
  updateNavAvatar();
  document.getElementById('welcome-title').textContent=`Welcome back, ${myProfile.username||me.displayName} ✈️`;
  document.getElementById('avatar-name-item').textContent=`👤 ${myProfile.username||me.displayName}`;
  subscribeTrips();
  subscribeFriends();
  subscribeRequests();
  showPage('home');
}

function updateNavAvatar(){
  const el=document.getElementById('nav-avatar');
  if(myProfile.photoBase64){el.innerHTML=`<img src="${myProfile.photoBase64}"/>`}
  else{el.textContent=(myProfile.username||me.displayName||'?')[0].toUpperCase()}
}

// ── Pages ──────────────────────────────────────────
window.showPage = name => {
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.nav-link').forEach(l=>l.classList.remove('active'));
  document.getElementById('page-'+name).classList.add('active');
  const navMap={home:'nav-home',leaderboard:'nav-lb',messages:'nav-messages',profile:'nav-home'};
  const navEl=document.getElementById(navMap[name]);
  if(navEl) navEl.classList.add('active');
  document.getElementById('avatar-dropdown').classList.remove('open');
  if(name==='leaderboard') loadLeaderboard();
  if(name==='profile') renderProfile();
  if(name==='messages') renderInbox();
};

window.toggleAvatarMenu=()=>document.getElementById('avatar-dropdown').classList.toggle('open');
document.addEventListener('click',e=>{if(!e.target.closest('.nav-right'))document.getElementById('avatar-dropdown').classList.remove('open')});

// ── Trips ──────────────────────────────────────────
function subscribeTrips(){
  if(!me) return;
  if(tripsUnsubscribe) tripsUnsubscribe();
  tripsUnsubscribe=onValue(ref(db,`users/${me.uid}/trips`),snap=>{
    userTrips=[];
    if(snap.exists()) snap.forEach(c=>userTrips.push({id:c.key,...c.val()}));
    userTrips.sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
    renderHome();
  });
}

function renderHome(){
  const pts=calcPoints(userTrips);
  document.getElementById('stat-places').textContent=userTrips.length;
  document.getElementById('stat-food').textContent=userTrips.filter(t=>t.type==='Food').length;
  document.getElementById('stat-stays').textContent=userTrips.filter(t=>t.type==='Beach').length;
  document.getElementById('stat-flights').textContent=userTrips.filter(t=>t.type==='Adventure').length;
  document.getElementById('stat-transport').textContent=userTrips.filter(t=>t.type==='Road Trip').length;
  document.getElementById('total-trips').textContent=userTrips.length;
  document.getElementById('total-exp').textContent=userTrips.filter(t=>t.notes&&t.notes.length>10).length;
  document.getElementById('points-val').textContent=pts;
  const {rankName,icon,nextRank,ptsToNext,progress}=getRank(pts);
  document.getElementById('rank-badge').textContent=`${icon} ${rankName}`;
  document.getElementById('pts-to-next').textContent=nextRank?`↗ ${ptsToNext-pts} pts to ${nextRank}`:'🎉 Max rank!';
  document.getElementById('progress-fill').style.width=progress+'%';
  document.getElementById('points-sprout').textContent=icon;
  const grid=document.getElementById('trips-grid'),empty=document.getElementById('trips-empty');
  if(!userTrips.length){empty.style.display='';grid.style.display='none';return}
  empty.style.display='none';grid.style.display='';
  const colors=['#fef3e2','#e0f7f0','#e0e8ff','#f5e0ff','#e0ffe8','#fff0e0'];
  grid.innerHTML=userTrips.map((t,i)=>{
    const photos=t.photos||[];
    const banner=photos.length?`<img src="${photos[0]}" style="width:100%;height:100%;object-fit:cover"/>`:(t.emoji||'🌏');
    const bs=photos.length?'':`background:${colors[i%colors.length]};font-size:40px;`;
    return `<div class="trip-card">
      <div class="trip-card-banner" style="${bs}">${banner}</div>
      <div class="trip-card-body">
        <div class="trip-card-title">${t.name}</div>
        <div class="trip-card-meta">📍 ${t.destination}${t.date?' · '+t.date:''}</div>
        <span class="trip-tag">${t.type}</span>${photos.length>1?`<span class="trip-tag">📷 ${photos.length}</span>`:''}
      </div>
      <div class="trip-card-footer">
        <span class="trip-exp">${t.notes&&t.notes.length>10?'1 experience':'0 experiences'}</span>
        <span class="trip-pts">⭐ ${tripPoints(t)} pts</span>
      </div>
      <div class="trip-card-actions">
        <button class="trip-action-btn edit" onclick="openEditTripModal('${t.id}')">✏️ Edit</button>
        <button class="trip-action-btn delete" onclick="deleteTrip('${t.id}')">🗑️ Delete</button>
      </div>
    </div>`;
  }).join('');
}

function tripPoints(t){
  let p=10;
  if(t.notes&&t.notes.length>10) p+=10;
  if(t.notes&&t.notes.length>300) p+=35;
  const n=(t.photos||[]).length;
  if(n===1)p+=10;else if(n===2)p+=18;else if(n>=3)p+=25;
  return p;
}
function calcPoints(trips){return trips.reduce((s,t)=>s+tripPoints(t),0)}
function getRank(pts){
  const ranks=[
    {rankName:'Explorer',icon:'🧭',min:0,next:'Adventurer',nextPts:50,cssClass:'rank-explorer'},
    {rankName:'Adventurer',icon:'🌿',min:50,next:'Globetrotter',nextPts:200,cssClass:'rank-adventurer'},
    {rankName:'Globetrotter',icon:'🌍',min:200,next:'World Traveler',nextPts:500,cssClass:'rank-globetrotter'},
    {rankName:'World Traveler',icon:'🏆',min:500,next:null,nextPts:500,cssClass:'rank-world'},
  ];
  let r=ranks[0];
  for(const x of ranks){if(pts>=x.min)r=x}
  const progress=r.next?Math.min(100,((pts-r.min)/(r.nextPts-r.min))*100):100;
  return{...r,ptsToNext:r.nextPts,progress};
}

// ── New / Edit Trip Modal ──────────────────────────
let editingTripId = null; // null = new trip, string = editing existing

window.openNewTripModal=()=>{
  editingTripId = null;
  ['trip-name','trip-dest','trip-notes'].forEach(id=>document.getElementById(id).value='');
  document.getElementById('trip-date').value=new Date().toISOString().split('T')[0];
  document.getElementById('trip-type').value='Adventure';
  selectedEmoji='🌏';pendingPhotos=[];renderPhotoPreviews();
  document.getElementById('photo-drop-area').style.display='';
  document.querySelectorAll('.emoji-opt').forEach(e=>e.classList.toggle('selected',e.dataset.emoji==='🌏'));
  document.getElementById('modal-title').textContent='＋ New Trip';
  const btn=document.getElementById('save-trip-btn');btn.disabled=false;btn.textContent='Save Trip';
  document.getElementById('modal-overlay').classList.add('open');
};

window.openEditTripModal=id=>{
  const trip=userTrips.find(t=>t.id===id);
  if(!trip) return;
  editingTripId=id;
  document.getElementById('trip-name').value=trip.name||'';
  document.getElementById('trip-dest').value=trip.destination||'';
  document.getElementById('trip-date').value=trip.date||'';
  document.getElementById('trip-type').value=trip.type||'Adventure';
  document.getElementById('trip-notes').value=trip.notes||'';
  selectedEmoji=trip.emoji||'🌏';
  pendingPhotos=trip.photos?[...trip.photos]:[];
  renderPhotoPreviews();
  document.querySelectorAll('.emoji-opt').forEach(e=>e.classList.toggle('selected',e.dataset.emoji===selectedEmoji));
  document.getElementById('modal-title').textContent='✏️ Edit Trip';
  const btn=document.getElementById('save-trip-btn');btn.disabled=false;btn.textContent='Save Changes';
  document.getElementById('modal-overlay').classList.add('open');
};

window.deleteTrip=async id=>{
  if(!confirm('Delete this trip? This cannot be undone.')) return;
  await db.ref(`users/${me.uid}/trips/${id}`).remove();
};

window.closeModal=()=>document.getElementById('modal-overlay').classList.remove('open');
window.closeModalOutside=e=>{if(e.target===document.getElementById('modal-overlay'))closeModal()};
window.selectEmoji=el=>{document.querySelectorAll('.emoji-opt').forEach(e=>e.classList.remove('selected'));el.classList.add('selected');selectedEmoji=el.dataset.emoji};

window.saveTrip=async()=>{
  const name=document.getElementById('trip-name').value.trim();
  const dest=document.getElementById('trip-dest').value.trim();
  if(!name) return alert('Please enter a trip name.');
  if(!dest) return alert('Please enter a destination.');
  const btn=document.getElementById('save-trip-btn');btn.disabled=true;btn.textContent='Saving…';
  const data={
    name, destination:dest,
    date:document.getElementById('trip-date').value,
    type:document.getElementById('trip-type').value,
    notes:document.getElementById('trip-notes').value.trim(),
    emoji:selectedEmoji,
    photos:pendingPhotos.length?pendingPhotos:null,
  };
  try {
    if(editingTripId){
      // Preserve original createdAt
      const orig=userTrips.find(t=>t.id===editingTripId);
      data.createdAt=orig?.createdAt||Date.now();
      await db.ref(`users/${me.uid}/trips/${editingTripId}`).update(data);
    } else {
      data.createdAt=Date.now();
      await db.ref(`users/${me.uid}/trips`).push(data);
    }
    closeModal();
  } catch(e){alert('Error: '+e.message)}
  btn.disabled=false;btn.textContent=editingTripId?'Save Changes':'Save Trip';
};

// Photos
window.handlePhotoFiles=files=>{
  const rem=3-pendingPhotos.length;
  Array.from(files).slice(0,rem).forEach(compressAndAdd);
  document.getElementById('photo-file-input').value='';
};
function compressAndAdd(file){
  const r=new FileReader();
  r.onload=e=>{const img=new Image();img.onload=()=>{
    const MAX=800;let w=img.width,h=img.height;
    if(w>h&&w>MAX){h=Math.round(h*MAX/w);w=MAX}else if(h>MAX){w=Math.round(w*MAX/h);h=MAX}
    const c=document.createElement('canvas');c.width=w;c.height=h;
    c.getContext('2d').drawImage(img,0,0,w,h);
    pendingPhotos.push(c.toDataURL('image/jpeg',.7));renderPhotoPreviews();
  };img.src=e.target.result};r.readAsDataURL(file);
}
function renderPhotoPreviews(){
  document.getElementById('photo-previews').innerHTML=pendingPhotos.map((s,i)=>`<div class="photo-preview-item"><img src="${s}"/><button class="photo-remove-btn" onclick="removePhoto(${i})">✕</button></div>`).join('');
  document.getElementById('photo-drop-area').style.display=pendingPhotos.length>=3?'none':'';
}
window.removePhoto=i=>{pendingPhotos.splice(i,1);renderPhotoPreviews()};
window.photoDragOver=e=>{e.preventDefault();document.getElementById('photo-drop-area').classList.add('drag-over')};
window.photoDragLeave=()=>document.getElementById('photo-drop-area').classList.remove('drag-over');
window.photoDrop=e=>{e.preventDefault();document.getElementById('photo-drop-area').classList.remove('drag-over');handlePhotoFiles(e.dataTransfer.files)};

// ── Leaderboard ────────────────────────────────────
async function loadLeaderboard(){
  document.getElementById('lb-rows').innerHTML='<div style="padding:32px;text-align:center;color:#aaa">Loading…</div>';
  try{
    const snap=await get(ref(db,'users'));
    if(!snap.exists()){document.getElementById('lb-rows').innerHTML='<div style="padding:32px;text-align:center;color:#aaa">No travelers yet.</div>';return}
    const entries=[];
    for(const[uid,data] of Object.entries(snap.val())){
      const p=data.profile||{};
      const username=p.username||(uid===me?.uid?me.displayName:null)||'Unknown';
      const trips=data.trips?Object.values(data.trips):[];
      entries.push({uid,username,trips:trips.length,exp:trips.filter(t=>t.notes&&t.notes.length>10).length,pts:calcPoints(trips)});
    }
    entries.sort((a,b)=>b.pts-a.pts);
    const icons=['👑','🥈','🥉'];
    document.getElementById('lb-rows').innerHTML=entries.length?entries.map((e,i)=>{
      const{rankName,icon,cssClass}=getRank(e.pts);
      const isYou=me&&e.uid===me.uid;
      return`<div class="lb-row">
        <div class="lb-rank-icon">${icons[i]||i+1+'.'}</div>
        <div class="lb-info">
          <div class="lb-name-row"><span class="lb-username">${e.username}</span>${isYou?'<span class="you-badge">YOU</span>':''}<span class="lb-rank-badge ${cssClass}">${icon} ${rankName}</span></div>
          <div class="lb-meta">${e.trips} trips · ${e.exp} experiences</div>
        </div>
        <div class="lb-points"><div class="lb-pts-val"><span style="color:#f97316">⭐</span> ${e.pts}</div><div class="lb-pts-label">points</div></div>
      </div>`;
    }).join(''):'<div style="padding:32px;text-align:center;color:#aaa">No travelers yet.</div>';
  }catch(e){document.getElementById('lb-rows').innerHTML='<div style="padding:32px;text-align:center;color:#e53e3e">Error loading.</div>'}
}

// ── Profile ────────────────────────────────────────
function renderProfile(){
  const p=myProfile;
  const username=p.username||me.displayName||'';
  document.getElementById('profile-display-name').textContent=p.displayName||username;
  document.getElementById('profile-display-bio').textContent=p.bio||'No bio yet.';
  const{rankName,icon}=getRank(calcPoints(userTrips));
  document.getElementById('profile-display-rank').textContent=`${icon} ${rankName}`;
  const av=document.getElementById('profile-avatar-display');
  if(p.photoBase64){av.innerHTML=`<img src="${p.photoBase64}"/>`}
  else{av.textContent=username[0]?.toUpperCase()||'?';av.innerHTML=username[0]?.toUpperCase()||'?'}
  const fields=[];
  if(p.location) fields.push(['📍 Location',p.location]);
  if(p.phone) fields.push(['📞 Phone',p.phone]);
  if(p.email) fields.push(['✉️ Email',p.email]);
  if(p.social) fields.push(['🔗 Social',p.social]);
  document.getElementById('profile-fields-display').innerHTML=fields.length
    ?fields.map(([l,v])=>`<div class="profile-field"><div class="profile-field-label">${l}</div><div class="profile-field-value">${v}</div></div>`).join('')
    :'<div style="color:#aaa;font-size:14px;grid-column:1/-1">No contact info added yet.</div>';
}

// ── Edit Profile Modal ─────────────────────────────
window.openEditProfileModal=()=>{
  const p=myProfile;
  document.getElementById('edit-displayname').value=p.displayName||p.username||'';
  document.getElementById('edit-bio').value=p.bio||'';
  document.getElementById('edit-location').value=p.location||'';
  document.getElementById('edit-phone').value=p.phone||'';
  document.getElementById('edit-email').value=p.email||'';
  document.getElementById('edit-social').value=p.social||'';
  const prev=document.getElementById('edit-photo-preview');
  editPhotoBase64=p.photoBase64||null;
  if(p.photoBase64){prev.innerHTML=`<img src="${p.photoBase64}" style="width:100%;height:100%;object-fit:cover;border-radius:50%"/>`}
  else{prev.textContent='📷'}
  document.getElementById('edit-profile-modal').classList.add('open');
};
window.closeEditProfileModal=()=>document.getElementById('edit-profile-modal').classList.remove('open');
window.closeEditProfileOutside=e=>{if(e.target===document.getElementById('edit-profile-modal'))closeEditProfileModal()};

window.previewEditPhoto=file=>{
  const r=new FileReader();r.onload=e=>{
    const img=new Image();img.onload=()=>{
      const MAX=300;let w=img.width,h=img.height;
      if(w>h&&w>MAX){h=Math.round(h*MAX/w);w=MAX}else if(h>MAX){w=Math.round(w*MAX/h);h=MAX}
      const c=document.createElement('canvas');c.width=w;c.height=h;
      c.getContext('2d').drawImage(img,0,0,w,h);
      editPhotoBase64=c.toDataURL('image/jpeg',.8);
      document.getElementById('edit-photo-preview').innerHTML=`<img src="${editPhotoBase64}" style="width:100%;height:100%;object-fit:cover;border-radius:50%"/>`;
    };img.src=e.target.result;
  };r.readAsDataURL(file);
};

window.uploadProfilePhoto=file=>{
  const r=new FileReader();r.onload=e=>{
    const img=new Image();img.onload=async()=>{
      const MAX=300;let w=img.width,h=img.height;
      if(w>h&&w>MAX){h=Math.round(h*MAX/w);w=MAX}else if(h>MAX){w=Math.round(w*MAX/h);h=MAX}
      const c=document.createElement('canvas');c.width=w;c.height=h;
      c.getContext('2d').drawImage(img,0,0,w,h);
      const b64=c.toDataURL('image/jpeg',.8);
      myProfile.photoBase64=b64;
      await update(ref(db,`users/${me.uid}/profile`),{photoBase64:b64});
      updateNavAvatar();renderProfile();
    };img.src=e.target.result;
  };r.readAsDataURL(file);
};

window.saveProfile=async()=>{
  const btn=document.getElementById('save-profile-btn');btn.disabled=true;btn.textContent='Saving…';
  const updates={
    displayName:document.getElementById('edit-displayname').value.trim(),
    bio:document.getElementById('edit-bio').value.trim(),
    location:document.getElementById('edit-location').value.trim(),
    phone:document.getElementById('edit-phone').value.trim(),
    email:document.getElementById('edit-email').value.trim(),
    social:document.getElementById('edit-social').value.trim(),
  };
  if(editPhotoBase64) updates.photoBase64=editPhotoBase64;
  await update(ref(db,`users/${me.uid}/profile`),updates);
  Object.assign(myProfile,updates);
  updateNavAvatar();renderProfile();closeEditProfileModal();
  btn.disabled=false;btn.textContent='Save Profile';
};

// ── Friends ────────────────────────────────────────
function subscribeFriends(){
  if(!me) return;
  if(friendsUnsubscribe) friendsUnsubscribe();
  friendsUnsubscribe=onValue(ref(db,`friends/${me.uid}`),async snap=>{
    myFriends={};
    if(snap.exists()){
      const uids=Object.keys(snap.val());
      await Promise.all(uids.map(async uid=>{
        const ps=await get(ref(db,`users/${uid}/profile`));
        if(ps.exists()) myFriends[uid]=ps.val();
      }));
    }
    renderFriendsList();
    renderInbox();
  });
}

function subscribeRequests(){
  if(!me) return;
  if(requestsUnsubscribe) requestsUnsubscribe();
  requestsUnsubscribe=onValue(ref(db,`friendRequests/${me.uid}`),snap=>{
    const section=document.getElementById('friend-requests-section');
    const list=document.getElementById('friend-requests-list');
    if(!snap.exists()||!Object.keys(snap.val()).length){section.style.display='none';return}
    section.style.display='';
    list.innerHTML=Object.entries(snap.val()).map(([fromUid,d])=>`
      <div class="request-card">
        <div class="friend-avatar">${(d.fromUsername||'?')[0].toUpperCase()}</div>
        <div><div style="font-weight:600;font-size:14px">${d.fromUsername}</div><div style="font-size:12px;color:#888">Wants to be friends</div></div>
        <div class="request-actions">
          <button class="btn-sm btn-sm-green" onclick="acceptRequest('${fromUid}','${d.fromUsername}')">✓ Accept</button>
          <button class="btn-sm btn-sm-red" onclick="declineRequest('${fromUid}')">✕</button>
        </div>
      </div>`).join('');
  });
}

function renderFriendsList(){
  const el=document.getElementById('friends-list');
  const count=Object.keys(myFriends).length;
  document.getElementById('friend-count').textContent=count?`(${count})`:'';
  if(!count){el.innerHTML='<div style="color:#aaa;font-size:14px">No friends yet. Find some travelers!</div>';return}
  el.innerHTML=`<div class="friends-grid">${Object.entries(myFriends).map(([uid,p])=>`
    <div class="friend-card" onclick="openChatWith('${uid}','${p.username}','${p.photoBase64||''}')">
      <div class="friend-avatar">${p.photoBase64?`<img src="${p.photoBase64}"/>`:(p.username||'?')[0].toUpperCase()}</div>
      <div class="friend-info"><div class="friend-name">${p.username}</div><div class="friend-trips">💬 Message</div></div>
    </div>`).join('')}
  </div>`;
}

window.openFindFriendsModal=()=>{
  document.getElementById('friend-search-input').value='';
  document.getElementById('friend-search-results').innerHTML='';
  document.getElementById('find-friends-modal').classList.add('open');
};
window.closeFindFriendsModal=()=>document.getElementById('find-friends-modal').classList.remove('open');
window.closeFindFriendsOutside=e=>{if(e.target===document.getElementById('find-friends-modal'))closeFindFriendsModal()};

let searchTimeout=null;
window.searchUsers=val=>{
  clearTimeout(searchTimeout);
  const res=document.getElementById('friend-search-results');
  if(!val.trim()){res.innerHTML='';return}
  res.innerHTML='<div style="color:#aaa;font-size:13px;padding:8px">Searching…</div>';
  searchTimeout=setTimeout(async()=>{
    try{
      const snap=await get(ref(db,'users'));
      if(!snap.exists()){res.innerHTML='<div style="color:#aaa;font-size:13px;padding:8px">No other users found.</div>';return}
      const results=[];
      snap.forEach(child=>{
        if(child.key===me.uid) return;
        const p=child.val().profile||{};
        const username=p.username||'';
        if(username && username.toLowerCase().includes(val.toLowerCase()))
          results.push({uid:child.key,username,photoBase64:p.photoBase64||null});
      });
      if(!results.length){
        res.innerHTML='<div style="color:#aaa;font-size:13px;padding:8px">No users found matching "<b>'+val+'</b>". Make sure they have signed up.</div>';
        return;
      }
      res.innerHTML=results.slice(0,8).map(u=>{
        const isFriend=!!myFriends[u.uid];
        return`<div class="search-result">
          <div class="friend-avatar" style="width:40px;height:40px;font-size:14px;flex-shrink:0">${u.photoBase64?`<img src="${u.photoBase64}"/>`:u.username[0].toUpperCase()}</div>
          <div style="flex:1"><div style="font-weight:600;font-size:14px">${u.username}</div></div>
          ${isFriend
            ?`<button class="btn-sm btn-sm-green" onclick="openChatWith('${u.uid}','${u.username}','');closeFindFriendsModal()">💬 Chat</button>`
            :`<button class="btn-sm btn-sm-orange" id="req-btn-${u.uid}" onclick="sendFriendRequest('${u.uid}','${u.username}')">+ Add</button>`}
        </div>`;
      }).join('');
    }catch(e){
      console.error('Search error:',e);
      res.innerHTML='<div style="color:#e53e3e;font-size:13px;padding:8px">Permission error — make sure Firebase rules allow authenticated reads.</div>';
    }
  },350);
};

window.sendFriendRequest=async(toUid,toUsername)=>{
  const btn=document.getElementById(`req-btn-${toUid}`);
  if(btn){btn.disabled=true;btn.textContent='Sent!'}
  await set(ref(db,`friendRequests/${toUid}/${me.uid}`),{
    fromUid:me.uid,fromUsername:myProfile.username||me.displayName,sentAt:Date.now()
  });
};

window.acceptRequest=async(fromUid,fromUsername)=>{
  await Promise.all([
    set(ref(db,`friends/${me.uid}/${fromUid}`),true),
    set(ref(db,`friends/${fromUid}/${me.uid}`),true),
    remove(ref(db,`friendRequests/${me.uid}/${fromUid}`)),
  ]);
};

window.declineRequest=async fromUid=>{
  await remove(ref(db,`friendRequests/${me.uid}/${fromUid}`));
};

// ── Messages ───────────────────────────────────────
function chatId(uid1,uid2){return[uid1,uid2].sort().join('_')}

function renderInbox(){
  const el=document.getElementById('inbox-list');
  const friends=Object.entries(myFriends);
  if(!friends.length){el.innerHTML='<div class="no-friends-ms