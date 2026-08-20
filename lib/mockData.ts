import type { Transaction } from './types';

export const MOCK_TRANSACTIONS: Transaction[] = [
  {
    id: 'mock-1',
    timestamp: '2025-01-01T12:00:00.000Z',
    amount: 125.5,
    from: 'alice@example.com',
    to: 'merchant@example.com',
    analysis: {
      riskScore: 12,
      riskLabel: 'low',
      reasons: ['Amount within normal range'],
    },
  },
  {
    id: 'mock-2',
    timestamp: '2025-02-10T09:30:00.000Z',
    amount: 2400,
    from: 'suspicious-user@example.com',
    to: 'merchant@example.com',
    analysis: {
      riskScore: 78,
      riskLabel: 'high',
      reasons: ['High transaction amount', 'Known suspicious sender pattern'],
    },
  },
];
