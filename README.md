# 🛡️ X1 GHOST • Plataforma de Conversão Extrema no WhatsApp

Plataforma stealth de funis conversacionais de alta conversão que simulam a interface do WhatsApp no navegador. Projetada para vendas de infoprodutos no Brasil e no exterior, com inteligência artificial integrada pelo **Google Gemini**, checkout nativo da **Kirvano** e suporte multi-idioma automático.

![X1 GHOST Logo](public/logo.png)

---

## ⚡ Identidade Visual
* **Nome:** X1 GHOST
* **Cores:** Preto Absoluto (`#000000`) & Verde Neon (`#00FF00`)
* **Logo:** Escudo 3D com Balão de Mensagem X1 GHOST

---

## 🚀 Como Rodar o Projeto

```bash
# Instalar dependências
npm install

# Rodar Frontend (Porta 3000)
npm run dev

# Rodar Backend Gemini & Kirvano Webhook (Porta 5000)
npm run server

# Compilar para Produção
npm run build
```

---

## 🧠 Integração com Google Gemini AI

* **X1 Chat Conversacional:** Atendente virtual treinado para conversão no WhatsApp via modelo Flash com chave protegida em `.env` (`GOOGLE_API_KEY`).
* **Engenharia Reversa de Funis:** Decodifica a copy e oferta de qualquer site concorrente e gera automaticamente a esteira do WhatsApp nos 3 idiomas (**PT, EN, ES**).
* **Vercel Ready:** Endpoints serverless em `/api/chat.js` e `/api/reverse-engineer.js` prontos para deploy na Vercel com proteção total da API Key.

---

## 💳 Integração Kirvano

* Checkout embutido com pré-preenchimento automático de dados.
* Preservação total de parâmetros de tráfego pago (`utm_source`, `utm_campaign`, etc.).
* Webhook automático para liberação de acesso imediata e disparo de `Purchase` no Meta Pixel e TikTok.
