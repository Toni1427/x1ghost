/**
 * Cabeçalhos de autenticação do vendedor.
 *
 * O servidor confere o token de sessão do Clerk (Authorization: Bearer) e
 * exige que ele pertença ao mesmo vendedor do x-user-id. Sem o token, as
 * rotas do painel respondem 401 — por isso toda chamada de vendedor passa
 * por aqui. Rotas públicas do comprador não usam estes cabeçalhos.
 */
export async function authHeaders(userId?: string): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  if (userId) headers['x-user-id'] = userId;
  try {
    const clerk = (window as unknown as {
      Clerk?: { session?: { getToken?: () => Promise<string | null> } };
    }).Clerk;
    const token = clerk?.session?.getToken ? await clerk.session.getToken() : null;
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch {
    /* sem token: o servidor responde 401 e a tela mostra o erro */
  }
  return headers;
}
