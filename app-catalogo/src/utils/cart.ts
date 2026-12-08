import { ProdutoCatalogo } from '../types';

export function getVariantLabel(produto: ProdutoCatalogo): string | null {
  const label = (
    produto.selectedVariant?.medida ||
    produto.selectedVariant?.sku_sufixo ||
    ''
  ).trim();
  return label || null;
}

export function getCartItemKey(produto: ProdutoCatalogo): string {
  if (produto.selectedVariant) {
    const variantKey =
      produto.selectedVariant.id ||
      produto.selectedVariant.medida ||
      produto.selectedVariant.sku_sufixo ||
      'variant';
    return `${produto.id}::${variantKey}`;
  }
  return produto.id;
}

export function getEffectiveItemStock(
  produto: ProdutoCatalogo,
  fallback = 0
): number {
  if (
    produto.selectedVariant &&
    Array.isArray(produto.variantes) &&
    produto.variantes.some((v) => Number(v.estoque) > 0)
  ) {
    return Number(produto.selectedVariant.estoque) || 0;
  }
  return produto.quantity ?? fallback;
}
