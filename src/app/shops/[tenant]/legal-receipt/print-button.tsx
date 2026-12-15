'use client';

export function PrintReceiptButton() {
  return <button type="button" className="receipt-controls" onClick={() => window.print()}>Печать квитанции</button>;
}
