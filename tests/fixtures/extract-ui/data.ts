export interface Order {
  id: string;
  total: number;
}

export async function getOrders(): Promise<Order[]> {
  return [{ id: 'a1', total: 12 }];
}
