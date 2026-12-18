import { createClient } from '@supabase/supabase-js';
const OLD='user_3LNi8uECCFGzfqjTOIpJm9a6JzC';
const NEW='user_3NcyYCbyda4gm9W2qgYGWdh8cw4';
const TABLES=[['seller_configs','user_id'],['agents','seller_id'],['public_attendances','seller_id'],['subscriptions','seller_id'],['orders','seller_id'],['order_events','seller_id']];
export default async function handler(req,res){
 if(req.headers['x-remap-token']!==process.env.REMAP_TOKEN||!process.env.REMAP_TOKEN) return res.status(401).json({error:'unauthorized'});
 const sb=createClient(process.env.SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
 const mode=req.query.mode;
 const snap={};
 for(const [t,col] of TABLES){const {data,error}=await sb.from(t).select('*').eq(col,OLD);snap[t]={error:error?.message||null,rows:data||[]};}
 const fb=await sb.from('public_attendances').select('*').eq('slug',`seller-config-${OLD.toLowerCase()}`);
 snap.fallback={error:fb.error?.message||null,rows:fb.data||[]};
 const pend=await sb.from('subscription_pending_links').select('*');
 snap.pending={error:pend.error?.message||null,rows:(pend.data||[]).filter(r=>JSON.stringify(r).includes(OLD))};
 if(mode==='snapshot') return res.json(snap);
 if(mode!=='remap') return res.status(400).json({error:'mode'});
 const results={};
 for(const [t,col] of TABLES){
  results[t]=[];
  for(const row of snap[t].rows){
   const patch={[col]:NEW};
   for(const [k,v] of Object.entries(row)){
    if(v&&typeof v==='object'&&JSON.stringify(v).includes(OLD)) patch[k]=JSON.parse(JSON.stringify(v).split(OLD).join(NEW));
    else if(typeof v==='string'&&v.includes(OLD)) patch[k]=v.split(OLD).join(NEW);
   }
   let q=sb.from(t).update(patch);
   if(row.id) q=q.eq('id',row.id); else if(row.slug) q=q.eq('slug',row.slug); else q=q.eq(col,OLD);
   const {error}=await q; results[t].push(error?.message||'ok');
  }
 }
 const fbp=await sb.from('public_attendances').update({slug:`seller-config-${NEW.toLowerCase()}`,seller_id:NEW}).eq('slug',`seller-config-${OLD.toLowerCase()}`);
 results.fallback=fbp.error?.message||'ok';
 const verify={};
 for(const [t,col] of TABLES){
  const o=await sb.from(t).select('*').eq(col,OLD); const n=await sb.from(t).select('*').eq(col,NEW);
  verify[t]={old:o.data?.length??o.error?.message,new:n.data?.length??n.error?.message};
 }
 return res.json({results,verify,snapshotCounts:Object.fromEntries(Object.entries(snap).map(([k,v])=>[k,v.rows.length]))});
}
