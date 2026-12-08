/**
 * Detecção de execução de TESTE.
 *
 * Por que existe: os stores (Supabase / Vercel Blob) carregam credenciais reais
 * via `dotenv/config`. Sem este guard, rodar `npm test` na máquina do dono
 * gravava dados de teste no banco de PRODUÇÃO — chegou a sobrescrever a
 * publicação real `meu-atendimento` com "Produto Teste" (seller `test-seller`)
 * e a criar linhas `seller-config-*` de teste.
 *
 * Dois sinais são usados (defesa em profundidade):
 *
 *  1. `NODE_TEST_CONTEXT` — definido pelo runner do Node (`node --test`) nos
 *     processos de teste.
 *  2. O caminho do script de entrada (`process.argv[1]`). O runner nativo
 *     executa cada arquivo de teste em um processo próprio, então o `argv[1]`
 *     continua sendo o arquivo `tests/*.test.js` — isso cobre também a
 *     execução direta (`node tests/etapa5.test.js`), onde o `NODE_TEST_CONTEXT`
 *     NÃO é definido.
 *
 * Enquanto qualquer um dos dois for verdadeiro, os stores recusam backend
 * durável e usam memória (comportamento local e isolado).
 */

const TEST_FILE_PATTERN = /(^|[\\/])tests[\\/].*\.test\.(js|mjs|cjs)$/;

export function isTestRun(env = process.env, argv = process.argv) {
  if (env && env.NODE_TEST_CONTEXT) return true;

  const entry = Array.isArray(argv) ? argv[1] || '' : '';
  if (TEST_FILE_PATTERN.test(entry)) return true;

  return false;
}

/**
 * @returns {{supabase: boolean, blob: boolean}} backends permitidos no ambiente atual.
 */
export function allowedDurableBackends(env = process.env, argv = process.argv) {
  if (isTestRun(env, argv)) {
    return { supabase: false, blob: false };
  }
  return { supabase: true, blob: true };
}
