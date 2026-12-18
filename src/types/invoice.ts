export type AllowedUnit = 'KG' | 'BTG' | 'LBR' | 'BOX' | 'PCS';

export type PriceTierCode = '' | 'AUTO' | '5' | '10' | '20' | '40' | 'TB';

export interface TierPriceMap {
  '5'?: string;
  '10'?: string;
  '20'?: string;
  '40'?: string;
}

export interface BasicFormula {
  extra: number;
  weight: number;
}

export interface BasicBesiRule {
  id: string;
  name: string;
  rumusTambahan: number;
  berat: number;
}

export interface CatalogProduct {
  id: string;
  name: string;
  unit: string;
  defaultPrice?: string;
  tierPrices?: TierPriceMap;
  isPpn?: boolean;
  ppnDefaultPrice?: string;
  ppnTierPrices?: TierPriceMap;
  basicFormula?: BasicFormula;
}

export interface InvoiceItem {
  id: string;
  name: string;
  unit: string;
  qty: string;
  price: string;
  manualPrice?: string;
  tierPrices?: TierPriceMap;
  isManualPrice?: boolean;
  delivered?: boolean;
}

export interface AttentionLine {
  id: string;
  prefix: string;
  boldPart: string;
  suffix: string;
}

export interface InvoiceDisplayOptions {
  showRowDividers: boolean;
  showInvoiceNumber: boolean;
}

export interface InvoiceData {
  id: string;
  documentTitle: string;
  invoiceNumber: string;
  dateText: string;
  district: string;
  city?: string;
  creatorColor?: string;
  recipientHeading: string;
  recipientDetails: string;
  priceCode: PriceTierCode;
  isPpnMode?: boolean;
  ppnPriceCode?: PriceTierCode;
  basicPrice?: string;
  items: InvoiceItem[];
  subtotalLabel: string;
  totalLabel: string;
  attentionTitle: string;
  attentionLines: AttentionLine[];
  signatureGreeting: string;
  signatureName: string;
  displayOptions: InvoiceDisplayOptions;
}

export interface SavedInvoiceRecord {
  id: string;
  savedAt: string;
  label: string;
  total: number;
  creatorColor?: string;
  updatedByLabel?: string;
  data: InvoiceData;
}
