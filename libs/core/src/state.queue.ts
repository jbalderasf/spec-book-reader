export type ChannelType = 'web' | 'cli';

export interface StateJobPayload {
  sessionId: string;
  channel: ChannelType;
  channelId: string;
  data: Record<string, any>;
}
