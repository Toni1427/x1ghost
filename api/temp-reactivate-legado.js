// TEMPORÁRIO (2026-12-18): reativa o Legado pausado pelo defeito de edição.
// Remover este arquivo logo após o uso. Protegido por token de uso único.
import { createClient } from '@supabase/supabase-js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method' });
  const expected = process.env.TEMP_REACTIVATE_TOKEN || '';
  const given = req.headers['x-temp-token'] || '';
  if (!expected || given !== expected) return res.status(401).json({ error: 'unauthorized' });

  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !key) return res.status(500).json({ error: 'supabase nao configurado' });
  const supabase = createClient(url, key);
  const slug = 'legado-do-natal';
  const now = new Date().toISOString();

  const beforeAgents = await supabase.from('agents').select('id, slug, status').eq('slug', slug);
  const beforePub = await supabase.from('public_attendances').select('slug, status').eq('slug', slug);

  const updAgents = await supabase.from('agents')
    .update({ status: 'active', updated_at: now }).eq('slug', slug)
    .select('id, slug, status');
  const updPub = await supabase.from('public_attendances')
    .update({ status: 'active', updated_at: now }).eq('slug', slug)
    .select('slug, status');

  return res.status(200).json({
    before: { agents: beforeAgents.data, public: beforePub.data },
    after: { agents: updAgents.data, public: updPub.data },
    errors: { agents: updAgents.error?.message || null, public: updPub.error?.message || null },
  });
}
