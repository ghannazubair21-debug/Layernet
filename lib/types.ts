export type AnalysisResult = {
  riskScore: number; // 0-100
  riskLabel: 'low' | 'medium' | 'high';
  reasons: string[];
};

export type Transaction = {
  id: string;
  timestamp: string; // ISO string
  amount: number;
  from: string;
  to: string;
  analysis: AnalysisResult;
};
