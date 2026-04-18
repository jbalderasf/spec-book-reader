export type ChannelType = 'web';

export interface StateJobPayload {
  sessionId: string;
  channel: ChannelType;
  channelId: string;
  data: Record<string, any>;
}
