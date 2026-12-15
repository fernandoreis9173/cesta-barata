import { Injectable, Logger } from '@nestjs/common';
import Anthropic from '@anthropic-ai/sdk';

export interface OfertaLida {
  produto: string;
  marca: string | null;
  quantidade: number | null;
  unidade: 'kg' | 'g' | 'L' | 'ml' | 'un' | null;
  preco: number;
  condicao: string | null;
  validade: string | null; // AAAA-MM-DD
  confianca: number; // 0 a 1
}

export interface ResultadoLeitura {
  supermercadoDetectado: string | null;
  validadeGeral: string | null;
  ofertas: OfertaLida[];
}

const INSTRUCOES = `Você lê imagens de ofertas de supermercados brasileiros: encartes, posts e stories do Instagram.
Registre cada produto que tenha preço legível, usando a ferramenta registrar_ofertas.

Nome do produto ("produto") — sempre padronizado, porque é usado para comparar preços entre supermercados:
- Escreva o tipo ou corte primeiro e a espécie depois: "Carne bovina picanha", "Picanha de boi" e "PICANHA BOV." viram
  "Picanha bovina"; "Peito de frango"; "Picanha suína"; "Bisteca suína".
- Em carnes, sempre diga a espécie (bovina, suína, frango, peru, ovina ou peixe) quando ela aparecer ou for óbvia pela
  imagem. Nunca troque a espécie: picanha suína não é picanha bovina.
- Escreva por extenso, sem abreviações: "c/" vira "com", "s/" vira "sem", "p/" vira "para", "bov." vira "bovina".
- Mantenha o que muda o produto (com osso, sem osso, moída, temperada, defumada, coxão mole x coxão duro) e tire o que
  não muda (resfriada, peça, kg, "especial", "oferta").
- Marca vai só em "marca", nunca no nome. Ex.: "Linguiça calabresa Seara" -> produto "Linguiça calabresa", marca "Seara".
- Use o singular e um nome comum de mercado: "Salsicha hot dog", "Linguiça calabresa", "Contrafilé bovino", "Frango inteiro".

Regras:
- Não invente nada. Se o preço ou o nome estiver ilegível ou cortado, ignore o item ou dê confiança baixa.
- Preço em reais como número: "R$ 39,90" vira 39.9. Se houver "de R$ X por R$ Y", use Y.
- Preço por quilo ("R$ 39,90 o kg", "kg"): quantidade 1 e unidade "kg".
- Embalagem com peso ou volume ("pacote 500 g", "garrafa 2 L"): quantidade e unidade da embalagem.
- Itens vendidos por unidade sem peso informado: quantidade 1 e unidade "un".
- Coloque em "condicao" qualquer exigência para o preço: só no app, cartão ou clube da loja, leve X pague Y, a partir de N unidades, limite por cliente.
- Datas no formato AAAA-MM-DD. Se o ano não aparecer, use o ano da data de hoje informada.
- "validade_geral" é a validade que vale para a imagem inteira; "validade" é a de um item específico.
- "supermercado_detectado": nome comercial do supermercado como aparece no logo, no cabeçalho do encarte ou no nome do perfil
  (ex.: "Baratão da Carne", "Atacadão"). Não use textos genéricos como "Ofertas", "Supermercado" ou "Encarte" sozinhos,
  nem nomes de marcas de produtos. Se não houver nome de supermercado visível, null.
- Confiança: 0.9 ou mais quando tudo está nítido; abaixo de 0.7 quando houver dúvida em nome, preço ou unidade.`;

const FERRAMENTA: Anthropic.Tool = {
  name: 'registrar_ofertas',
  description: 'Registra as ofertas lidas na imagem.',
  input_schema: {
    type: 'object',
    properties: {
      supermercado_detectado: { type: ['string', 'null'] },
      validade_geral: { type: ['string', 'null'], description: 'AAAA-MM-DD' },
      produtos: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            produto: { type: 'string', description: 'Nome padronizado: corte/tipo + espécie, sem marca nem abreviação. Ex.: "Picanha bovina", "Picanha suína", "Linguiça calabresa"' },
            marca: { type: ['string', 'null'] },
            quantidade: { type: ['number', 'null'] },
            unidade: { type: ['string', 'null'], enum: ['kg', 'g', 'L', 'ml', 'un', null] },
            preco: { type: 'number' },
            condicao: { type: ['string', 'null'] },
            validade: { type: ['string', 'null'], description: 'AAAA-MM-DD' },
            confianca: { type: 'number' },
          },
          required: ['produto', 'marca', 'quantidade', 'unidade', 'preco', 'condicao', 'validade', 'confianca'],
        },
      },
    },
    required: ['supermercado_detectado', 'validade_geral', 'produtos'],
  },
};

