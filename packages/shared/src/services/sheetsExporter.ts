import { Receipt, ReceiptItem, Store } from "../domain/entities";

export const COMPRAS_MERCADO_HEADERS = [
  "Data da compra",
  "Estabelecimento",
  "CNPJ",
  "Item",
  "Categoria",
  "Quantidade",
  "Unidade",
  "Valor Unitário",
  "Valor Total",
  "Chave de Acesso",
] as const;

function formatPtBrDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function formatPtBrCurrency(value: number): string {
  return `R$ ${value.toFixed(2).replace(".", ",")}`;
}

function formatPtBrNumber(value: number): string {
  return String(value).replace(".", ",");
}

export function formatItemsToComprasMercadoRows(
  receipts: Receipt[],
  items: ReceiptItem[],
  stores: Store[]
): string[][] {
  const receiptMap = new Map(receipts.map((r) => [r.id, r]));
  const storeMap = new Map(stores.map((s) => [s.id, s]));

  const rows: string[][] = [[...COMPRAS_MERCADO_HEADERS]];
  const sortedItems = [...items].sort((a, b) => a.lineIndex - b.lineIndex);

  for (const item of sortedItems) {
    const receipt = receiptMap.get(item.receiptId);
    const store = receipt ? storeMap.get(receipt.storeId) : undefined;
    rows.push([
      receipt ? formatPtBrDateTime(receipt.purchasedAt) : "",
      store?.name ?? "",
      store?.cnpj ?? "",
      item.cleanName || item.rawName,
      item.category,
      formatPtBrNumber(item.quantity),
      item.unit,
      formatPtBrCurrency(item.unitPrice),
      formatPtBrCurrency(item.totalPrice),
      receipt?.accessKey ?? "",
    ]);
  }

  return rows;
}

function escapeCsvCell(cell: string): string {
  if (/[",\n\r]/.test(cell)) {
    return `"${cell.replace(/"/g, '""')}"`;
  }
  return cell;
}

export function toComprasMercadoCsv(
  receipts: Receipt[],
  items: ReceiptItem[],
  stores: Store[]
): string {
  const matrix = formatItemsToComprasMercadoRows(receipts, items, stores);
  return matrix.map((row) => row.map(escapeCsvCell).join(",")).join("\n");
}
