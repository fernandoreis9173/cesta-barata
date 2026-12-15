import { normalizar } from '../util/texto';

/**
 * Transforma o nome de um produto em um "conceito" comparável, para reconhecer sinônimos:
 *   "Picanha", "Picanha bovina", "Carne bovina picanha"  -> picanha | bovina
 *   "Picanha suína"                                       -> picanha | suina   (outro produto)
 *   "Contra filé bovino", "Carne bovina contrafilé"       -> contrafile | bovina
 *
 * Regras (determinísticas, sem IA):
 * 1. Espécie (bovina, suína, frango, peru, ovina, peixe) sai do nome e vira um campo à parte.
 * 2. Cortes que, sem espécie escrita, são sempre de boi (picanha, maminha...) recebem "bovina".
 *    Cortes que existem em mais de uma espécie (bisteca, costela, peito, lombo) ficam sem espécie
 *    quando ela não está escrita, e aí casam com qualquer uma.
 * 3. Palavras que não mudam o produto (carne, bife, resfriado, tipo...) são ignoradas.
 */
export interface Conceito {
  /** Palavras que identificam o produto, em ordem alfabética. */
  nucleo: string[];
  especie: Especie | null;
  /** Igual para sinônimos: "picanha|bovina". */
  chave: string;
}

export type Especie = 'bovina' | 'suina' | 'frango' | 'peru' | 'ovina' | 'peixe';

const ESPECIES: Record<string, Especie> = {
  bovina: 'bovina', bovino: 'bovina', boi: 'bovina', vaca: 'bovina', novilho: 'bovina', novilha: 'bovina',
  suina: 'suina', suino: 'suina', porco: 'suina', porca: 'suina', leitao: 'suina',
  frango: 'frango', galinha: 'frango', galeto: 'frango',
  peru: 'peru',
  ovina: 'ovina', ovino: 'ovina', cordeiro: 'ovina', carneiro: 'ovina',
  peixe: 'peixe',
};

/** Cortes que, sem espécie escrita, são de boi no varejo brasileiro. */
const CORTES_BOVINOS = new Set([
  'picanha', 'maminha', 'alcatra', 'contrafile', 'capafile', 'fraldinha', 'fraldao', 'cupim', 'acem', 'patinho',
  'musculo', 'coxao', 'lagarto', 'ossobuco', 'agulha', 'chuleta', 'mignon', 'miolo', 'ancho', 'paleta', 'cha',
  'rabo', 'mocoto', 'figado', 'dobradinha', 'bucho', 'charque', 'cupim',
]);

/** Palavras que não distinguem um produto de outro. */
const RUIDO = new Set([
  'carne', 'carnes', 'corte', 'cortes', 'tipo', 'bife', 'bifes', 'resfriado', 'resfriada', 'congelado', 'congelada',
  'fresco', 'fresca', 'kg', 'g', 'un', 'unidade', 'peca', 'pedaco', 'pedacos', 'inteiro', 'inteira', 'especial',
  'premium', 'extra', 'selecionado', 'selecionada', 'nobre', 'oferta', 'promocao', 'iqf', 'zip', 'bandeja',
  'de', 'da', 'do', 'das', 'dos', 'e', 'com', 'para', 'a', 'o', 'em', 'na', 'no', 'ao',
]);

/** Grafias diferentes da mesma palavra. */
const GRAFIAS: Record<string, string> = {
  salcicha: 'salsicha', salchicha: 'salsicha',
  linguica: 'linguica', lingui: 'linguica',
  muzzarela: 'mussarela', mucarela: 'mussarela', mozarela: 'mussarela', mozzarella: 'mussarela', muzarela: 'mussarela',
  hotdog: 'hotdog',
  c: 'com', s: 'sem', p: 'para',
  file: 'file', fil: 'file',
};

/** Pares de palavras que formam um nome só. */
const JUNCOES: [string, string, string][] = [
  ['contra', 'file', 'contrafile'],
  ['capa', 'file', 'capafile'],
  ['hot', 'dog', 'hotdog'],
  ['sem', 'osso', 'semosso'],
  ['com', 'osso', 'comosso'],
  ['file', 'mignon', 'mignon'],
];

/** Palavras que trazem outra junto: "Calabresa" é "Linguiça calabresa". */
const IMPLICA: Record<string, string> = {
  calabresa: 'linguica',
  toscana: 'linguica',
};

function singular(p: string): string {
  if (p.length > 4 && p.endsWith('oes')) return p.slice(0, -3) + 'ao';
  if (p.length > 3 && p.endsWith('s') && !p.endsWith('ss')) return p.slice(0, -1);
  return p;
}

export function conceitoDe(nome: string): Conceito {
  let palavras = normalizar(nome)
    .split(' ')
    .filter(Boolean)
    .map((p) => GRAFIAS[p] ?? singular(p));

  for (const [a, b, junto] of JUNCOES) {
    const unidas: string[] = [];
    for (let i = 0; i < palavras.length; i++) {
      if (palavras[i] === a && palavras[i + 1] === b) {
        unidas.push(junto);
        i++;
      } else {
        unidas.push(palavras[i]);
      }
    }
    palavras = unidas;
  }

  let especie: Especie | null = null;
  const nucleo = new Set<string>();
  for (const p of palavras) {
    if (ESPECIES[p]) {
      especie ??= ESPECIES[p];
      continue;
    }
    if (RUIDO.has(p)) continue;
    nucleo.add(p);
    if (IMPLICA[p]) nucleo.add(IMPLICA[p]);
  }

  if (!especie && [...nucleo].some((p) => CORTES_BOVINOS.has(p))) especie = 'bovina';
  // "Frango congelado", "Carne suína": sem nada além da espécie, a própria espécie é o produto.
  if (nucleo.size === 0 && especie) nucleo.add(especie);

  const lista = [...nucleo].sort();
  return { nucleo: lista, especie, chave: `${lista.join(' ')}|${especie ?? ''}` };
}

/**
 * O que a pessoa pediu (termo) casa com o produto da oferta?
 * Todas as palavras do termo precisam estar no produto, e a espécie precisa bater quando o termo tem uma.
 * Ex.: "picanha" (bovina) casa com "Picanha bovina", não com "Picanha suína";
 *      "linguiça" (sem espécie) casa com "Linguiça calabresa" e "Linguiça de frango".
 */
export function casa(termo: Conceito, produto: Conceito): boolean {
  // Termo com espécie ("bisteca suína", ou "picanha", que é bovina) exige a mesma espécie no produto.
  if (termo.especie && produto.especie !== termo.especie) return false;
  return termo.nucleo.every((p) => produto.nucleo.includes(p));
}

/**
 * Mesmo produto, sem nada a mais: "Ossobuco" é exato para "ossobuco"; "Peito com ossobuco" não.
 * "linguiça" (sem espécie) não é exato para "Linguiça de frango": aí vale qualquer linguiça.
 */
export function exato(termo: Conceito, produto: Conceito): boolean {
  return casa(termo, produto) && produto.nucleo.length === termo.nucleo.length && produto.especie === termo.especie;
}

/** Quanto mais palavras e com espécie, mais específico: é atendido primeiro na hora de distribuir as ofertas. */
export function especificidade(c: Conceito): number {
  return c.nucleo.length * 2 + (c.especie ? 1 : 0);
}
