(() => {
  const $ = id => document.getElementById(id);
  const PROJECT = window.LOVERSWORLDS_SUPABASE || {};
  const URL = (PROJECT.url || "").replace(/\/$/, "");
  const KEY = PROJECT.anonKey || "";
  const REDIRECT = location.origin + location.pathname;
  const MAX_FILES = 12, MAX_BYTES = 8 * 1024 * 1024;
  const studio = $("photoStudio"), grid = $("psGrid"), status = $("psStatus");
  const mode = $("psMode");
  let dbPromise, client = null, session = null, currentGallery = null, galleries = [], galleryChannel = null, activeRealtimeGallery = null, joiningInvite = false;
  const say = message => { status.textContent = message; };
  function notifyPartner(title, body) {
    const live = $("psLiveStatus"); if (live) live.textContent = body;
    if ("Notification" in window && Notification.permission === "granted") { try { new Notification(title, { body, tag: "loversworlds-live-" + (currentGallery?.id || "general") }); } catch {} }
  }
  async function disconnectGalleryRealtime() { if (galleryChannel && client) await client.removeChannel(galleryChannel); galleryChannel=null; activeRealtimeGallery=null; }
  async function connectGalleryRealtime() {
    if (!client || !session || !currentGallery || mode.value !== "shared") { await disconnectGalleryRealtime(); return; }
    if (galleryChannel && activeRealtimeGallery === currentGallery.id) return;
    await disconnectGalleryRealtime(); const galleryId=currentGallery.id; activeRealtimeGallery=galleryId;
    galleryChannel=client.channel("gallery-live-"+galleryId).on("postgres_changes",{event:"*",schema:"public",table:"gallery_photos",filter:"gallery_id=eq."+galleryId},async payload=>{
      const row=payload.new||payload.old||{};
      if(row.uploaded_by!==session?.user?.id){const action=payload.eventType==="INSERT"?"added a photograph":payload.eventType==="DELETE"?"removed a photograph":"updated a photograph";notifyPartner("A new Loversworlds update","Your partner "+action+".");}
      try{await loadPhotos();}catch(e){say("Live update received; refresh to reload photos: "+e.message);}
    }).on("presence",{event:"sync"},()=>{
      const state=galleryChannel?.presenceState?.()||{};
      const ids=new Set(Object.values(state).flat().map(p=>p.user_id).filter(id=>id&&id!==session?.user?.id));
      const el=$("psPresenceStatus");if(el)el.textContent=ids.size?(ids.size+" partner"+(ids.size===1?"":"s")+" online"):"Waiting for your partner";
    }).on("broadcast",{event:"story-typing"},message=>{
      if(message.payload?.user_id===session?.user?.id)return;
      const el=$("lsTypingStatus");if(!el)return;
      clearTimeout(window.__lwTypingTimer);
      if(message.payload?.typing===false){el.textContent="";return;}
      el.textContent="Your partner is writing…";
      window.__lwTypingTimer=setTimeout(()=>{el.textContent="";},3500);
    }).subscribe(async state=>{
      const live=$("psLiveStatus");
      if(live&&activeRealtimeGallery===galleryId)live.textContent=state==="SUBSCRIBED"?"● Live updates connected":state==="CHANNEL_ERROR"?"Live updates reconnecting…":"Connecting live updates…";
      if(state==="SUBSCRIBED"&&activeRealtimeGallery===galleryId){
        try{await galleryChannel.track({user_id:session.user.id,online_at:new Date().toISOString()});}catch(e){const el=$("psPresenceStatus");if(el)el.textContent="Live presence unavailable";}
      }
    });
  }
  async function joinPendingGuestInvite() {
    const token=sessionStorage.getItem("lw_pending_guest_invite");if(!token||!session||joiningInvite)return;joiningInvite=true;
    try{const {data,error}=await client.rpc("join_loversworlds_gallery",{p_token:token});if(error)throw error;currentGallery={id:data};sessionStorage.removeItem("lw_pending_guest_invite");history.replaceState({},"",location.pathname+location.hash);notifyPartner("Gallery joined","You joined the shared gallery. Live updates are ready.");}
    catch(e){sessionStorage.removeItem("lw_pending_guest_invite");history.replaceState({},"",location.pathname+location.hash);say("Could not join this guest gallery: "+e.message);}
    finally{joiningInvite=false;}
  }
  const db = () => dbPromise ||= new Promise((resolve, reject) => {
    const req = indexedDB.open("our-universe-photo-memories", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("photos", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  async function localAll() {
    const d = await db();
    return new Promise((resolve, reject) => {
      const q = d.transaction("photos").objectStore("photos").getAll();
      q.onsuccess = () => resolve(q.result.sort((a,b) => a.created-b.created));
      q.onerror = () => reject(q.error);
    });
  }
  async function localPut(value) {
    const d = await db();
    return new Promise((resolve,reject) => {
      const q=d.transaction("photos","readwrite").objectStore("photos").put(value);
      q.onsuccess=resolve; q.onerror=()=>reject(q.error);
    });
  }
  async function localDelete(id) {
    const d=await db();
    return new Promise((resolve,reject)=>{
      const q=d.transaction("photos","readwrite").objectStore("photos").delete(id);
      q.onsuccess=resolve; q.onerror=()=>reject(q.error);
    });
  }
  const authHeaders = (extra={}) => ({
    apikey: KEY, Authorization: "Bearer " + (session?.access_token || KEY), ...extra
  });
  const safeName = name => name.normalize("NFKD").replace(/[^a-zA-Z0-9._-]/g,"-").slice(-90) || "memory.jpg";
  function setAuthUI() {
    $("psLoginPanel").hidden = !!session;
    $("psAccountPanel").hidden = !session;
    $("psGalleryPanel").hidden = !session;
    const guest = !!session?.user?.is_anonymous;
    $("psUserEmail").textContent = session?.user?.email || (guest ? "Guest account" : "");
    $("psAccountLabel").firstChild.textContent = guest ? "Browsing as " : "Signed in as ";
    $("psGuestWarning").hidden = !guest;
    $("psBadge").textContent = guest ? "GUEST ACCOUNT" : session ? "SIGNED IN" : "SIGN IN REQUIRED";
  }
  async function api(path, options={}) {
    const response = await fetch(URL + path, {
      ...options, headers: authHeaders(options.headers || {})
    });
    const body = await response.text();
    if (!response.ok) {
      let message = body;
      try { const parsed=JSON.parse(body); message=parsed.msg || parsed.message || parsed.error_description || parsed.error || body; } catch {}
      throw new Error(String(message).slice(0,240));
    }
    if (!body) return null;
    try { return JSON.parse(body); } catch { return body; }
  }
  function render(items, shared=false) {
    grid.replaceChildren();
    if (!items.length) {
      const empty=document.createElement("div"); empty.className="ps-empty";
      const title=document.createElement("strong");
      title.textContent=shared ? "This gallery is waiting for its first memory." : "Your story deserves to be seen.";
      const note=document.createElement("span");
      note.textContent=shared ? "Choose one or more photos to add a moment." : "Add photographs here to create your first parallax memory gallery.";
      empty.append(title,note); grid.append(empty); return;
    }
    for (const item of items) {
      const card=document.createElement("article"); card.className="ps-card";
      const img=document.createElement("img"); img.src=shared ? item.signedUrl : item.url;
      img.alt=item.filename || "A beautiful memory"; img.loading="lazy";
      const caption=document.createElement("div"); caption.className="ps-card-caption";
      caption.textContent=(item.filename || "A beautiful moment").replace(/\.[^.]+$/,"");
      card.append(img,caption);
      if(!shared || item.uploaded_by===session?.user?.id || currentGallery?.owner_id===session?.user?.id){
      const del=document.createElement("button"); del.className="ps-delete"; del.type="button";
      del.textContent="×"; del.title="Delete this photo";
      del.onclick=async()=>{ if(!confirm("Delete this photograph?")) return; try {
        if(shared) {
          await api("/rest/v1/gallery_photos?id=eq."+encodeURIComponent(item.id),{method:"DELETE"});
          await api("/storage/v1/object/memories",{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({prefixes:[item.storage_path]})});
        } else await localDelete(item.id);
        await refresh();
      } catch(e) { say("Could not delete: "+e.message); }};
      card.append(del);
      }
      card.addEventListener("pointermove",e=>{
        if(matchMedia("(prefers-reduced-motion: reduce)").matches)return;
        const r=card.getBoundingClientRect(),x=(e.clientX-r.left)/r.width-.5,y=(e.clientY-r.top)/r.height-.5;
        card.style.transform="perspective(1000px) rotateY("+(x*9)+"deg) rotateX("+(-y*9)+"deg)";
        img.style.transform="scale(1.15) translate("+(-x*2.5)+"%,"+(-y*2.5)+"%)";
      });
      card.addEventListener("pointerleave",()=>{card.style.transform="";img.style.transform="scale(1.08)";});
      grid.append(card);
    }
  }
  async function signedUrl(path) {
    const result=await api("/storage/v1/object/sign/memories/"+path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({expiresIn:3600})});
    const signed=result.signedURL || result.signedUrl;
    return signed.startsWith("http") ? signed : URL + "/storage/v1" + signed;
  }
  async function loadGalleries() {
    galleries=await api("/rest/v1/galleries?select=id,name,visibility,owner_id,created_at&order=created_at.desc") || [];
    const select=$("psGallerySelect"), previous=currentGallery?.id || select.value;
    select.replaceChildren();
    for(const g of galleries){const opt=document.createElement("option");opt.value=g.id;opt.textContent=g.name+" · "+g.visibility;select.append(opt);}
    currentGallery=galleries.find(g=>g.id===previous) || galleries[0] || null;
    if(currentGallery) select.value=currentGallery.id;
    $("psGalleryTools").hidden=!currentGallery;
    $("psInvitePanel").hidden=!currentGallery || currentGallery.visibility!=="shared";
    $("psOwnerEmailInvite").hidden=!currentGallery || currentGallery.owner_id!==session?.user?.id;
    $("psGuestInvite").hidden=!currentGallery || currentGallery.owner_id!==session?.user?.id;
    $("psCreateGalleryHint").hidden=!!currentGallery;
    if(currentGallery) await loadPhotos();
    else {await disconnectGalleryRealtime();grid.replaceChildren();const e=document.createElement("div");e.className="ps-empty";e.textContent="Create your first gallery to begin.";grid.append(e);}
  }
  async function loadPhotos() {
    if(!currentGallery){render([],true);return;}
    const rows=await api("/rest/v1/gallery_photos?select=id,gallery_id,storage_path,filename,uploaded_by,created_at&gallery_id=eq."+currentGallery.id+"&order=created_at.desc&limit=100");
    const items=await Promise.all(rows.map(async row=>({...row,signedUrl:await signedUrl(row.storage_path)})));
    render(items,true);
    say(items.length+" photograph(s) · "+currentGallery.name+" · secure member access");
    await connectGalleryRealtime();
  }
  async function refresh() {
    try {
      if(mode.value==="private") {
        $("psPrivateHelp").hidden=false; $("psLoginPanel").hidden=true; $("psAccountPanel").hidden=true; $("psGalleryPanel").hidden=true;
        const privateItems=await localAll(); render(privateItems); $("psBadge").textContent="PRIVATE MODE";
        say(privateItems.length+" private photo(s) stored only in this browser.");
        return;
      }
      $("psPrivateHelp").hidden=true;
      if(!client){say("Shared galleries need a connection. Check the site configuration.");return;}
      setAuthUI();
      if(!session){render([]);say("Sign in to create, access or contribute to a gallery.");return;}
      await joinPendingGuestInvite();
      await client.rpc("accept_loversworlds_invites");
      await loadGalleries();
    } catch(e) { say(e.message || "Unable to load memories."); }
  }
  async function uploadShared(file,index,total) {
    const path=currentGallery.id+"/"+session.user.id+"/"+Date.now()+"-"+crypto.randomUUID()+"-"+safeName(file.name);
    await api("/storage/v1/object/memories/"+path,{method:"POST",headers:{"Content-Type":file.type,"x-upsert":"false"},body:file});
    await api("/rest/v1/gallery_photos",{method:"POST",headers:{"Content-Type":"application/json","Prefer":"return=minimal"},body:JSON.stringify({
      gallery_id:currentGallery.id,storage_path:path,filename:file.name,uploaded_by:session.user.id
    })});
    say("Adding memories… "+(index+1)+"/"+total);
  }
  $("photoOpenBtn").onclick=()=>{studio.classList.add("open");refresh();};
  $("psClose").onclick=()=>studio.classList.remove("open");
  mode.onchange=()=>{localStorage.setItem("ps_mode",mode.value);if(mode.value==="private")disconnectGalleryRealtime();refresh();};
  $("psFiles").onchange=async e=>{
    const files=[...e.target.files];e.target.value="";
    if(files.length<1){say("Choose at least one photograph.");return;}
    if(files.length>12){say("Please select no more than 12 photos per batch.");return;}
    const bad=files.find(f=>!/^image\/(jpeg|png|webp|gif)$/.test(f.type)||f.size>MAX_BYTES);
    if(bad){say("Unsupported or oversized file: "+bad.name+". Use JPG, PNG, WebP or GIF up to 8 MB each.");return;}
    try {
      if(mode.value==="shared" && (!session || !currentGallery)){say("Sign in and select a gallery before uploading.");return;}
      say("Preparing "+files.length+" photographs…");
      for(let i=0;i<files.length;i++){
        const f=files[i];
        if(mode.value==="private"){
          const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(r.error);r.readAsDataURL(f);});
          await localPut({id:crypto.randomUUID(),filename:f.name,url:data,created:Date.now()+i});
          say("Saving private memories… "+(i+1)+"/"+files.length);
        } else await uploadShared(f,i,files.length);
      }
      say("Your photographs are ready. Let the memories move."); await refresh();
    } catch(err){say("Upload failed: "+err.message);}
  };
  $("psGuest").onclick=async()=>{
    if(!client){say("Guest accounts need a Supabase connection.");return;}
    const button=$("psGuest");button.disabled=true;button.textContent="Creating your guest space...";
    try{
      const {data,error}=await client.auth.signInAnonymously({options:{data:{display_name:"Loversworlds Guest"}}});
      if(error)throw error;
      session=data.session;setAuthUI();await refresh();
      say("Welcome! Your temporary guest account is ready. Keep this browser session to retain access.");
    }catch(e){
      const msg=String(e.message||e);
      say(/anonymous|disabled/i.test(msg)?"Guest sign-in is not enabled in Supabase yet. Enable Authentication > Sign In / Providers > Allow anonymous sign-ins, then try again.":"Guest sign-in failed: "+msg);
    }finally{button.disabled=false;button.textContent="Continue as guest - no email needed";}
  };
  $("psSendMagicLink").onclick=async()=>{
    const email=$("psEmail").value.trim();if(!email){say("Enter your email address first.");return;}
    try {const {error}=await client.auth.signInWithOtp({email,options:{emailRedirectTo:REDIRECT}});if(error)throw error;say("Sign-in link sent to "+email+". Open it on this device to continue.");}
    catch(e){say("Email sign-in failed: "+e.message);}
  };
  async function oauth(provider){
    try {const {error}=await client.auth.signInWithOAuth({provider,options:{redirectTo:REDIRECT}});if(error)throw error;}
    catch(e){say(provider+" sign-in is not ready yet: "+e.message+". Enable this provider in Supabase Auth and add its OAuth credentials.");}
  }
  $("psGoogle").onclick=()=>oauth("google");
  $("psApple").onclick=()=>oauth("apple");
  $("psSignOut").onclick=async()=>{if(session?.user?.is_anonymous&&!confirm("This is a temporary guest account. Signing out will permanently lose access to its galleries and story on this browser. Continue?"))return;await client.auth.signOut();session=null;setAuthUI();refresh();};
  $("psCreateGallery").onclick=async()=>{
    const name=$("psNewGalleryName").value.trim();if(!name){say("Give your gallery a name.");return;}
    try {
      const visibility=$("psNewGalleryVisibility").value;
      const {data,error}=await client.rpc("create_loversworlds_gallery",{p_name:name,p_visibility:visibility});
      if(error)throw error;
      $("psNewGalleryName").value="";currentGallery={id:data};
      await loadGalleries();say("Gallery created. "+(visibility==="shared"?"Invite people by email to collaborate.":"Only your account can access this gallery."));
    } catch(e){say("Could not create gallery: "+e.message);}
  };
  $("psGallerySelect").onchange=async()=>{currentGallery=galleries.find(g=>g.id===$("psGallerySelect").value)||null;$("psInvitePanel").hidden=!currentGallery||currentGallery.visibility!=="shared";$("psOwnerEmailInvite").hidden=!currentGallery||currentGallery.owner_id!==session?.user?.id;$("psGuestInvite").hidden=!currentGallery||currentGallery.owner_id!==session?.user?.id;await loadPhotos();};
  $("psGuestInvite").onclick=async()=>{
    if(!currentGallery||currentGallery.visibility!=="shared"){say("Select a shared gallery first.");return;}
    const button=$("psGuestInvite");button.disabled=true;
    try{const {data,error}=await client.rpc("create_loversworlds_guest_invite",{p_gallery_id:currentGallery.id});if(error)throw error;const link=new window.URL(location.href);link.searchParams.set("join",data);
      try{await navigator.clipboard.writeText(link.toString());say("One-use guest invitation copied. It expires in 7 days. Send it to your partner.");}
      catch{prompt("Copy this one-use guest invitation link:",link.toString());say("Guest invitation created. It expires in 7 days.");}
    }catch(e){say("Could not create guest invitation: "+e.message);}finally{button.disabled=false;}
  };
  $("psEnableNotifications").onclick=async()=>{
    if(!( "Notification" in window)){say("This browser does not support desktop notifications. Live updates will still appear on the page.");return;}
    try{const permission=await Notification.requestPermission();say(permission==="granted"?"Browser notifications enabled.":"Browser notifications were not enabled; in-page updates remain active.");}catch(e){say("Notification permission could not be requested: "+e.message);}
  };
  $("psInvite").onclick=async()=>{
    const email=$("psInviteEmail").value.trim();if(!email||!currentGallery)return;
    try {
      const {error}=await client.rpc("invite_loversworlds_member",{p_gallery_id:currentGallery.id,p_email:email});
      if(error)throw error;
      $("psInviteEmail").value="";
      say("Invite record saved for "+email+". Send them the site link; they must sign in with that exact email to join.");
    } catch(e){say("Invite failed: "+e.message);}
  };
  $("psRefresh").onclick=refresh;
  const incomingGuestInvite=new URLSearchParams(location.search).get("join");
  if(incomingGuestInvite)sessionStorage.setItem("lw_pending_guest_invite",incomingGuestInvite);
  if(URL && KEY && window.supabase?.createClient){
    client=window.supabase.createClient(URL,KEY,{auth:{flowType:"pkce",autoRefreshToken:true,persistSession:true,detectSessionInUrl:true}});
    client.auth.getSession().then(({data})=>{session=data.session;setAuthUI();refresh();});
    client.auth.onAuthStateChange((_event,newSession)=>{session=newSession;setAuthUI();setTimeout(()=>refresh(),0);});
  } else say("Supabase configuration is missing.");
  function initRelationshipStory(){
    const ids=['lsTitle','lsMetOn','lsWhere','lsFirst','lsAsked','lsYes','lsWait','lsUnit','lsMessage','lsDate','lsImpressionA','lsImpressionB','lsTurning','lsStoryA','lsStoryB','lsShared','lsMilestone1','lsMilestone2','lsMilestone3'];
    const get=()=>Object.fromEntries(ids.map(id=>[id,$(id).value]));
    const put=d=>ids.forEach(id=>{if(d&&d[id]!==undefined)$(id).value=d[id]??'';});
    const key=()=>'lw:story:'+((currentGallery&&currentGallery.id)||'private');
    const status=m=>$('lsStatus').textContent=m;
    let liveChannel=null;
    const load=async()=>{
      if(liveChannel){client.removeChannel(liveChannel);liveChannel=null;}
      if(mode.value==='shared'&&session&&currentGallery){
        try{const q=await client.from('relationship_stories').select('*').eq('gallery_id',currentGallery.id).maybeSingle();if(q.error)throw q.error;
          if(q.data){const r=q.data;put({lsTitle:r.title,lsMetOn:r.met_on,lsWhere:r.where_met,lsFirst:r.first_move_by,lsAsked:r.asked_first_by,lsYes:r.yes_by,lsWait:r.yes_after_value,lsUnit:r.yes_after_unit,lsMessage:r.first_message,lsDate:r.first_date,lsImpressionA:r.first_impression_a,lsImpressionB:r.first_impression_b,lsTurning:r.turning_point,lsStoryA:r.partner_story_a,lsStoryB:r.partner_story_b,lsShared:r.shared_story,lsMilestone1:r.milestones?.[0]||'',lsMilestone2:r.milestones?.[1]||'',lsMilestone3:r.milestones?.[2]||''});status('Shared story loaded.');}
          else {put(JSON.parse(localStorage.getItem(key())||localStorage.getItem('lw:story:private')||'{}'));status('A new page for your story.');}
          liveChannel=client.channel('story-sync-'+currentGallery.id).on('postgres_changes',{event:'*',schema:'public',table:'relationship_stories',filter:'gallery_id=eq.'+currentGallery.id},ev=>{if(ev.new&&ev.new.updated_by!==session?.user?.id){const r=ev.new;put({lsTitle:r.title,lsMetOn:r.met_on,lsWhere:r.where_met,lsFirst:r.first_move_by,lsAsked:r.asked_first_by,lsYes:r.yes_by,lsWait:r.yes_after_value,lsUnit:r.yes_after_unit,lsMessage:r.first_message,lsDate:r.first_date,lsImpressionA:r.first_impression_a,lsImpressionB:r.first_impression_b,lsTurning:r.turning_point,lsStoryA:r.partner_story_a,lsStoryB:r.partner_story_b,lsShared:r.shared_story,lsMilestone1:r.milestones?.[0]||'',lsMilestone2:r.milestones?.[1]||'',lsMilestone3:r.milestones?.[2]||''});status('Your partner updated the story · synced live.');notifyPartner('Your love story was updated','Your partner updated your shared story.');}}).subscribe();
        }catch(e){status('Could not load shared story: '+e.message);}return;
      }
      try{put(JSON.parse(localStorage.getItem(key())||'{}'));}catch{}status('Private draft Â· saved only in this browser.');
    };
    $('lwStoryToggle').onclick=()=>{$('lwStoryPanel').hidden=!$('lwStoryPanel').hidden;if(!$('lwStoryPanel').hidden)load();};
    let lastTypingBroadcast=0;
    ids.forEach(id=>{
      $(id).addEventListener('input',()=>{
        localStorage.setItem(key(),JSON.stringify(get()));
        if(mode.value==="shared"&&session&&currentGallery&&galleryChannel&&Date.now()-lastTypingBroadcast>900){
          lastTypingBroadcast=Date.now();
          galleryChannel.send({type:"broadcast",event:"story-typing",payload:{user_id:session.user.id,typing:true}});
        }
      });
      $(id).addEventListener('blur',()=>{
        if(mode.value==="shared"&&session&&galleryChannel)galleryChannel.send({type:"broadcast",event:"story-typing",payload:{user_id:session.user.id,typing:false}});
      });
    });
    $('psGallerySelect').addEventListener('change',()=>{if(!$('lwStoryPanel').hidden)load();});
    $('lsSave').onclick=async()=>{
      const d=get();localStorage.setItem(key(),JSON.stringify(d));
      if(mode.value!=='shared'||!session||!currentGallery){status('Private draft saved on this browser. Sign in and select a shared gallery to sync.');return;}
      const row={gallery_id:currentGallery.id,title:d.lsTitle||'How Our Story Began',met_on:d.lsMetOn||null,where_met:d.lsWhere||'',first_move_by:d.lsFirst,asked_first_by:d.lsAsked,yes_by:d.lsYes,yes_after_value:d.lsWait===''?null:Number(d.lsWait),yes_after_unit:d.lsUnit,first_message:d.lsMessage,first_date:d.lsDate,first_impression_a:d.lsImpressionA,first_impression_b:d.lsImpressionB,turning_point:d.lsTurning,partner_story_a:d.lsStoryA,partner_story_b:d.lsStoryB,shared_story:d.lsShared,milestones:[d.lsMilestone1,d.lsMilestone2,d.lsMilestone3].filter(Boolean),updated_by:session.user.id};
      try{const q=await client.from('relationship_stories').select('id').eq('gallery_id',currentGallery.id).maybeSingle();if(q.error)throw q.error;
        if(q.data){const u=await client.from('relationship_stories').update(row).eq('gallery_id',currentGallery.id);if(u.error)throw u.error;}
        else{row.created_by=session.user.id;const i=await client.from('relationship_stories').insert(row);if(i.error)throw i.error;}
        status('Saved to your shared couple space.');}
      catch(e){status('Save failed: '+e.message);}
    };
    $('lsPrint').onclick=()=>{
      const d=get(),safe=s=>String(s||'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])).replace(/\n/g,'<br>');
      const fields=[['When we met',d.lsMetOn],['Where we met',d.lsWhere],['Who made the first move',d.lsFirst],['Who asked first',d.lsAsked],['Who said yes',d.lsYes],['How long until yes',d.lsWait+' '+d.lsUnit],['First conversation',d.lsMessage],['First date',d.lsDate],['Partner 1 first impression',d.lsImpressionA],['Partner 2 first impression',d.lsImpressionB],['The turning point',d.lsTurning],['Partner 1 version',d.lsStoryA],['Partner 2 version',d.lsStoryB],['Our shared story',d.lsShared],['Milestones',[d.lsMilestone1,d.lsMilestone2,d.lsMilestone3].filter(Boolean).join('\n')]];
      const w=window.open('','_blank');if(!w){status('Allow pop-ups to create the PDF.');return;}
      w.document.write('<!doctype html><html><head><title>'+safe(d.lsTitle||'Our Story')+'</title><style>body{max-width:780px;margin:40px auto;padding:24px;color:#382239;font:16px/1.7 Georgia}h1{font:italic 38px Georgia;color:#963c70}h2{font:italic 20px Georgia;color:#963c70;margin-bottom:3px}section{margin:22px 0;break-inside:avoid}@media print{body{margin:15mm auto}}</style></head><body><h1>'+safe(d.lsTitle||'How Our Story Began')+'</h1>'+fields.filter(x=>x[1]).map(x=>'<section><h2>'+x[0]+'</h2><p>'+safe(x[1])+'</p></section>').join('')+'<footer>Made with love Â· Loversworlds</footer><script>window.onload=()=>setTimeout(()=>window.print(),250)<\/script></body></html>');w.document.close();
    };
    if(client)client.auth.onAuthStateChange(()=>{if(!$('lwStoryPanel').hidden)setTimeout(load,150);});
  }
  initRelationshipStory();
  const prior=localStorage.getItem("ps_mode");if(prior==="shared")mode.value="shared";
  $("psPrivateHelp").hidden=mode.value!=="private";
  if(mode.value==="shared")$("psConfig")?.classList.add("show");
  setInterval(()=>{if(studio.classList.contains("open")&&mode.value==="shared"&&session)refresh();},30000);
})();