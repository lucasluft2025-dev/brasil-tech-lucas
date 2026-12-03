import type { NormalizedTrackingData } from './trackingPayload.ts';

export const BUILTIN_SEEDED_TRACKINGS: Record<string, NormalizedTrackingData> = {
  ABX935969AR: {
    code: 'ABX935969AR',
    orderCode: 'BT-93596',
    customerLabel: 'Cliente Brasil Tech',
    maskedCpf: '',
    customerCpf: '',
    customerPhone: '',
    customerAddress: 'Rua Santa Lúcia, nº 200',
    customerCep: '',
    productSummary: '1x Xbox Series S 512GB SSD',
    cityState: 'Mãe do Céu - SP',
    originCityState: 'Santo André - SP',
    destinationCityState: 'Mãe do Céu - SP',
    currentLocation: 'Santo André - 10h30',
    routeProgress: 56,
    invoiceNumber: '009359',
    orderTotal: 900,
    weightKg: 3.1,
    shippingLabel: 'Brasil Tech Express • Prazo: Amanhã (02/12/2026)',
    estimatedDelivery: 'Amanhã (02/12/2026)',
    statusStep: 2,
    statusNote:
      'Saiu de Santo André - SP às 10h30 com destino a Rua Santa Lúcia, nº 200, Mãe do Céu - SP. Prazo de entrega: Amanhã (02/12/2026).',
    active: true,
    createdAtLabel: '01/12/2026 às 09:40',
    updatedAtLabel: '01/12/2026 às 10:30',
  },
};
