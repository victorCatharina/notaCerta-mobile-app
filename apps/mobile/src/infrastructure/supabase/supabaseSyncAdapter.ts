import {
  AvailablePeriod,
  extractYearMonthFromIso,
  Receipt,
  ReceiptItem,
  ShoppingListItem,
  Store,
} from "@notacerta/shared";
import { supabase } from "./client";

/**
 * Syncs locally confirmed receipts and shopping list items to Supabase Postgres under RLS.
 */
export class SupabaseSyncAdapter {
  async syncReceipt(
    userId: string,
    store: Store,
    receipt: Receipt,
    items: ReceiptItem[]
  ): Promise<void> {
    const { data: storeRow, error: storeErr } = await supabase
      .from("stores")
      .upsert(
        {
          user_id: userId,
          cnpj: store.cnpj,
          name: store.name,
          short_name: store.shortName,
        },
        { onConflict: "user_id,cnpj" }
      )
      .select("id")
      .single();

    if (storeErr || !storeRow) {
      throw new Error(storeErr?.message ?? "Erro ao sincronizar estabelecimento.");
    }

    const { data: receiptRow, error: recErr } = await supabase
      .from("receipts")
      .upsert(
        {
          user_id: userId,
          store_id: storeRow.id,
          access_key: receipt.accessKey,
          purchased_at: receipt.purchasedAt,
          purchased_year_month: extractYearMonthFromIso(receipt.purchasedAt),
          subtotal_amount: receipt.subtotalAmount,
          discount_amount: receipt.discountAmount,
          total_amount: receipt.totalAmount,
          item_count: receipt.itemCount,
          source: receipt.source,
          extraction_mode: receipt.extractionMode,
        },
        { onConflict: "user_id,access_key" }
      )
      .select("id")
      .single();

    if (recErr || !receiptRow) {
      throw new Error(recErr?.message ?? "Erro ao sincronizar nota fiscal.");
    }

    const { error: delErr } = await supabase
      .from("receipt_items")
      .delete()
      .eq("receipt_id", receiptRow.id);
    if (delErr) {
      throw new Error(delErr.message);
    }

    if (items.length > 0) {
      const { error: itemsErr } = await supabase.from("receipt_items").insert(
        items.map((it) => ({
          user_id: userId,
          receipt_id: receiptRow.id,
          raw_name: it.rawName,
          clean_name: it.cleanName,
          normalized_name: it.normalizedName,
          canonical_key: it.canonicalKey,
          canonical_display_name: it.canonicalDisplayName,
          category: it.category,
          quantity: it.quantity,
          unit: it.unit,
          unit_price: it.unitPrice,
          total_price: it.totalPrice,
          line_index: it.lineIndex,
        }))
      );
      if (itemsErr) throw new Error(itemsErr.message);
    }
  }

  async getAvailablePeriods(): Promise<AvailablePeriod[]> {
    const { data, error } = await supabase.rpc("get_available_receipt_periods");
    if (error) {
      throw new Error(error.message);
    }
    const rows = (data ?? []) as Array<{
      year_month: string;
      year: number;
      month: number;
      receipt_count: number;
      total_amount: number | string;
    }>;
    return rows.map((row) => ({
      yearMonth: row.year_month,
      year: Number(row.year),
      month: Number(row.month),
      receiptCount: Number(row.receipt_count),
      totalAmount: Number(row.total_amount),
    }));
  }

  async syncShoppingItem(userId: string, item: ShoppingListItem): Promise<void> {
    const { error } = await supabase.from("shopping_list_items").insert({
      user_id: userId,
      canonical_key: item.canonicalKey,
      label: item.label,
      quantity: item.quantity,
      unit: item.unit,
      checked: item.checked,
    });
    if (error) {
      throw new Error(error.message);
    }
  }
}
