import type {
  FlowConfig,
  FlowNode,
  SupportedLanguage,
  AdvanceRule,
  FallbackAudioPolicy,
  FunnelTranslationMeta,
} from '../types/index.ts';
import { validatePaymentLink } from './agentValidation.ts';

export interface FunnelValidationError {
  nodeId?: string;
  field?: string;
  message: string;
  code: string;
}

export interface FunnelValidationWarning {
  nodeId?: string;
  field?: string;
  message: string;
  code: string;
}

/**
 * Validação rigorosa do Funil Tradicional
 * - Verifica nó inicial
 * - Valida conteúdo obrigatório de texto, áudio e checkout
 * - Detecta referências quebradas (dangling nextNodeId)
 * - Detecta ciclos infinitos automáticos (sem espera de resposta)
 * - Valida URLs de checkout
 */
export function validateFunnel(
  flow: FlowConfig,
  activeLang: SupportedLanguage = 'pt'
): {
  isValid: boolean;
  errors: FunnelValidationError[];
  warnings: FunnelValidationWarning[];
} {
  const errors: FunnelValidationError[] = [];
  const warnings: FunnelValidationWarning[] = [];

  const nodes = flow.nodes || {};
  const nodeEntries = Object.entries(nodes);

  if (nodeEntries.length === 0) {
    errors.push({
      message: 'O funil deve possuir ao menos uma etapa cadastrada.',
      code: 'EMPTY_FUNNEL',
    });
    return { isValid: false, errors, warnings };
  }

  // 1. Validação do nó inicial
  if (!flow.startNodeId || !nodes[flow.startNodeId]) {
    errors.push({
      field: 'startNodeId',
      message: 'Etapa inicial não definida ou inválida.',
      code: 'INVALID_START_NODE',
    });
  }

  const visitedInChain = new Set<string>();
  const activeChainNodes: string[] = [];

  // 2. Validação individual de cada etapa
  for (const [nodeId, node] of nodeEntries) {
    if (node.disabled) {
      if (nodeId === flow.startNodeId) {
        warnings.push({
          nodeId,
          message: 'A etapa inicial está desabilitada. O funil avançará para a próxima etapa disponível.',
          code: 'START_NODE_DISABLED',
        });
      }
      continue; // Etapas desabilitadas não geram erros impeditivos de conteúdo
    }

    // A. Validação de Mensagem de Texto
    if (node.type === 'text') {
      const text = (node.content?.[activeLang] || node.content?.pt || '').trim();
      if (!text) {
        errors.push({
          nodeId,
          field: 'content',
          message: `A etapa de texto "${node.customName || nodeId}" está vazia no idioma selecionado.`,
          code: 'EMPTY_TEXT_CONTENT',
        });
      }
    }

    // B. Validação de Etapa de Áudio
    if (node.type === 'audio') {
      const audioUrl =
        node.mediaUrls?.[activeLang] ||
        node.uploadedAudioUrl ||
        node.url_audio_upload ||
        (activeLang === 'pt' ? node.mediaUrl : undefined);

      const hasTextAlternative = !!(
        (node.textAlternative?.[activeLang] || node.textAlternative?.pt || node.content?.[activeLang] || node.content?.pt)?.trim()
      );

      if (!audioUrl) {
        if (hasTextAlternative || node.fallbackPolicy === 'skip') {
          warnings.push({
            nodeId,
            field: 'audio',
            message: `A etapa de áudio "${node.customName || nodeId}" não possui arquivo no idioma ${activeLang.toUpperCase()}. Será aplicada a política de fallback (${node.fallbackPolicy === 'skip' ? 'pular' : 'alternativa em texto'}).`,
            code: 'MISSING_AUDIO_FALLBACK_APPLIED',
          });
        } else {
          errors.push({
            nodeId,
            field: 'audio',
            message: `A etapa de áudio "${node.customName || nodeId}" não possui arquivo de áudio nem alternativa em texto cadastrada.`,
            code: 'MISSING_AUDIO_NO_FALLBACK',
          });
        }
      }
    }

    // C. Validação de Link de Checkout
    if (node.type === 'checkout') {
      const checkoutUrl = node.checkoutOffer?.checkoutUrl?.trim();
      if (!checkoutUrl) {
        errors.push({
          nodeId,
          field: 'checkoutUrl',
          message: `A etapa de checkout "${node.customName || nodeId}" não possui link de pagamento cadastrado.`,
          code: 'EMPTY_CHECKOUT_URL',
        });
      } else {
        const linkCheck = validatePaymentLink(checkoutUrl);
        if (!linkCheck.isValid) {
          errors.push({
            nodeId,
            field: 'checkoutUrl',
            message: `Link de checkout inválido na etapa "${node.customName || nodeId}": ${linkCheck.error}`,
            code: 'INVALID_CHECKOUT_URL',
          });
        }
      }
    }

    // D. Validação de referências (nextNodeId)
    if (node.nextNodeId) {
      if (!nodes[node.nextNodeId]) {
        errors.push({
          nodeId,
          field: 'nextNodeId',
          message: `A etapa "${node.customName || nodeId}" aponta para uma próxima etapa inexistente (${node.nextNodeId}).`,
          code: 'DANGLING_NEXT_NODE_REFERENCE',
        });
      } else if (node.nextNodeId === nodeId) {
        errors.push({
          nodeId,
          field: 'nextNodeId',
          message: `A etapa "${node.customName || nodeId}" aponta para si mesma criando um loop imediato.`,
          code: 'SELF_LOOP_DETECTED',
        });
      }
    }
  }

  // 3. Detecção de Ciclos Infinitos Automáticos
  if (flow.startNodeId && nodes[flow.startNodeId]) {
    let currId: string | null = flow.startNodeId;
    const maxSteps = 100;
    let stepCount = 0;
    const path: string[] = [];

    while (currId && stepCount < maxSteps) {
      stepCount++;
      const currNode: FlowNode | undefined = nodes[currId];
      if (!currNode) break;

      // Se houver etapa de espera de resposta, o ciclo é controlado pelo usuário e não infinito automático
      if (currNode.advanceRule === 'wait_reply') {
        break;
      }
      if (currNode.advanceRule === 'end') {
        break;
      }

      if (path.includes(currId)) {
        errors.push({
          nodeId: currId,
          message: `Ciclo infinito automático detectado na etapa "${currNode.customName || currId}". Adicione uma etapa de "Aguardar resposta" para pausar o funil.`,
          code: 'INFINITE_AUTOMATIC_LOOP',
        });
        break;
      }

      path.push(currId);
      currId = currNode.nextNodeId || null;
    }
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Reordenação segura de nós no painel mantendo IDs e referências
 */
export function reorderNodes(
  nodes: Record<string, FlowNode>,
  fromIndex: number,
  toIndex: number
): Record<string, FlowNode> {
  const entries = Object.entries(nodes);
  if (
    fromIndex < 0 ||
    fromIndex >= entries.length ||
    toIndex < 0 ||
    toIndex >= entries.length ||
    fromIndex === toIndex
  ) {
    return { ...nodes };
  }

  const [movedItem] = entries.splice(fromIndex, 1);
  entries.splice(toIndex, 0, movedItem);

  const reordered: Record<string, FlowNode> = {};
  for (const [id, node] of entries) {
    reordered[id] = node;
  }

  return reordered;
}

/**
 * Duplicação de etapa com novo ID único
 */
export function duplicateNode(
  nodes: Record<string, FlowNode>,
  nodeId: string
): { newNodes: Record<string, FlowNode>; duplicatedId: string } {
  const sourceNode = nodes[nodeId];
  if (!sourceNode) {
    throw new Error(`Etapa ${nodeId} não encontrada para duplicação.`);
  }

  const duplicatedId = `node_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
  const clonedNode: FlowNode = JSON.parse(JSON.stringify(sourceNode));
  clonedNode.id = duplicatedId;
  clonedNode.customName = sourceNode.customName
    ? `${sourceNode.customName} (Cópia)`
    : `${sourceNode.type.toUpperCase()} (Cópia)`;

  // Insere logo após o nó original na ordem das chaves
  const entries = Object.entries(nodes);
  const sourceIndex = entries.findIndex(([id]) => id === nodeId);

  const newEntries: [string, FlowNode][] = [];
  if (sourceIndex >= 0) {
    for (let i = 0; i <= sourceIndex; i++) {
      newEntries.push(entries[i]);
    }
    newEntries.push([duplicatedId, clonedNode]);
    for (let i = sourceIndex + 1; i < entries.length; i++) {
      newEntries.push(entries[i]);
    }
  } else {
    newEntries.push(...entries, [duplicatedId, clonedNode]);
  }

  const newNodes: Record<string, FlowNode> = {};
  for (const [id, node] of newEntries) {
    newNodes[id] = node;
  }

  return { newNodes, duplicatedId };
}

/**
 * Exclusão segura de etapa com reparo de referências órfãs
 */
export function deleteNodeSafely(
  nodes: Record<string, FlowNode>,
  nodeIdToDelete: string,
  startNodeId: string
): {
  newNodes: Record<string, FlowNode>;
  newStartNodeId: string;
  repairedReferences: number;
} {
  const nodeToDelete = nodes[nodeIdToDelete];
  if (!nodeToDelete) {
    return { newNodes: { ...nodes }, newStartNodeId: startNodeId, repairedReferences: 0 };
  }

  const replacementNextNodeId = nodeToDelete.nextNodeId || null;
  const newNodes: Record<string, FlowNode> = {};
  let repairedReferences = 0;

  for (const [id, node] of Object.entries(nodes)) {
    if (id === nodeIdToDelete) continue;

    const clonedNode: FlowNode = { ...node };
    if (clonedNode.nextNodeId === nodeIdToDelete) {
      clonedNode.nextNodeId = replacementNextNodeId;
      repairedReferences++;
    }
    newNodes[id] = clonedNode;
  }

  // Atualiza o startNodeId se for o nó excluído
  let newStartNodeId = startNodeId;
  if (startNodeId === nodeIdToDelete) {
    newStartNodeId = replacementNextNodeId || Object.keys(newNodes)[0] || '';
  }

  return { newNodes, newStartNodeId, repairedReferences };
}

/**
 * Migração Idempotente de funis existentes
 * - Garante que todos os nós possuam advanceRule
 * - Preserva áudios antigos (uploadedAudioUrl / mediaUrl)
 * - Converte textos legados em legenda/alternativa
 * - Remove dependências de síntese de voz (TTS)
 */
export function migrateLegacyFunnel(flow: Partial<FlowConfig>): {
  flow: FlowConfig;
  migrated: boolean;
} {
  let migrated = false;
  const nodes = { ...(flow.nodes || {}) };
  const nodeIds = Object.keys(nodes);

  for (const id of nodeIds) {
    const node = { ...nodes[id] };

    // 1. Regra de avanço padrão
    if (!node.advanceRule) {
      node.advanceRule = node.type === 'question' ? 'wait_reply' : 'auto';
      migrated = true;
    }

    // 2. Normalização de Delays (segundos e ms)
    if (node.delayBeforeSeconds === undefined) {
      node.delayBeforeSeconds = node.delayBeforeMs ? Math.round(node.delayBeforeMs / 1000) : 1.5;
      migrated = true;
    }
    if (!node.delayBeforeMs) {
      node.delayBeforeMs = Math.round((node.delayBeforeSeconds || 1.5) * 1000);
      migrated = true;
    }

    // 3. Áudio: migra arquivos legados
    if (node.type === 'audio') {
      const legacyAudio =
        node.uploadedAudioUrl ||
        node.url_audio_upload ||
        node.audio_url ||
        node.mediaUrls?.pt ||
        node.mediaUrl;

      if (legacyAudio && !node.uploadedAudioUrl) {
        node.uploadedAudioUrl = legacyAudio;
        migrated = true;
      }

      if (!node.mediaUrls) {
        node.mediaUrls = {};
      }
      if (legacyAudio && !node.mediaUrls.pt) {
        node.mediaUrls.pt = legacyAudio;
        migrated = true;
      }

      // Preserva texto antigo como alternativa textual se não houver
      if (!node.textAlternative && node.content) {
        node.textAlternative = { ...node.content };
        migrated = true;
      }

      // Política padrão de fallback de áudio
      if (!node.fallbackPolicy) {
        node.fallbackPolicy = 'text_alternative';
        migrated = true;
      }
    }

    nodes[id] = node;
  }

  const updatedFlow: FlowConfig = {
    ...(flow as FlowConfig),
    nodes,
    startNodeId: flow.startNodeId || nodeIds[0] || 'start',
    funnel_version: flow.funnel_version || 1,
  };

  return { flow: updatedFlow, migrated };
}

/**
 * Hash determinístico de conteúdo para detecção de alterações na origem
 */
export function computeContentHash(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash |= 0;
  }
  return Math.abs(hash).toString(36);
}

/**
 * Resolução da próxima etapa na execução
 * - Se houver nextNodeId explícito, usa ele.
 * - Caso contrário, segue a ordem visual.
 * - Se advanceRule for 'end', retorna null.
 */
export function resolveNextNodeId(
  currentNode: FlowNode,
  allNodes: Record<string, FlowNode>,
  orderedNodeIds: string[]
): string | null {
  if (currentNode.advanceRule === 'end') {
    return null;
  }

  if (currentNode.nextNodeId !== undefined && currentNode.nextNodeId !== null) {
    if (currentNode.nextNodeId === '') return null;
    return currentNode.nextNodeId;
  }

  // Sequência padrão: próxima etapa na lista visual
  const currentIndex = orderedNodeIds.indexOf(currentNode.id);
  if (currentIndex >= 0 && currentIndex < orderedNodeIds.length - 1) {
    const nextId = orderedNodeIds[currentIndex + 1];
    return nextId;
  }

  return null;
}

