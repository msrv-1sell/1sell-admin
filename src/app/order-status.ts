const orderStatusLabels: Record<string, string> = {
  new: 'Новый', paid: 'Оплачен', packed: 'Упакован', shipped: 'Отправлен', delivered: 'Доставлен', cancelled: 'Отменён',
  processing: 'На сборке', ready_for_pickup: 'В пункте выдачи', partially_returned: 'Частично возвращён',
  returned: 'Возвращён',
};

export function orderStatusLabel(status: string) {
  return Object.hasOwn(orderStatusLabels, status) ? orderStatusLabels[status] : status;
}
