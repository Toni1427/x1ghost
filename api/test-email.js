import { createClient } from '@supabase/supabase-js';
const OLD='user_3LNi8uECCFGzfqjTOIpJm9a6JzC';
const NEW='user_3NcyYCbyda4gm9W2qgYGWdh8cw4';
const TABLES=[['seller_configs','user_id'],['agents','seller_id'],['public_attendances','seller_id'],['subscriptions','seller_id'],['orders','seller_id'],['order_events','seller_id']];
async function remapHandler(req,res){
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

/**
 * api/test-email.js
 * Rota de teste de envio de e-mail via Brevo (X1 GHOST)
 *
 * Uso:
 *   POST /api/test-email
 *   Body: { email: "seu@email.com", type: "welcome" | "password-reset" | "payment-confirmed" }
 *
 * Retorna o resultado do envio para você confirmar chegada na caixa de entrada.
 */

import {
  sendEmail,
  welcomeEmail,
  passwordResetEmail,
  paymentConfirmedEmail,
  isEmailConfigured,
} from '../lib/email.js';

export default async function handler(req, res) {
  if (req.query && req.query.remap) return remapHandler(req, res);
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido. Use POST.' });
  }

  if (!isEmailConfigured()) {
    return res.status(500).json({
      error: 'BREVO_API_KEY não configurada no servidor.',
      code: 'NOT_CONFIGURED',
    });
  }

  const { email, type = 'welcome' } = req.body || {};

  if (!email || typeof email !== 'string') {
    return res.status(400).json({ error: 'Informe o campo "email" no corpo da requisição.' });
  }

  // Monta o conteúdo de acordo com o tipo solicitado
  let content;
  const accessUrl = 'https://x1ghost.com/painel';

  switch (type) {
    case 'password-reset':
      content = passwordResetEmail(email, `${accessUrl}?reset=true`);
      break;
    case 'payment-confirmed':
      content = paymentConfirmedEmail(email, accessUrl, 'Pro');
      break;
    case 'welcome':
    default:
      content = welcomeEmail(email, accessUrl);
      break;
  }

  try {
    const result = await sendEmail(content.to, content.subject, content.html, content.text);

    return res.status(200).json({
      success: result.sent,
      provider: 'brevo',
      from: 'X1 Ghost <contato@x1ghost.com>',
      to: content.to,
      type,
      subject: content.subject,
      reason: result.reason || null,
      messageId: result.messageId || null,
    });
  } catch (err) {
    console.error('[API /api/test-email] Erro:', err?.message);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Falha ao enviar e-mail de teste.',
    });
  }
}
