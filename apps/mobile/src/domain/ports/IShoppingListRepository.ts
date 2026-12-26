import { ShoppingListItem } from "@notacerta/shared";

export interface IShoppingListRepository {
  init(): Promise<void>;
  getAll(): Promise<ShoppingListItem[]>;
  add(item: ShoppingListItem): Promise<void>;
  toggle(itemId: string, checked: boolean): Promise<void>;
  remove(itemId: string): Promise<void>;
}
