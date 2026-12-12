import { createClient } from '@supabase/supabase-js';

/**
 * MIGRAÇÃO DE AGENTES
 * ------------------
 * Lê os atendimentos publicados existentes na tabela `public_attendances`
 * e cria agentes correspondentes na tabela `public.agents`.
 * Também preenche `agent_id` nos pedidos que já existem.
 *
 * Execute APENAS UMA VEZ, depois de rodar docs/sql/migration_agentes.sql no Supabase.
 *
 * Variáveis de ambiente necessárias:
 *   SUPABASE_URL=https://<projeto>.supabase.co
 *   SUPABASE_ANON_KEY=<anon-key>   (ou SUPABASE_SERVICE_ROLE_KEY)
 */

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
);

async function migrar() {
  console.log('🚀 Iniciando migração de agentes...');

  // 1️⃣ Busca todos os atendimentos publicados (exclui slugs de config do vendedor)
  const { data: attendances, error: attError } = await supabase
    .from('public_attendances')
    .select('slug, seller_id, status, mode, payload, updated_at')
    .not('slug', 'ilike', 'seller-config-%');

  if (attError) {
    console.error('❌ Erro ao buscar public_attendances:', attError.message);
    process.exit(1);
  }

  if (!attendances || attendances.length === 0) {
    console.log('⚠️ Nenhum atendimento público encontrado para migrar.');
    return;
  }

  console.log(`📋 Encontrados ${attendances.length} atendimento(s) público(s).`);

  for (const att of attendances) {
    const payload = att.payload || {};
    const slug = att.slug;

    // Verifica se já existe um agente para este slug
    const { data: existente } = await supabase
      .from('agents')
      .select('id')
      .eq('slug', slug)
      .eq('seller_id', att.seller_id)
      .maybeSingle();

    if (existente) {
      console.log(`⏭️  ${slug} já tem agente, pulando.`);
      continue;
    }

    // Cria o agente com os dados do atendimento existente
    const { data: novoAgente, error: agentError } = await supabase
      .from('agents')
      .insert([
        {
          seller_id: att.seller_id,
          slug,
          product_name: payload.product_name || 'Produto Genérico',
          description: payload.description || '',
          benefits: payload.benefits || [],
          initial_greeting: (payload.greeting?.pt || payload.initial_greeting || 'Olá! Bem‑vindo.'),
          price_cents: payload.price_cents || 0,
          checkout_link: payload.checkout_link || 'https://example.com/checkout',
          sale_mode: 'external',
          status: att.status === 'active' ? 'active' : 'inactive',
        },
      ])
      .select()
      .single();

    if (agentError) {
      console.error(`❌ Erro ao criar agente ${slug}:`, agentError.message);
      continue;
    }

    console.log(`✅ Agente criado: ${slug} (ID: ${novoAgente.id})`);

    // 2️⃣ Atualiza pedidos que já tinham este slug para apontar para o novo agente
    const { error: ordersError } = await supabase
      .from('orders')
      .update({ agent_id: novoAgente.id })
      .eq('slug', slug)
      .eq('seller_id', att.seller_id)
      .is('agent_id', null);

    if (ordersError) {
      console.warn(`⚠️  Falha ao vincular pedidos ao agente ${slug}:`, ordersError.message);
    } else {
      console.log(`   📦 Pedidos vinculados ao agente ${slug}.`);
    }
  }

  console.log('✅ Migração concluída.');
}

migrar().catch((err) => {
  console.error('❌ Falha na migração:', err);
  process.exit(1);
});