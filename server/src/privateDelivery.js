import { createSignedStorageUrl, copyToPrivateBucket } from './supabaseStorage.js';

export const PRIVATE_PDF_BUCKET = 'pdfs-private';
export const DELIVERY_LINK_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 dias

/** Extrai bucket/caminho de uma URL do Supabase Storage (public ou sign). */
export function parseSupabaseStorageUrl(fileUrl) {
  try {
    const url = new URL(String(fileUrl || ''));
    const match = url.pathname.match(/\/storage\/v1\/object\/(?:public|sign)\/([^/]+)\/(.+)$/);
    if (!match) return null;
    return { bucket: decodeURIComponent(match[1]), path: decodeURIComponent(match[2]) };
  } catch {
    return null;
  }
}

/**
 * Devolve o endereço que o comprador pode ver: temporário (7 dias) e assinado.
 * - Arquivo já no bucket privado: assina o mesmo caminho.
 * - Arquivo antigo no bucket público "pdfs": copia para o privado (caminho por
 *   pedido) e assina a cópia — o comprador nunca vê o endereço público direto.
 * - URL externa do vendedor (fora do Supabase): devolve como está.
 * Em falha de assinatura, devolve null para nunca vazar o endereço público.
 */
export async function resolveDeliveryFileUrl(fileUrl, order, deps = {}) {
  const sign = deps.sign || ((bucket, path) => createSignedStorageUrl(bucket, path, DELIVERY_LINK_TTL_SECONDS));
  const copy = deps.copy || copyToPrivateBucket;
  const parsed = parseSupabaseStorageUrl(fileUrl);
  if (!parsed) return fileUrl || null;
  if (parsed.bucket !== 'pdfs' && parsed.bucket !== PRIVATE_PDF_BUCKET) return fileUrl;

  try {
    if (parsed.bucket === PRIVATE_PDF_BUCKET) {
      const signed = await sign(PRIVATE_PDF_BUCKET, parsed.path);
      return signed?.ok ? signed.signedUrl : null;
    }
    const orderKey = String(order?.publicId || order?.id || 'pedido').replace(/[^a-zA-Z0-9_-]/g, '_');
    const privatePath = `orders/${orderKey}.pdf`;
    let signed = await sign(PRIVATE_PDF_BUCKET, privatePath);
    if (!signed?.ok) {
      const copied = await copy(parsed.bucket, parsed.path, PRIVATE_PDF_BUCKET, privatePath);
      if (!copied?.ok) return null;
      signed = await sign(PRIVATE_PDF_BUCKET, privatePath);
    }
    return signed?.ok ? signed.signedUrl : null;
  } catch {
    return null;
  }
}

/** Payload de entrega seguro para expor ao comprador (chat/e-mail). */
export async function exposedDeliveryPayload(order, deps = {}) {
  const payload = order?.deliveryPayload;
  if (!payload) return null;
  if (payload.type !== 'digital_file' || !payload.fileUrl) return payload;
  const fileUrl = await resolveDeliveryFileUrl(payload.fileUrl, order, deps);
  return { ...payload, fileUrl, linkExpiresInDays: 7 };
}
