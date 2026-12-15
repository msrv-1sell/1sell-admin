import type { ReactNode } from 'react';
import { SellerLegalLinks } from '../seller-legal-links';

export default function ShopsLayout({ children }: { children: ReactNode }) {
  return <>{children}<SellerLegalLinks footer /></>;
}
