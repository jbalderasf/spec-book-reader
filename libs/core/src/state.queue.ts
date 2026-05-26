export type ChannelType = 'web' | 'cli';

export interface BudgetContext {
  budget_id?: number;
  default_currency?: string;
  available_uom_codes?: string[];
  commodity_hints?: string[];
}

export interface StateJobPayload {
  sessionId: string;
  channel: ChannelType;
  channelId: string;
  clientId?: string;
  data: Record<string, any>;
}