/** O mesmo formato da ferramenta acima, no dialeto de "responseSchema" do Gemini (subconjunto do OpenAPI). */
const ESQUEMA_GEMINI = {
  type: 'object',
  properties: {
    supermercado_detectado: { type: 'string', nullable: true },
    validade_geral: { type: 'string', nullable: true, description: 'AAAA-MM-DD' },
    produtos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          produto: { type: 'string', description: 'Nome padronizado: corte/tipo + espécie, sem marca nem abreviação. Ex.: "Picanha bovina", "Picanha suína", "Linguiça calabresa"' },
          marca: { type: 'string', nullable: true },
          quantidade: { type: 'number', nullable: true },
          unidade: { type: 'string', nullable: true, description: 'Um destes: kg, g, L, ml, un' },
          preco: { type: 'number' },
          condicao: { type: 'string', nullable: true },
          validade: { type: 'string', nullable: true, description: 'AAAA-MM-DD' },
          confianca: { type: 'number', description: 'De 0 a 1' },
        },
        required: ['produto', 'marca', 'quantidade', 'unidade', 'preco', 'condicao', 'validade', 'confianca'],
      },
    },
  },
  required: ['supermercado_detectado', 'validade_geral', 'produtos'],
};

type Provedor = 'anthropic' | 'gemini' | 'simulado';

/** Falha passageira do Gemini (sobrecarga ou limite): vale tentar outro modelo ou de novo mais tarde. */
class ErroTemporarioGemini extends Error {
  constructor(motivo: string) {
    super(`Gemini: ${motivo}`);
  }
}

/**
 * IA_PROVEDOR escolhe quem lê as imagens. Sem ele, usa a primeira chave preenchida
 * (Anthropic, depois Gemini) e, se não houver nenhuma, o modo simulado.
 */
function escolherProvedor(): Provedor {
  const pedido = process.env.IA_PROVEDOR?.trim().toLowerCase();
  if (pedido === 'anthropic' || pedido === 'gemini' || pedido === 'simulado') return pedido;
  if (process.env.ANTHROPIC_API_KEY?.trim()) return 'anthropic';
  if (process.env.GEMINI_API_KEY?.trim()) return 'gemini';
  return 'simulado';
}

