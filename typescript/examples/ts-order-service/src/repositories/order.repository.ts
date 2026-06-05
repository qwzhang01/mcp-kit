/**
 * OrderRepository: in-memory order store (simulates a database).
 */

export type OrderStatus = "PAID" | "PENDING" | "CANCELLED";

export interface Order {
  id: string;
  customerId: string;
  status: OrderStatus;
  amount: number;
  createdAt: string;
}

export class OrderRepository {
  private readonly orders = new Map<string, Order>([
    [
      "O1234567890",
      {
        id: "O1234567890",
        customerId: "C001",
        status: "PAID",
        amount: 99.99,
        createdAt: "2024-01-15T10:00:00Z",
      },
    ],
    [
      "O9876543210",
      {
        id: "O9876543210",
        customerId: "C002",
        status: "PENDING",
        amount: 149.5,
        createdAt: "2024-01-16T14:30:00Z",
      },
    ],
    [
      "O5555555555",
      {
        id: "O5555555555",
        customerId: "C001",
        status: "CANCELLED",
        amount: 29.99,
        createdAt: "2024-01-17T09:15:00Z",
      },
    ],
  ]);

  findById(id: string): Order | null {
    return this.orders.get(id) ?? null;
  }

  findAll(status?: OrderStatus): Order[] {
    const all = Array.from(this.orders.values());
    if (status) {
      return all.filter((o) => o.status === status);
    }
    return all;
  }

  save(order: Order): void {
    this.orders.set(order.id, order);
  }
}
