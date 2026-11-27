const cities = new Set('grand rapids|east grand rapids|middleville|byron center|caledonia|hastings|kentwood|wyoming|grandville|wayland|ada|lowell|rockford|hudsonville|zeeland|holland|allegan|jenison|dorr|cutlerville|walker|comstock park|plainwell|otsego'.split('|'));
const str = v => String(v ?? '').trim();
const yes = v => ['yes','true','1'].includes(str(v).toLowerCase());
const clean = v => str(v).replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,500);
const safe = v => /^[=+\-@\t\r]/.test(str(v)) ? "'"+str(v) : str(v);
const url = v => /^https?:\/\/[^\s]+$/i.test(str(v)) ? str(v) : '';
const norm = v => str(v).toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const key = r => 'mi:' + norm(r.business_name) + ':' + norm(r.city);
function normalize(r){
 const name=clean(r.business_name), city=clean(r.city), source=url(r.source_url);
 if (!name || !cities.has(city.toLowerCase()) || !source) return null;
 const date=str(r.registered_date), parsed=Date.parse(date+'T00:00:00Z');
 const now=Date.now(), age=(now-parsed)/86400000;
 if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0,10)!==date || age < -1 || age > 90) return null;
 const status=str(r.website_status).toLowerCase();
 const verified=yes(r.contact_verified); const email=verified && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(r.public_email)) ? str(r.public_email) : '';
 return {lead_id:key(r),business_name:name,city,registered_date:date,industry:clean(r.industry),source_url:source,operating_verified:yes(r.operating_verified)?'yes':'no',website_status:['unknown','not_found_after_review','existing'].includes(status)?status:'unknown',website_url:url(r.website_url),public_email:email,contact_url:verified?url(r.contact_url):'',contact_verified:verified?'yes':'no',do_not_contact:yes(r.do_not_contact)?'yes':'no'};
}
function qualify(r){
 const age=(Date.now()-Date.parse(r.registered_date+'T00:00:00Z'))/86400000;
 const hasSite=r.website_status==='existing' || !!r.website_url;
 const service=/lawn|landscap|clean|contract|repair|salon|barber|photograph|fitness|consult|plumb|electric|detail|painting|pet|catering|bakery|coffee|spa|roof|handyman/i.test(r.industry);
 let score=5+(age<=30?15:0)+(r.website_status==='not_found_after_review'&&!hasSite?30:0)+(r.operating_verified==='yes'?20:0)+(r.contact_verified==='yes'&&(r.public_email||r.contact_url)?15:0)+(service?15:0)-(hasSite?40:0);
 score=Math.max(0,Math.min(100,score));
 const blocked=r.do_not_contact==='yes'||hasSite||r.operating_verified!=='yes'||r.website_status!=='not_found_after_review'||r.contact_verified!=='yes'||!(r.public_email||r.contact_url);
 const offer=blocked?'hold':score>=80?'$299':score>=60?'$99':score>=40?'Free DIY':'hold';
 const status=blocked||offer==='hold'?'needs_review':'review';
 const subject='Affordable website options for '+r.business_name;
 const body='Hello,\n\nI am with 360 Web Solutions, a West Michigan web development business. We help local businesses get online with three options: free DIY, $99 assisted launch, or $299 done-for-you website launch. You own your site without a required monthly management subscription; domain and optional service fees may apply.\n\nIf a website for '+r.business_name+' would be useful, you can explore the options at https://onboard.360web.cloud.\n\n360 Web Solutions\n[INSERT VALID BUSINESS POSTAL ADDRESS]\nIf you prefer not to receive further messages, reply unsubscribe.';
 return {...r,score,offer,status,draft_subject:status==='review'?subject:'',draft_body:status==='review'?body:'',created_at:new Date().toISOString(),draft_id:''};
}
function sheetSafe(r){return Object.fromEntries(Object.entries(r).map(([k,v])=>[k,typeof v==='string'?safe(v):v]));}