@Injectable()
export class LeitorOfertasService {
  private readonly log = new Logger(LeitorOfertasService.name);
  private readonly provedor = escolherProvedor();
  private readonly modeloClaude = process.env.CLAUDE_MODEL?.trim() || 'claude-sonnet-5-5';
  /** Lista separada por vírgula: se um modelo estiver sobrecarregado, tenta o próximo. */
  private readonly modelosGemini = (process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash,gemini-3.5-flash-lite')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  private cliente?: Anthropic;

  constructor() {
    if (this.provedor === 'simulado') {
      this.log.warn('Modo simulado: a IA não será chamada e as ofertas lidas serão sempre de exemplo.');
    } else {
      const modelo = this.provedor === 'gemini' ? this.modelosGemini.join(' → ') : this.modeloClaude;
      this.log.log(`Leitura de ofertas com ${this.provedor} (${modelo}).`);
    }
    if (this.provedor === 'gemini' && !process.env.GEMINI_API_KEY?.trim()) {
      this.log.error('IA_PROVEDOR=gemini, mas GEMINI_API_KEY está vazia. Crie a chave em https://aistudio.google.com/apikey');
    }
  }

  async ler(imagemJpeg: Buffer, contexto: { hoje: string; mercado?: string }): Promise<ResultadoLeitura> {
    const pedido =
      `Data de hoje: ${contexto.hoje}. ` +
      (contexto.mercado
        ? `A imagem é do supermercado ${contexto.mercado}.`
        : 'Identifique o supermercado, se o nome ou o logo estiver visível.');

    switch (this.provedor) {
      case 'simulado':
        return leituraSimulada(contexto.hoje);
      case 'gemini':
        return this.lerComGemini(imagemJpeg, pedido);
      default:
        return this.lerComClaude(imagemJpeg, pedido);
    }
  }

  private async lerComGemini(imagemJpeg: Buffer, pedido: string): Promise<ResultadoLeitura> {
    let ultimoErro: unknown;
    for (const modelo of this.modelosGemini) {
      try {
        return await this.chamarGemini(modelo, imagemJpeg, pedido);
      } catch (erro) {
        ultimoErro = erro;
        // Só vale tentar outro modelo quando o problema é do serviço (sobrecarga, limite, demora), não da chave ou do pedido.
        const temporario = erro instanceof ErroTemporarioGemini || (erro instanceof Error && erro.name === 'TimeoutError');
        if (!temporario) throw erro;
        this.log.warn(`Gemini ${modelo} indisponível agora (${(erro as Error).message.slice(0, 120)}). Tentando o próximo modelo.`);
      }
    }
    throw ultimoErro;
  }

  private async chamarGemini(modelo: string, imagemJpeg: Buffer, pedido: string): Promise<ResultadoLeitura> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent`;
    const resposta = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY ?? '' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: INSTRUCOES.replace('usando a ferramenta registrar_ofertas', 'no JSON de resposta') }] },
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: 'image/jpeg', data: imagemJpeg.toString('base64') } },
              { text: `${pedido} Coloque cada produto em "produtos".` },
            ],
          },
        ],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 16384,
          responseMimeType: 'application/json',
          responseSchema: ESQUEMA_GEMINI,
        },
      }),
      signal: AbortSignal.timeout(150_000),
    });

    const corpo: any = await resposta.json().catch(() => null);
    if (!resposta.ok) {
      const detalhe = corpo?.error?.message ?? resposta.statusText;
      if (resposta.status === 429) {
        throw new ErroTemporarioGemini(`limite do plano gratuito atingido (${detalhe})`);
      }
      if (resposta.status === 503 || resposta.status === 500) {
        throw new ErroTemporarioGemini(`serviço sobrecarregado (${detalhe})`);
      }
      throw new Error(`Gemini ${modelo} respondeu ${resposta.status}: ${detalhe}`);
    }

    const candidato = corpo?.candidates?.[0];
    if (!candidato) {
      throw new Error(`Gemini não devolveu resposta${corpo?.promptFeedback?.blockReason ? ` (bloqueio: ${corpo.promptFeedback.blockReason})` : ''}.`);
    }
    if (candidato.finishReason === 'MAX_TOKENS') {
      this.log.warn('Resposta cortada por limite de tokens; a lista de ofertas pode estar incompleta.');
    }
    const texto = (candidato.content?.parts ?? [])
      .filter((p: any) => typeof p.text === 'string' && !p.thought)
      .map((p: any) => p.text)
      .join('');
    try {
      return validar(JSON.parse(texto));
    } catch {
      throw new Error(`Gemini devolveu um JSON inválido (motivo de término: ${candidato.finishReason ?? 'desconhecido'}).`);
    }
  }

  private async lerComClaude(imagemJpeg: Buffer, pedido: string): Promise<ResultadoLeitura> {
    this.cliente ??= new Anthropic(); // lê ANTHROPIC_API_KEY do ambiente

    const resposta = await this.cliente.messages.create({
      model: this.modeloClaude,
      max_tokens: 8000,
      system: INSTRUCOES,
      tools: [FERRAMENTA],
      tool_choice: { type: 'tool', name: FERRAMENTA.name },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imagemJpeg.toString('base64') } },
            { type: 'text', text: pedido },
          ],
        },
      ],
    });

    if (resposta.stop_reason === 'max_tokens') {
      this.log.warn('Resposta cortada por limite de tokens; a lista de ofertas pode estar incompleta.');
    }
    const bloco = resposta.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    if (!bloco) throw new Error('A IA não devolveu as ofertas.');
    return validar(bloco.input);
  }
}

/** Resposta fixa no mesmo formato da IA, para testar o fluxo inteiro sem gastar créditos. */
async function leituraSimulada(hoje: string): Promise<ResultadoLeitura> {
  await new Promise((r) => setTimeout(r, 1500)); // imita o tempo de resposta da IA
  const validade = new Date(`${hoje}T12:00:00`);
  validade.setDate(validade.getDate() + 7);
  return validar({
    supermercado_detectado: null,
    validade_geral: validade.toISOString().slice(0, 10),
    produtos: [
      { produto: '[SIMULADO] Patinho bovino', marca: null, quantidade: 1, unidade: 'kg', preco: 39.9, condicao: null, validade: null, confianca: 0.95 },
      { produto: '[SIMULADO] Arroz branco tipo 1', marca: 'Marca Exemplo', quantidade: 5, unidade: 'kg', preco: 24.9, condicao: 'Só no app', validade: null, confianca: 0.92 },
      { produto: '[SIMULADO] Leite integral', marca: 'Marca Exemplo', quantidade: 1, unidade: 'L', preco: 4.79, condicao: 'Limite de 6 por cliente', validade: null, confianca: 0.9 },
      { produto: '[SIMULADO] Café torrado e moído', marca: 'Marca Exemplo', quantidade: 500, unidade: 'g', preco: 17.98, condicao: null, validade: null, confianca: 0.6 },
    ],
  });
}

/** Nunca confie cegamente no JSON da IA: limpa e descarta o que não faz sentido. */
function validar(entrada: unknown): ResultadoLeitura {
  const dados = (entrada ?? {}) as Record<string, any>;
  const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const data = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const unidades = new Set(['kg', 'g', 'L', 'ml', 'un']);

  const ofertas: OfertaLida[] = (Array.isArray(dados.produtos) ? dados.produtos : []).flatMap((p: any) => {
    const produto = texto(p?.produto);
    const preco = Number(p?.preco);
    if (!produto || !Number.isFinite(preco) || preco <= 0) return [];
    const quantidade = Number(p.quantidade);
    return [{
      produto,
      marca: texto(p.marca),
      quantidade: Number.isFinite(quantidade) && quantidade > 0 ? quantidade : null,
      unidade: unidades.has(p.unidade) ? p.unidade : null,
      preco: Math.round(preco * 100) / 100,
      condicao: texto(p.condicao),
      validade: data(p.validade),
      confianca: Math.min(1, Math.max(0, Number(p.confianca) || 0)),
    }];
  });

  return {
    supermercadoDetectado: texto(dados.supermercado_detectado),
    validadeGeral: data(dados.validade_geral),
    ofertas,
  };
}
