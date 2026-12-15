const FATORES: Record<string, [base: string, divisor: number]> = {
  kg: ['kg', 1],
  g: ['kg', 1000],
  L: ['L', 1],
  ml: ['L', 1000],
  un: ['un', 1],
};

/**
 * Converte para preço por kg, por litro ou por unidade, para comparar
 * embalagens diferentes (bandeja de 500 g x preço por kg, por exemplo).
 */
export function precoPorUnidade(
  preco: number,
  quantidade: number | null,
  unidade: string | null,
): { unidadeBase: string; valor: number } | null {
  if (!unidade || !quantidade || quantidade <= 0 || !FATORES[unidade]) return null;
  const [unidadeBase, divisor] = FATORES[unidade];
  const valor = preco / (quantidade / divisor);
  return { unidadeBase, valor: Math.round(valor * 100) / 100 };
}
