import React, { useState } from 'react';
import { AlertCircle, Brain, Check, Copy, Info, Loader2, Sparkles } from 'lucide-react';
import { SupportedLanguage } from '../../types';
import { authHeaders } from '../../lib/authHeaders';

interface ProductBrief {
  productName: string;
  description: string;
  audience: string;
  benefits: string;
  price: string;
  delivery: string;
  guarantee: string;
  tone: string;
}

interface SmartGeneratorResult {
  copySuggestion: string;
  systemPrompt: string;
}

interface SmartGeneratorProps {
  activeLanguage: SupportedLanguage;
}

const initialBrief: ProductBrief = {
  productName: '',
  description: '',
  audience: '',
  benefits: '',
  price: '',
  delivery: '',
  guarantee: '',
  tone: '',
};

const fieldClassName =
  'w-full rounded-xl border border-[#262626] bg-black px-3.5 py-2.5 text-sm text-white transition-all placeholder:text-gray-600 focus:border-[#00FF00] focus:outline-none';

export const SmartGenerator: React.FC<SmartGeneratorProps> = ({ activeLanguage }) => {
  const [brief, setBrief] = useState<ProductBrief>(initialBrief);
  const [result, setResult] = useState<SmartGeneratorResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<'copy' | 'prompt' | null>(null);

  const updateBrief = (field: keyof ProductBrief, value: string) => {
    setBrief((current) => ({ ...current, [field]: value }));
    if (error) setError(null);
  };

  const handleGenerate = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!brief.productName.trim() || !brief.benefits.trim()) {
      setError('Preencha o nome do produto e os benefícios para gerar os materiais.');
      return;
    }

    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const response = await fetch('/api/smart-generator', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({ product: brief, targetLanguage: activeLanguage }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(
          data.error ||
            `A API do Gerador Smart X1 respondeu com erro HTTP ${response.status}. Verifique se o servidor local está ativo.`
        );
      }
      if (typeof data.copySuggestion !== 'string' || typeof data.systemPrompt !== 'string') {
        throw new Error('A resposta do gerador veio incompleta. Tente novamente.');
      }
      setResult(data);
    } catch (generationError) {
      setError(
        generationError instanceof TypeError
          ? 'Não foi possível conectar ao servidor local do Gerador Smart X1. Inicie o servidor e tente novamente.'
          : generationError instanceof Error
            ? generationError.message
            : 'Falha ao conectar com o Gerador Smart X1.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async (value: string, type: 'copy' | 'prompt') => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = value;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.select();
        const didCopy = document.execCommand('copy');
        textArea.remove();
        if (!didCopy) throw new Error('A cópia não foi autorizada pelo navegador.');
      }
      setCopied(type);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setError('Não foi possível copiar automaticamente. Selecione o texto e copie manualmente.');
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-black p-4 text-slate-100 custom-scrollbar md:p-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <header>
          <div className="mb-2.5 inline-flex items-center gap-1.5 rounded-full border border-[#00FF00]/40 bg-[#00FF00]/10 px-3 py-1 text-xs font-black uppercase tracking-wider text-[#00FF00]">
            <Sparkles className="h-3.5 w-3.5" /> X1 GHOST • SMART
          </div>
          <h2 className="flex items-center gap-2 text-2xl font-black text-white">
            <Brain className="h-5 w-5 text-[#00FF00]" /> Gerador Smart X1
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-gray-400 sm:text-sm">
            Informe os dados reais do produto para criar uma sugestão de copy e um System Prompt.
            Revise os textos e copie manualmente para Configurar Agente.
          </p>
        </header>

        <form
          onSubmit={handleGenerate}
          className="space-y-4 rounded-2xl border border-[#1a1a1a] bg-[#0c0c0c] p-5 shadow-xl"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs font-bold text-gray-300">
              Nome do produto <span className="text-rose-400">*</span>
              <input
                required
                value={brief.productName}
                onChange={(event) => updateBrief('productName', event.target.value)}
                placeholder="Ex.: Curso de fotografia mobile"
                className={fieldClassName}
              />
            </label>
            <label className="space-y-1.5 text-xs font-bold text-gray-300">
              Preço e condições
              <input
                value={brief.price}
                onChange={(event) => updateBrief('price', event.target.value)}
                placeholder="Ex.: R$ 97 à vista; parcelamento não informado"
                className={fieldClassName}
              />
            </label>
          </div>

          <label className="block space-y-1.5 text-xs font-bold text-gray-300">
            O que é o produto?
            <textarea
              rows={3}
              value={brief.description}
              onChange={(event) => updateBrief('description', event.target.value)}
              placeholder="Descreva o produto ou serviço com fatos objetivos."
              className={fieldClassName}
            />
          </label>

          <label className="block space-y-1.5 text-xs font-bold text-gray-300">
            Para quem é indicado?
            <textarea
              rows={2}
              value={brief.audience}
              onChange={(event) => updateBrief('audience', event.target.value)}
              placeholder="Público e necessidades que o produto atende."
              className={fieldClassName}
            />
          </label>

          <label className="block space-y-1.5 text-xs font-bold text-gray-300">
            Benefícios e diferenciais confirmados <span className="text-rose-400">*</span>
            <textarea
              required
              rows={4}
              value={brief.benefits}
              onChange={(event) => updateBrief('benefits', event.target.value)}
              placeholder="Liste somente benefícios que você pode comprovar e explicar."
              className={fieldClassName}
            />
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs font-bold text-gray-300">
              O que está incluído e como é a entrega?
              <textarea
                rows={3}
                value={brief.delivery}
                onChange={(event) => updateBrief('delivery', event.target.value)}
                placeholder="Conteúdo, formato, prazo e forma de acesso."
                className={fieldClassName}
              />
            </label>
            <label className="space-y-1.5 text-xs font-bold text-gray-300">
              Garantia e limitações
              <textarea
                rows={3}
                value={brief.guarantee}
                onChange={(event) => updateBrief('guarantee', event.target.value)}
                placeholder="Informe os termos exatos ou deixe em branco."
                className={fieldClassName}
              />
            </label>
          </div>

          <label className="block space-y-1.5 text-xs font-bold text-gray-300">
            Estilo da conversa
            <input
              value={brief.tone}
              onChange={(event) => updateBrief('tone', event.target.value)}
              placeholder="Ex.: acolhedor e direto, com frases curtas e sem pressão."
              className={fieldClassName}
            />
            <span className="block font-normal text-gray-500">
              Define como a IA escreve as respostas em texto; não gera nem envia áudio.
            </span>
          </label>

          {error && (
            <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-800 bg-rose-950/40 p-3 text-xs text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex flex-col-reverse items-start justify-between gap-3 pt-1 sm:flex-row sm:items-center">
            <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-gray-500">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00FF00]" />
              O gerador não acessa links nem ativa configurações. Confira tudo antes de usar.
            </p>
            <button
              type="submit"
              disabled={loading}
              className="flex items-center gap-2 rounded-xl bg-[#00FF00] px-5 py-3 text-sm font-black uppercase tracking-wider text-black shadow-[0_0_15px_rgba(0,255,0,0.3)] transition-all hover:bg-[#1aff1a] disabled:pointer-events-none disabled:opacity-60"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {loading ? 'Gerando...' : 'Gerar materiais'}
            </button>
          </div>
        </form>

        {result && (
          <section aria-label="Materiais gerados" className="space-y-4">
            <div className="rounded-2xl border border-[#00FF00]/30 bg-[#0c0c0c] p-5 shadow-[0_0_20px_rgba(0,255,0,0.08)]">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-black uppercase tracking-wide text-white">Sugestão de copy</h3>
                <button
                  type="button"
                  onClick={() => void handleCopy(result.copySuggestion, 'copy')}
                  className="flex items-center gap-1.5 rounded-lg border border-[#00FF00]/40 px-3 py-2 text-xs font-bold text-[#00FF00] hover:bg-[#00FF00]/10"
                >
                  {copied === 'copy' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied === 'copy' ? 'Copiado' : 'Copiar copy'}
                </button>
              </div>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-200">{result.copySuggestion}</p>
            </div>

            <div className="rounded-2xl border border-[#1f1f1f] bg-[#0c0c0c] p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-black uppercase tracking-wide text-white">System Prompt</h3>
                  <p className="mt-1 text-xs text-gray-500">Revise e cole manualmente em Configurar Agente.</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopy(result.systemPrompt, 'prompt')}
                  className="flex items-center gap-1.5 rounded-lg border border-[#00FF00]/40 px-3 py-2 text-xs font-bold text-[#00FF00] hover:bg-[#00FF00]/10"
                >
                  {copied === 'prompt' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied === 'prompt' ? 'Copiado' : 'Copiar System Prompt'}
                </button>
              </div>
              <pre className="max-h-[28rem] overflow-auto whitespace-pre-wrap rounded-xl border border-[#222] bg-black p-4 font-sans text-xs leading-relaxed text-gray-300">
                {result.systemPrompt}
              </pre>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};

export default SmartGenerator;
